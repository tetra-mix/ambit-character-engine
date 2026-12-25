import { Accessories } from './accessories.js'
import { Appearance, type Outfit } from './appearance.js'
import { Behaviors, activityIndex } from './behaviors.js'
import { parseConfig, type ParsedConfig } from './config.js'
import { parseCustomization } from './customization.js'
import { get } from './fetch.js'
import { Interactions } from './interactions.js'
import { manifestUrl, parseCharacterManifest, readManifest } from './package.js'
import { PartLibrary } from './parts.js'
import { ProfileLayers, parseProfile } from './profile.js'
import {
  ACTIVITIES, CHANNELS, CharacterError, EXPRESSIONS, MOTIONS,
  type AccessoryController, type Activity, type AppearanceController, type BehaviorController, type CharacterProfile, type CharacterView, type Config, type Customization, type Expression,
  type InteractionController, type LoadOptions, type Model, type Motion, type MotionInfo, type Options, type Result, type RuntimeEvent,
} from './types.js'
import { Runtime, graphicsFor, type Warning } from './wasm.js'

const RESULTS: Result[] = ['started', 'unsupported', 'blocked']
const MAX_PIXEL_RATIO = 2
const MAX_STEP = 0.1

function frameInterval(fps: unknown): number {
  if (fps !== 30 && fps !== 60) throw new RangeError('fps must be 30 or 60')
  return 1000 / fps - 1
}

type StopReason = 'sdk' | 'hidden' | 'lost' | 'offscreen'

function abortError(message: string): DOMException {
  return new DOMException(message, 'AbortError')
}

function indexOf<T extends string>(list: readonly T[], value: unknown, what: string): number {
  const i = list.indexOf(value as T)
  if (i < 0) throw new TypeError(`Unknown ${what}: ${String(value)}`)
  return i
}

function inRange(value: unknown, min: number, max: number, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${what} must be a finite number from ${min} to ${max}`)
  }
  return value
}

interface Source {
  bytes: ArrayBuffer
  config: ParsedConfig
  customization?: Customization
}
interface Prepared {
  source: Source
  library: PartLibrary
  outfit: Outfit
}

async function fetchSource(model: Model, config: Config | undefined, signal?: AbortSignal): Promise<Source> {
  // One failure also stops the other download.
  const both = new AbortController()
  const cancel = () => both.abort(signal!.reason)
  if (signal?.aborted) cancel()
  signal?.addEventListener('abort', cancel)
  try {
    const [bytes, parsed] = await Promise.all([fetchModel(model, both.signal), fetchConfig(config, both.signal)])
    return { bytes, config: parsed }
  } catch (error) {
    both.abort(abortError('The other half of the source failed.'))
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

async function fetchPackage(input: unknown, signal?: AbortSignal): Promise<Source> {
  const url = manifestUrl(input)
  const manifest = parseCharacterManifest(await readManifest(await get(url.href, signal, url), url.href), url)
  let config: ParsedConfig
  if (typeof manifest.config === 'string') {
    config = parseConfig(await readManifest(await get(manifest.config, signal, url), manifest.config))
  } else {
    config = parseConfig(manifest.config)
  }
  let customization: Customization | undefined
  if (manifest.customization !== undefined) {
    const { customization: c } = manifest
    const value = typeof c === 'string' ? await readManifest(await get(c, signal, url), c) : c
    customization = parseCustomization(value, manifest.id)
  }
  const bytes = await (await get(manifest.model, signal, url)).arrayBuffer()
  return { bytes, config, customization }
}

async function fetchModel(model: Model, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (model instanceof ArrayBuffer) return model
  if (typeof model !== 'string') throw new TypeError('model must be a URL string or an ArrayBuffer')
  return (await get(model, signal)).arrayBuffer()
}

async function fetchConfig(config: Config | undefined, signal?: AbortSignal): Promise<ParsedConfig> {
  if (typeof config !== 'string') return parseConfig(config)
  const response = await get(config, signal)
  let json: unknown
  try {
    json = await response.json()
  } catch (error) {
    if (signal?.aborted) throw error
    throw new CharacterError('INVALID_CONFIG', `${config} is not valid JSON`, { cause: error })
  }
  return parseConfig(json)
}

function warningsToEvents(warnings: Warning[]): RuntimeEvent[] {
  return warnings.map(({ code, message }) => ({ type: 'warning', code, message }))
}

export class Character {
  readonly behaviors: BehaviorController
  readonly accessories: AccessoryController
  readonly appearance: AppearanceController
  readonly interactions: InteractionController
  readonly #accessories: Accessories
  readonly #appearance: Appearance
  readonly #interactions: Interactions
  readonly #profile = new ProfileLayers()
  readonly #runtime: Runtime
  readonly #canvas: HTMLCanvasElement
  #library: PartLibrary
  #minFrameMs: number
  readonly #listeners = new Set<(event: RuntimeEvent) => void>()
  readonly #stopped = new Set<StopReason>()
  readonly #cleanup: (() => void)[] = []
  #queue: RuntimeEvent[] = []
  #frame = 0
  #lastTime: number | null = null
  #dirty = true
  /** Before this, `create` is still at work and nothing moves. */
  #ready = false
  #destroyed = false
  #destroying = false
  #flushing = false
  #halted: boolean | undefined
  #load: AbortController | undefined

  private constructor(runtime: Runtime, canvas: HTMLCanvasElement, fps: 30 | 60, library: PartLibrary) {
    this.#runtime = runtime
    this.#library = library
    this.#canvas = canvas
    this.#minFrameMs = frameInterval(fps)
    const alive = () => this.#alive()
    const changed = () => this.#requestDraw()
    this.#accessories = new Accessories(runtime, {
      alive,
      changed,
      destroyed: () => this.#destroying,
      warn: (code, message) => {
        this.#queue.push({ type: 'warning', code, message })
        this.#flush()
      },
      fetchBytes: async (url, signal, within) => (await get(url, signal, within)).arrayBuffer(),
      fetchJson: async (url, signal) => {
        const response = await get(url, signal)
        const bytes = await response.arrayBuffer()
        if (bytes.byteLength > 1024 * 1024) throw new CharacterError('INVALID_PACKAGE', `${url} is larger than 1 MiB`)
        try {
          return { value: JSON.parse(new TextDecoder().decode(bytes)), url: response.url }
        } catch (error) {
          throw new CharacterError('INVALID_ATTACHMENT', `${url} is not valid JSON`, { cause: error })
        }
      },
    })
    this.accessories = this.#accessories
    this.#appearance = new Appearance(runtime, this.#accessories, library, {
      alive,
      changed,
      warn: (code, message) => {
        this.#queue.push({ type: 'warning', code, message })
        this.#flush()
      },
    })
    this.appearance = this.#appearance
    this.behaviors = new Behaviors(runtime, this.#accessories, alive, changed)
    this.#interactions = new Interactions(runtime, canvas, {
      alive,
      changed,
      halted: () => this.#stopped.size > 0,
      emit: event => {
        this.#queue.push(event)
        this.#flush()
      },
    })
    this.interactions = this.#interactions
  }

  static async create(options: Options): Promise<Character> {
    const {
      canvas, model, config, package: pkg, autoPlay = true, fps = 60, assets = [], behaviors = {}, profile = {},
      catalog, appearance, signal,
    } = options ?? ({} as Options)
    if (!(canvas instanceof HTMLCanvasElement)) throw new TypeError('canvas must be an HTMLCanvasElement')
    if (pkg !== undefined && (model !== undefined || config !== undefined)) {
      throw new TypeError('package cannot be combined with model or config')
    }
    if (pkg === undefined && model === undefined) throw new TypeError('model or package is required')
    const created = parseProfile(profile, 'profile')
    frameInterval(fps)
    if (typeof autoPlay !== 'boolean') throw new TypeError('autoPlay must be a boolean')
    if (!Array.isArray(assets)) throw new TypeError('assets must be an array')
    if (typeof behaviors !== 'object' || behaviors === null) throw new TypeError('behaviors must be an object')
    for (const activity of Object.keys(behaviors)) activityIndex(activity)
    signal?.throwIfAborted()

    const kind = await graphicsFor(canvas)
    signal?.throwIfAborted()

    const library = new PartLibrary(catalog)
    const source = pkg === undefined ? await fetchSource(model!, config, signal) : await fetchPackage(pkg, signal)
    const outfit = await library.prepare(source.customization, appearance, signal)
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]
    const runtime = await Runtime.create(kind, canvas, seed)
    if (signal?.aborted) {
      runtime.destroy()
      throw signal.reason
    }
    const character = new Character(runtime, canvas, fps, library)
    let warnings: Warning[]
    try {
      warnings = character.#show({ source, library, outfit })
    } catch (error) {
      runtime.destroy()
      throw error
    }
    character.#profile.created = created
    character.#applyProfile()
    const cancel = () => character.destroy()
    signal?.addEventListener('abort', cancel)
    try {
      await Promise.all(assets.map(a => character.accessories.preload(a)))
      signal?.throwIfAborted()
      if (appearance) character.#appearance.wear(appearance)
      for (const [activity, definition] of Object.entries(behaviors)) {
        character.behaviors.override(activity as Activity, definition!)
      }
    } catch (error) {
      character.destroy()
      throw signal?.aborted ? signal.reason : error
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
    character.#queue.push(...warningsToEvents(warnings))
    character.#watch()
    if (!autoPlay) character.#stopped.add('sdk')
    character.#ready = true
    character.#applyStop()
    character.#render()
    setTimeout(() => character.#flush())
    return character
  }

  loadModel(model: Model, config?: Config, options: LoadOptions = {}): Promise<void> {
    return this.#swap(signal => fetchSource(model, config, signal), options)
  }

  loadPackage(url: string, options: LoadOptions = {}): Promise<void> {
    return this.#swap(signal => fetchPackage(url, signal), options)
  }

  async #swap(fetchIt: (signal: AbortSignal) => Promise<Source>, options: LoadOptions): Promise<void> {
    this.#alive()
    const { signal: outer, catalog } = options
    const library = catalog === undefined ? this.#library : new PartLibrary(catalog)
    outer?.throwIfAborted()
    this.#load?.abort(abortError('A newer loadModel or loadPackage call replaced this one.'))
    const controller = new AbortController()
    this.#load = controller
    const { signal } = controller
    const cancel = () => controller.abort(outer!.reason)
    outer?.addEventListener('abort', cancel)
    let next: Prepared
    try {
      const source = await fetchIt(signal)
      next = { source, library, outfit: await library.prepare(source.customization, undefined, signal) }
    } finally {
      outer?.removeEventListener('abort', cancel)
      if (this.#load === controller && !signal.aborted) this.#load = undefined
    }
    if (signal.aborted) throw signal.reason
    const warnings = this.#show(next)
    this.#applyProfile()
    this.#queue.push(...warningsToEvents(warnings))
    this.#requestDraw()
    this.#flush()
  }

  /** Replaces the model and dresses it before anything is drawn. */
  #show({ source, library, outfit }: Prepared): Warning[] {
    const parts = this.#appearance.load(outfit, source.config.expressions)
    const outcome = this.#runtime.load(source.bytes, source.config)
    if (!outcome.ok) throw new CharacterError(outcome.code, outcome.message)
    this.#profile.model = source.config.profile
    this.#library = library
    this.#appearance.reset(source.customization ?? null, source.config.measurements, library, outfit, parts)
    return [...outcome.warnings, ...parts.warnings]
  }

  setProfile(profile: CharacterProfile): void {
    this.#alive()
    const parsed = parseProfile(profile, 'profile')
    this.#profile.runtime = { ...this.#profile.runtime, ...parsed }
    this.#applyProfile()
  }

  getProfile(): Required<CharacterProfile> {
    this.#alive()
    return this.#profile.resolve()
  }

  resetProfile(): void {
    this.#alive()
    this.#profile.runtime = {}
    this.#applyProfile()
  }

  getMotionCatalog(): MotionInfo[] {
    this.#alive()
    const names = (mask: number) => CHANNELS.filter((_, i) => mask & (1 << i))
    return MOTIONS.map((motion, i) => ({
      motion,
      duration: Math.round(this.#runtime.motionDuration(i) * 1000) / 1000,
      channels: names(this.#runtime.motionChannels(i)),
      requires: names(this.#runtime.motionRequired(i)),
      supported: this.#runtime.supports(i),
    }))
  }

  setActivity(activity: Activity): void {
    this.#alive()
    this.#runtime.setActivity(indexOf(ACTIVITIES, activity, 'activity'))
    this.#requestDraw()
  }

  play(motion: Motion, options: { speed?: number; intensity?: number } = {}): Result {
    this.#alive()
    const index = indexOf(MOTIONS, motion, 'motion')
    const speed = inRange(options.speed ?? 1, 0.25, 3, 'speed')
    const intensity = inRange(options.intensity ?? 1, 0, 1, 'intensity')
    return RESULTS[this.#runtime.play(index, speed, intensity)]
  }

  /** Looks at the character from another side, for example in an editor. Motions, sizes and presets do not change. */
  setView({ yaw = 0, pitch = 0, zoom = 1 }: CharacterView): void {
    this.#alive()
    const angle = Math.PI / 180
    this.#runtime.view(inRange(yaw, -360, 360, 'yaw') * angle, inRange(pitch, -90, 90, 'pitch') * angle, inRange(zoom, 0.25, 8, 'zoom'))
    this.#requestDraw()
  }

  setExpression(key: Expression | (string & {}), weight: number | null): boolean {
    this.#alive()
    if (typeof key !== 'string') throw new TypeError(`Unknown expression: ${String(key)}`)
    const face = this.#runtime.expression(key)
    const value = weight === null ? null : inRange(weight, 0, 1, 'weight')
    const ok = face >= 0 && this.#runtime.setExpression(face, value)
    if (ok) this.#requestDraw()
    return ok
  }

  /**
   * With false the character makes no gestures of its own, like looking around while it waits. It still breathes, blinks and
   * poses for its activity. For an app that decides by itself when the character moves.
   */
  setGestures(on: boolean): void {
    this.#alive()
    if (typeof on !== 'boolean') throw new TypeError('on must be a boolean')
    this.#runtime.setGestures(on)
  }

  getAnimations(): Motion[] {
    this.#alive()
    return MOTIONS.filter((_, i) => this.#runtime.supports(i))
  }

  getAnchors(): string[] {
    this.#alive()
    return this.#runtime.anchors()
  }

  getExpressions(): Expression[] {
    this.#alive()
    return EXPRESSIONS.filter((_, i) => this.#runtime.supportsExpression(i))
  }

  getOwnExpressions(): string[] {
    this.#alive()
    return this.#runtime.ownExpressions.filter(name => this.#runtime.supportsExpression(this.#runtime.expression(name)))
  }

  on(listener: (event: RuntimeEvent) => void): () => void {
    this.#alive()
    if (typeof listener !== 'function') throw new TypeError('listener must be a function')
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  pause(): void {
    this.#alive()
    this.#stopped.add('sdk')
    this.#applyStop()
  }

  resume(): void {
    this.#alive()
    this.#stopped.delete('sdk')
    this.#applyStop()
  }

  setFps(fps: 30 | 60): void {
    this.#alive()
    this.#minFrameMs = frameInterval(fps)
    this.#lastTime = null
  }

  stop(): void {
    this.#alive()
    this.#runtime.stop()
    this.#stopped.add('sdk')
    this.#applyStop()
    this.#requestDraw()
    this.#flush()
  }

  destroy(): void {
    if (this.#destroying) return
    this.#destroying = true
    this.#load?.abort(abortError('The character was destroyed.'))
    this.#interactions.destroy()
    this.#appearance.destroy()
    this.#accessories.destroy()
    this.#runtime.stop()
    this.#queue.push(...this.#runtime.takeEvents())
    this.#runtime.destroy()
    this.#destroyed = true
    cancelAnimationFrame(this.#frame)
    for (const undo of this.#cleanup) undo()
    this.#flush()
  }

  #alive() {
    if (this.#destroying) throw new DOMException('The character was destroyed.', 'InvalidStateError')
  }

  #watch() {
    const canvas = this.#canvas
    const listen = (target: EventTarget, type: string, fn: (e: Event) => void) => {
      target.addEventListener(type, fn)
      this.#cleanup.push(() => target.removeEventListener(type, fn))
    }

    this.#resize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio, MAX_PIXEL_RATIO))
    const observer = new ResizeObserver(([entry]) => {
      if (this.#destroyed) return
      const device = entry.devicePixelContentBoxSize?.[0]
      const box = entry.contentBoxSize[0]
      const scale = Math.min(devicePixelRatio, MAX_PIXEL_RATIO) / devicePixelRatio
      if (device) this.#resize(device.inlineSize * scale, device.blockSize * scale, 1)
      else this.#resize(box.inlineSize, box.blockSize, Math.min(devicePixelRatio, MAX_PIXEL_RATIO))
    })
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' })
    } catch {
      observer.observe(canvas)
    }
    this.#cleanup.push(() => observer.disconnect())

    const viewport = new IntersectionObserver(entries => {
      if (!this.#destroyed) this.#setStop('offscreen', !entries[entries.length - 1].isIntersecting)
    })
    viewport.observe(canvas)
    this.#cleanup.push(() => viewport.disconnect())

    const visibility = () => this.#setStop('hidden', document.hidden)
    listen(document, 'visibilitychange', visibility)
    visibility()

    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const reduce = () => this.#runtime.setReducedMotion(motion.matches)
    listen(motion, 'change', reduce)
    reduce()

    listen(canvas, 'webglcontextlost', e => {
      e.preventDefault()
      this.#lose()
    })
    listen(canvas, 'webglcontextrestored', () => this.#restore())
    this.#runtime.onLost = () => {
      this.#lose()
      this.#restore()
    }
  }

  #lose() {
    this.#runtime.loseGpu()
    this.#setStop('lost', true)
  }

  async #restore() {
    try {
      await this.#runtime.useGpu()
    } catch {
      if (!this.#destroyed) this.#failToDraw('The GPU could not be used again after it was lost')
      return
    }
    // It can be lost again, or the character destroyed, while this waits.
    if (this.#destroyed || !this.#runtime.hasGpu) return
    this.#setStop('lost', false)
    this.#requestDraw()
  }

  #failToDraw(message: string) {
    this.#queue.push({ type: 'error', code: 'CONTEXT_LOST', message })
    this.#flush()
  }

  #resize(width: number, height: number, ratio: number) {
    const w = Math.round(width * ratio)
    const h = Math.round(height * ratio)
    if (w === this.#canvas.width && h === this.#canvas.height) return
    this.#canvas.width = w
    this.#canvas.height = h
    this.#requestDraw()
  }

  #setStop(reason: StopReason, on: boolean) {
    if (on) this.#stopped.add(reason)
    else this.#stopped.delete(reason)
    this.#applyStop()
  }

  #applyProfile() {
    this.#runtime.setProfile(this.#profile.resolve())
  }

  #applyStop() {
    const halted = this.#stopped.size > 0
    if (halted === this.#halted) {
      // What changed out of sight is drawn once it can be seen, also while the character is paused.
      if (this.#dirty) this.#schedule()
      return
    }
    this.#halted = halted
    this.#runtime.setHalted(halted)
    if (halted) {
      this.#interactions.cancel()
      return
    }
    this.#lastTime = null
    this.#schedule()
  }

  #requestDraw() {
    this.#dirty = true
    this.#schedule()
  }

  #schedule() {
    if (this.#frame || this.#destroyed || !this.#ready) return
    this.#frame = requestAnimationFrame(now => this.#tick(now))
  }

  #tick(now: number) {
    this.#frame = 0
    if (this.#destroyed) return
    if (this.#stopped.size > 0) {
      if (this.#dirty && !this.#stopped.has('lost') && !this.#stopped.has('offscreen')) this.#render()
      this.#flush()
      return
    }
    if (this.#lastTime !== null && now - this.#lastTime < this.#minFrameMs) {
      this.#schedule()
      return
    }
    const dt = this.#lastTime === null ? 0 : Math.min((now - this.#lastTime) / 1000, MAX_STEP)
    this.#lastTime = now
    this.#runtime.update(dt)
    this.#render()
    this.#flush()
    this.#schedule()
  }

  #render() {
    this.#dirty = false
    const { width, height } = this.#canvas
    try {
      // The browser can have nothing to draw to for a moment.
      if (!this.#runtime.render(width, height) && width > 0 && height > 0) this.#requestDraw()
    } catch (error) {
      this.#lose()
      this.#failToDraw(`The GPU refused to draw: ${(error as Error).message}`)
    }
  }

  #flush() {
    if (this.#flushing) return
    this.#flushing = true
    try {
      for (;;) {
        const events = this.#queue
        if (!this.#destroyed) events.push(...this.#runtime.takeEvents())
        this.#queue = []
        if (events.length === 0) break
        for (const event of events) {
          for (const listener of [...this.#listeners]) {
            try {
              listener(event)
            } catch (error) {
              reportError(error)
            }
          }
        }
      }
    } finally {
      this.#flushing = false
      if (this.#destroyed) this.#listeners.clear()
    }
  }
}
