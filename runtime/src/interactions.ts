import { parseGroup } from './behaviors.js'
import { isRecord } from './check.js'
import {
  INTERACTIONS,
  type AnimationGroup, type Interaction, type InteractionConfig, type InteractionController, type InteractionSettings,
  type RuntimeEvent,
} from './types.js'
import type { Runtime } from './wasm.js'

const MOVE_PX = 8
const CLICK_MS = 500
const LONG_MS = 500
const DOUBLE_MS = 300
const FOLLOW = { yaw: 12, pitch: 8 }
const DRAG = { yaw: 20, pitch: 12 }

export interface InteractionHost {
  alive(): void
  destroyed(): boolean
  halted(): boolean
  emit(event: RuntimeEvent): void
  changed(): void
}

interface Action {
  group: AnimationGroup
  encoded: number[]
}

interface Press {
  id: number
  x: number
  y: number
  time: number
  /** It followed a click that has not been told yet. */
  second: boolean
  moved: boolean
  long: boolean
  dragging: boolean
  timer: ReturnType<typeof setTimeout>
}

const single = (animation: AnimationGroup['animations'][number]['animation']): AnimationGroup =>
  ({ mode: 'sequence', animations: [{ animation }] })

const DEFAULTS: Record<Interaction, AnimationGroup | null> = {
  click: single('LittleHop'),
  doubleClick: single('DoubleBlink'),
  pointerEnter: single('CuriousTilt'),
  pointerLeave: null,
  longPress: single('EyesClosed'),
  dragStart: null,
  dragEnd: null,
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v))

export class Interactions implements InteractionController {
  #enabled = false
  #follow = false
  #drag = false
  #actions = new Map<Interaction, Action | null>()
  #listening = false
  #touchAction: string | undefined
  #press: Press | undefined
  #pendingClick: ReturnType<typeof setTimeout> | undefined
  readonly #listeners: [string, (e: PointerEvent) => void][]

  constructor(private readonly runtime: Runtime, private readonly canvas: HTMLCanvasElement, private readonly host: InteractionHost) {
    this.#setActions(DEFAULTS)
    this.#listeners = [
      ['pointerdown', e => this.#down(e)],
      ['pointermove', e => this.#move(e)],
      ['pointerup', e => this.#up(e)],
      ['pointercancel', e => this.#abandon(e)],
      ['lostpointercapture', e => this.#abandon(e)],
      ['pointerenter', e => this.#enter(e)],
      ['pointerleave', e => this.#leave(e)],
    ]
  }

  configure(config: InteractionConfig): void {
    this.host.alive()
    if (!isRecord(config)) throw new TypeError('config must be an object')
    for (const key of Object.keys(config)) {
      if (!['enabled', 'actions', 'followPointer', 'drag'].includes(key)) throw new TypeError(`unknown key "${key}" in config`)
    }
    const flag = (key: 'enabled' | 'followPointer' | 'drag', current: boolean) => {
      const v = config[key]
      if (v === undefined) return current
      if (typeof v !== 'boolean') throw new TypeError(`config.${key} must be a boolean`)
      return v
    }
    const enabled = flag('enabled', this.#enabled)
    const follow = flag('followPointer', this.#follow)
    const drag = flag('drag', this.#drag)
    const actions = new Map(this.#actions)
    if (config.actions !== undefined) {
      if (!isRecord(config.actions)) throw new TypeError('config.actions must be an object')
      for (const [key, value] of Object.entries(config.actions)) {
        if (!INTERACTIONS.includes(key as Interaction)) throw new TypeError(`Unknown interaction: ${key}`)
        if (value === undefined) continue
        actions.set(key as Interaction, value === null ? null : parseGroup(value, `config.actions.${key}`, this.runtime))
      }
    }
    this.#actions = actions
    this.#follow = follow
    this.#drag = drag
    this.#setEnabled(enabled)
    if (!follow && !this.#press?.dragging) this.#aim(0, 0)
  }

  get(): InteractionSettings {
    this.host.alive()
    const actions = {} as Record<Interaction, AnimationGroup | null>
    for (const key of INTERACTIONS) actions[key] = structuredClone(this.#actions.get(key)?.group ?? null)
    return { enabled: this.#enabled, actions, followPointer: this.#follow, drag: this.#drag }
  }

  reset(): void {
    this.host.alive()
    this.#setActions(DEFAULTS)
    this.#follow = false
    this.#drag = false
    this.#setEnabled(false)
  }

  cancel(): void {
    const press = this.#press
    if (press) {
      clearTimeout(press.timer)
      if (press.dragging && this.canvas.hasPointerCapture(press.id)) this.canvas.releasePointerCapture(press.id)
    }
    this.#press = undefined
    clearTimeout(this.#pendingClick)
    this.#pendingClick = undefined
    this.#aim(0, 0)
  }

  destroy(): void {
    this.cancel()
    this.#listen(false)
  }

  #setActions(source: Record<Interaction, AnimationGroup | null>) {
    for (const key of INTERACTIONS) {
      const value = source[key]
      this.#actions.set(key, value === null ? null : parseGroup(value, key, this.runtime))
    }
  }

  #setEnabled(enabled: boolean) {
    this.#enabled = enabled
    if (!enabled) this.cancel()
    this.#listen(enabled)
  }

  #listen(on: boolean) {
    if (on !== this.#listening) {
      for (const [type, fn] of this.#listeners) {
        if (on) this.canvas.addEventListener(type, fn as EventListener)
        else this.canvas.removeEventListener(type, fn as EventListener)
      }
      this.#listening = on
    }
    const blockTouch = on && this.#drag
    if (blockTouch && this.#touchAction === undefined) {
      this.#touchAction = this.canvas.style.touchAction
      this.canvas.style.touchAction = 'none'
    } else if (!blockTouch && this.#touchAction !== undefined) {
      this.canvas.style.touchAction = this.#touchAction
      this.#touchAction = undefined
    }
  }

  #fire(kind: Interaction) {
    if (this.host.destroyed()) return
    this.host.emit({ type: 'interaction', interaction: kind })
    // A listener may have done that.
    if (this.host.destroyed()) return
    const action = this.#actions.get(kind)
    if (action) this.runtime.interact(action.encoded)
    this.host.changed()
  }

  #aim(yaw: number, pitch: number) {
    if (this.host.destroyed()) return
    this.runtime.pointer(yaw, pitch)
    this.host.changed()
  }

  #ready(e: PointerEvent): boolean {
    return this.#enabled && !this.host.halted() && e.isPrimary
  }

  #down(e: PointerEvent) {
    if (!this.#ready(e) || e.button !== 0 || this.#press) return
    const press: Press = {
      id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp,
      second: this.#pendingClick !== undefined, moved: false, long: false, dragging: false,
      timer: setTimeout(() => {
        if (this.#press !== press || press.moved || press.dragging) return
        press.long = true
        this.#tellFirst(press)
        this.#fire('longPress')
      }, LONG_MS),
    }
    this.#press = press
    clearTimeout(this.#pendingClick)
    this.#pendingClick = undefined
  }

  /** The press is no second click after all, so the first one was a click of its own. */
  #tellFirst(press: Press) {
    if (!press.second) return
    press.second = false
    this.#fire('click')
  }

  #move(e: PointerEvent) {
    if (!this.#ready(e)) return
    const press = this.#press
    if (press && e.pointerId === press.id) {
      const dx = e.clientX - press.x
      const dy = e.clientY - press.y
      if (!press.moved && Math.hypot(dx, dy) >= MOVE_PX) {
        press.moved = true
        clearTimeout(press.timer)
        this.#tellFirst(press)
        // A listener may have paused the character, which ends the press.
        if (this.#press !== press) return
        if (this.#drag && !press.long) {
          press.dragging = true
          this.canvas.setPointerCapture(press.id)
          this.#fire('dragStart')
        }
      }
      if (press.dragging) {
        const rect = this.canvas.getBoundingClientRect()
        this.#aim(clamp(dx / Math.max(rect.width, 1)) * DRAG.yaw, clamp(dy / Math.max(rect.height, 1)) * DRAG.pitch)
        return
      }
    }
    if (this.#follow && e.pointerType !== 'touch') {
      const rect = this.canvas.getBoundingClientRect()
      const nx = clamp(((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1)
      const ny = clamp(((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1)
      this.#aim(nx * FOLLOW.yaw, ny * FOLLOW.pitch)
    }
  }

  #up(e: PointerEvent) {
    const press = this.#press
    if (!press || e.pointerId !== press.id) return
    this.#press = undefined
    clearTimeout(press.timer)
    if (press.dragging) {
      this.#endDrag(press)
      return
    }
    if (!this.#ready(e)) return
    if (press.moved || press.long || e.timeStamp - press.time >= CLICK_MS) {
      this.#tellFirst(press)
      return
    }
    if (press.second) {
      this.#fire('doubleClick')
      return
    }
    if (!this.#actions.get('doubleClick')) {
      this.#fire('click')
      return
    }
    this.#pendingClick = setTimeout(() => {
      this.#pendingClick = undefined
      this.#fire('click')
    }, DOUBLE_MS)
  }

  #endDrag(press: Press) {
    if (this.canvas.hasPointerCapture(press.id)) this.canvas.releasePointerCapture(press.id)
    this.#aim(0, 0)
    this.#fire('dragEnd')
  }

  #abandon(e: PointerEvent) {
    const press = this.#press
    if (!press || e.pointerId !== press.id) return
    this.#press = undefined
    clearTimeout(press.timer)
    if (press.dragging) this.#endDrag(press)
    else if (this.#ready(e)) this.#tellFirst(press)
  }

  #enter(e: PointerEvent) {
    if (!this.#ready(e) || e.pointerType === 'touch') return
    this.#fire('pointerEnter')
  }

  #leave(e: PointerEvent) {
    if (!this.#ready(e) || e.pointerType === 'touch') return
    const press = this.#press
    if (press && !press.dragging && e.pointerId === press.id) {
      clearTimeout(press.timer)
      this.#press = undefined
      this.#tellFirst(press)
    }
    if (!this.#press?.dragging) this.#aim(0, 0)
    this.#fire('pointerLeave')
  }
}
