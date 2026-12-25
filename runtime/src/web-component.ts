import type { Character } from './character.js'
import { createCharacterSession } from './session/session.js'
import type { CharacterSession, CharacterSource, CharacterState, SessionFailure, SessionSnapshot } from './session/types.js'
import type { Activity, Motion, Result, RuntimeEvent } from './types.js'

const PROPERTIES = [
  'model', 'config', 'profile', 'assets', 'behaviors', 'behaviorPatches', 'accessories', 'interactions', 'appearance',
] as const
const ATTRIBUTES = ['src', 'catalog', 'activity', 'paused', 'fps', 'size'] as const

type Rich = Pick<CharacterState, 'profile' | 'assets' | 'behaviors' | 'behaviorPatches' | 'accessories' | 'interactions' | 'appearance'> & {
  model?: Extract<CharacterSource, { package?: never }>['model']
  config?: Extract<CharacterSource, { package?: never }>['config']
}

export interface AmbitCharacterEventMap {
  'ambit-ready': CustomEvent<Character>
  'ambit-error': CustomEvent<Error>
  'ambit-statechange': CustomEvent<SessionSnapshot>
  'ambit-event': CustomEvent<RuntimeEvent>
}

// A server has no HTMLElement. The module still has to load there.
const Base = (globalThis.HTMLElement ?? class {}) as typeof HTMLElement

function length(size: string): string {
  return /^\d*\.?\d+$/.test(size) ? `${size}px` : size
}

export interface AmbitCharacterElement extends Rich {}
export class AmbitCharacterElement extends Base {
  static readonly observedAttributes = ATTRIBUTES

  readonly #rich: Rich = {}
  #canvas: HTMLCanvasElement | undefined
  #sheet: CSSStyleSheet | undefined
  #session: CharacterSession | undefined
  #reported = new WeakSet<SessionFailure>()
  #ready = false
  #scheduled = false
  #rejected = ''

  static {
    for (const name of PROPERTIES) {
      Object.defineProperty(this.prototype, name, {
        configurable: true,
        enumerable: true,
        get(this: AmbitCharacterElement) { return this.#rich[name] },
        set(this: AmbitCharacterElement, value: never) {
          this.#rich[name] = value ?? undefined
          this.#schedule()
        },
      })
    }
  }

  get src(): string | null { return this.getAttribute('src') }
  set src(value: string | null | undefined) { this.#reflect('src', value) }
  get catalog(): string | null { return this.getAttribute('catalog') }
  set catalog(value: string | null | undefined) { this.#reflect('catalog', value) }
  get activity(): Activity { return (this.getAttribute('activity') ?? 'None') as Activity }
  set activity(value: Activity | null | undefined) { this.#reflect('activity', value) }
  get paused(): boolean { return this.hasAttribute('paused') }
  set paused(value: boolean) { this.toggleAttribute('paused', Boolean(value)) }
  get fps(): 30 | 60 { return Number(this.getAttribute('fps') ?? 60) as 30 | 60 }
  set fps(value: 30 | 60 | null | undefined) { this.#reflect('fps', value) }
  get size(): string | null { return this.getAttribute('size') }
  set size(value: string | number | null | undefined) { this.#reflect('size', value) }

  get character(): Character | null { return this.#session?.getSnapshot().character ?? null }
  get snapshot(): SessionSnapshot | null { return this.#session?.getSnapshot() ?? null }
  play(motion: Motion, options?: { speed?: number; intensity?: number }): Result {
    return this.#session?.play(motion, options) ?? 'blocked'
  }
  retry(): void { this.#session?.retry() }

  connectedCallback() {
    // Values set before the element was defined hide the accessors.
    for (const name of [...PROPERTIES, ...ATTRIBUTES] as const) {
      if (!Object.hasOwn(this, name)) continue
      const self = this as Record<string, unknown>
      const value = self[name]
      delete self[name]
      self[name] = value
    }
    if (!this.#canvas) {
      const root = this.attachShadow({ mode: 'open' })
      this.#sheet = new CSSStyleSheet()
      root.adoptedStyleSheets = [this.#sheet]
      this.#canvas = root.appendChild(document.createElement('canvas'))
    }
    this.#layout()
    this.#schedule()
  }

  disconnectedCallback() {
    this.#schedule()
  }

  attributeChangedCallback(name: string) {
    if (name === 'size') this.#layout()
    else this.#schedule()
  }

  #reflect(name: string, value: unknown) {
    if (value === null || value === undefined) this.removeAttribute(name)
    else this.setAttribute(name, String(value))
  }

  #layout() {
    const size = this.size
    const box = size === null ? 'width: 300px; height: 150px' : `width: ${length(size)}; height: ${length(size)}`
    this.#sheet?.replaceSync(`:host { display: inline-block; ${box} } :host([hidden]) { display: none } canvas { display: block; width: 100%; height: 100% }`)
  }

  /** Several changes in a row, and a move within the document, become one update. */
  #schedule() {
    if (this.#scheduled) return
    this.#scheduled = true
    queueMicrotask(() => {
      this.#scheduled = false
      this.#sync()
    })
  }

  #state(): CharacterState | undefined {
    const { src } = this
    const { model, config, ...rest } = this.#rich
    if (src === null && model === undefined) return undefined
    if (src !== null && (model !== undefined || config !== undefined)) throw new TypeError('src cannot be combined with model or config')
    const source: CharacterSource = src !== null ? { package: src } : { model: model!, config }
    return { ...rest, source, catalog: this.catalog ?? undefined, activity: this.activity, paused: this.paused, fps: this.fps }
  }

  #sync() {
    try {
      const state = this.isConnected ? this.#state() : undefined
      this.#rejected = ''
      if (!state) this.#close()
      else if (this.#session) this.#session.update(state)
      else this.#open(state)
    } catch (error) {
      if (this.#rejected === String(error)) return
      this.#rejected = String(error)
      this.#emit('ambit-error', error)
    }
  }

  #open(state: CharacterState) {
    const session = createCharacterSession(state)
    this.#session = session
    session.onEvent(event => this.#emit('ambit-event', event))
    session.subscribe(() => {
      const snapshot = session.getSnapshot()
      this.#emit('ambit-statechange', snapshot)
      for (const failure of snapshot.failures) {
        if (this.#reported.has(failure)) continue
        this.#reported.add(failure)
        this.#emit('ambit-error', failure.error)
      }
      if (!this.#ready && snapshot.phase === 'ready' && !snapshot.pending) {
        this.#ready = true
        this.#emit('ambit-ready', snapshot.character)
      }
    })
    session.mount(this.#canvas!).catch(() => {})
  }

  #close() {
    this.#session?.dispose()
    this.#session = undefined
    this.#ready = false
  }

  #emit(type: keyof AmbitCharacterEventMap, detail: unknown) {
    this.dispatchEvent(new CustomEvent(type, { detail }))
  }
}

/** Registers the element. On a server, and when the name is already taken, it does nothing. */
export function defineAmbitCharacter(name = 'ambit-character'): void {
  if (!globalThis.customElements || customElements.get(name)) return
  // One class can only have one name.
  customElements.define(name, class extends AmbitCharacterElement {})
}
