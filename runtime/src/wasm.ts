import type { SlotSpec } from './behaviors.js'
import type { ParsedConfig } from './config.js'
import type { ParsedPart } from './package.js'
import type { ResolvedProfile } from './profile.js'
import {
  CharacterError, EXPRESSIONS, MOTIONS,
  type AccessoryFit, type CompatibilityStatus, type ErrorCode, type RuntimeEvent, type WarningCode,
} from './types.js'

const MAX_MODEL_BYTES = 256 * 1024 * 1024

/** The build for WebGL2 has the same functions. It is several times larger, since it brings what WebGPU has in the browser. */
type Bindings = typeof import('./webgpu.js')
type Kind = 'webgpu' | 'webgl'

const loading: Partial<Record<Kind, Promise<Bindings>>> = {}

// Written out for each, so that bundlers find the files.
const LOAD: Record<Kind, () => Promise<Bindings>> = {
  webgpu: async () => {
    const m = await import('./webgpu.js')
    await m.default({ module_or_path: new URL('./webgpu_bg.wasm', import.meta.url) })
    return m
  },
  webgl: async () => {
    const m = await import('./webgl.js') as unknown as Bindings
    await m.default({ module_or_path: new URL('./webgl_bg.wasm', import.meta.url) })
    return m
  },
}

function load(kind: Kind): Promise<Bindings> {
  return loading[kind] ??= LOAD[kind]().catch(error => {
    delete loading[kind]
    const why = error instanceof Error ? error.message : String(error)
    throw new CharacterError('FETCH_FAILED', `The runtime Wasm could not be loaded: ${why}`, { cause: error })
  })
}

let webgpu: Promise<boolean> | undefined

function hasWebGpu(): Promise<boolean> {
  const { gpu } = navigator as { gpu?: { requestAdapter(): Promise<unknown> } }
  return webgpu ??= Promise.resolve(gpu?.requestAdapter()).then(Boolean, () => false)
}

/** The canvas keeps the kind of its first context forever. wgpu gets this one again, with these attributes. */
function takeWebGl(canvas: HTMLCanvasElement): Kind {
  if (!canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false })) {
    throw new CharacterError('WEBGL_UNAVAILABLE', 'Neither WebGPU nor WebGL2 is available')
  }
  return 'webgl'
}

/** Says what will draw on the canvas, and starts to load it. */
export async function graphicsFor(canvas: HTMLCanvasElement): Promise<Kind> {
  const kind = await hasWebGpu() ? 'webgpu' : takeWebGl(canvas)
  load(kind).catch(() => {}) // Runtime.create reports it.
  return kind
}

const LOAD_STATUS: Record<number, ErrorCode> = {
  1: 'INVALID_MODEL',
  2: 'UNSUPPORTED_MODEL',
  3: 'INVALID_CONFIG',
  4: 'WEBGL_UNAVAILABLE',
  5: 'LIMIT_EXCEEDED',
  6: 'UNKNOWN_ANCHOR',
  7: 'UNKNOWN_ASSET',
}
const WARNINGS: WarningCode[] = ['BINDING_MISSING', 'ANCHOR_MISSING']
const COMPATIBILITY: CompatibilityStatus[] = ['compatible', 'requires-adjustment', 'incompatible']

export interface Warning { code: WarningCode; message: string }
export type LoadOutcome = { ok: true; warnings: Warning[] } | { ok: false; code: ErrorCode; message: string }
export type AssetOutcome = { ok: true; handle: number } | { ok: false; code: ErrorCode; message: string }
export type PartOutcome = { ok: true; handle: number; warnings: Warning[] } | { ok: false; code: ErrorCode; message: string }
export type PartSpec = Pick<ParsedPart, 'bindings' | 'under' | 'raise'>
export interface Look {
  parts: number[]
  shape: [string, number][]
  /** Red, green, blue and opacity, or -1 for what stays. */
  colors: [string, number[]][]
  measurements: [string, number][]
}
export type TransformArray = number[]
export type Inspection =
  | { ok: true; warnings: Warning[]; materials: string[]; anchors: string[]; targets: string[]; nodes: string[]; height: number }
  | { ok: false; code: ErrorCode; message: string; warnings: Warning[] }

type Answer<T> = (T & { ok: true; warnings: Warning[] }) | { ok: false; code: ErrorCode; message: string; warnings: Warning[] }

/** Reads what crates/ambit-web answers. */
function answer<T>(json: string): Answer<T> {
  const { status, warnings, ...rest } = JSON.parse(json)
  return { ...rest, code: LOAD_STATUS[status], warnings: warnings.map(([code, message]: [number, string]) => ({ code: WARNINGS[code], message })) }
}

export interface Inspector {
  inspect(bytes: ArrayBuffer, config: ParsedConfig): Inspection
}

/** Needs no canvas and no GPU. */
export async function inspector(): Promise<Inspector> {
  const { Character } = await load('webgpu')
  return { inspect: (bytes, config) => answer(Character.inspect(new Uint8Array(bytes), JSON.stringify(config))) }
}

export class Runtime {
  /** The names of the expressions that only this model has. */
  ownExpressions: string[] = []
  /** Called when WebGPU loses the device. WebGL2 tells the canvas instead. */
  onLost = () => {}
  readonly #kind: Kind
  readonly #bindings: Bindings
  readonly #canvas: HTMLCanvasElement
  readonly #c: InstanceType<Bindings['Character']>
  /** Goes up with every GPU, so that nothing listens to an old one. */
  #gpu = 0
  #hasGpu = false

  private constructor(kind: Kind, bindings: Bindings, canvas: HTMLCanvasElement, seed: number) {
    this.#kind = kind
    this.#bindings = bindings
    this.#canvas = canvas
    this.#c = new bindings.Character(seed)
  }

  static async create(kind: Kind, canvas: HTMLCanvasElement, seed: number): Promise<Runtime> {
    let runtime: Runtime | undefined
    try {
      runtime = new Runtime(kind, await load(kind), canvas, seed)
      await runtime.useGpu()
      return runtime
    } catch (cause) {
      runtime?.destroy()
      // An adapter without a usable device, or a file that did not come. The canvas is still free.
      if (kind === 'webgpu') return Runtime.create(takeWebGl(canvas), canvas, seed)
      if (cause instanceof CharacterError) throw cause
      throw new CharacterError('WEBGL_UNAVAILABLE', 'WebGL2 could not be set up', { cause })
    }
  }

  /** Gets a GPU, the first one or after `loseGpu`, and puts everything there is on it. */
  async useGpu(): Promise<void> {
    const id = ++this.#gpu
    const gpu = await this.#bindings.Gpu.create(this.#canvas, () => {
      if (id === this.#gpu && this.#kind === 'webgpu') this.onLost()
    }).catch((error: unknown) => {
      if (id === this.#gpu) throw error
    })
    // Another one has come first, or the character is gone.
    if (!gpu) return
    if (id !== this.#gpu) return gpu.free()
    this.#c.draw_to(gpu)
    this.#hasGpu = true
  }

  get hasGpu(): boolean { return this.#hasGpu }

  loseGpu() {
    this.#gpu++
    this.#hasGpu = false
    this.#c.lose_gpu()
  }

  load(bytes: ArrayBuffer, config: ParsedConfig): LoadOutcome {
    if (bytes.byteLength > MAX_MODEL_BYTES) {
      return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'model is larger than 256 MB' }
    }
    const outcome = answer(this.#c.load(new Uint8Array(bytes), JSON.stringify(config)))
    if (outcome.ok) this.ownExpressions = config.expressions
    return outcome
  }

  /** Gives the number of an expression, or -1 when the model on show does not know the name. */
  expression(name: string): number {
    return [...EXPRESSIONS, ...this.ownExpressions].indexOf(name)
  }

  setActivity(index: number) { this.#c.set_activity(index) }
  play(index: number, speed: number, intensity: number): number { return this.#c.play(index, speed, intensity) }
  setExpression(face: number, weight: number | null): boolean { return this.#c.set_expression(face, weight) }
  supports(index: number): boolean { return this.#c.supports(index) }
  supportsExpression(face: number): boolean { return this.#c.supports_expression(face) }
  stop() { this.#c.stop() }
  setHalted(halted: boolean) { this.#c.set_halted(halted) }
  setReducedMotion(reduced: boolean) { this.#c.set_reduced_motion(reduced) }
  setGestures(on: boolean) { this.#c.set_gestures(on) }
  update(dt: number) { this.#c.update(dt) }
  view(yaw: number, pitch: number, zoom: number) { this.#c.view(yaw, pitch, zoom) }
  render(width: number, height: number): boolean { return this.#c.render(width, height) }

  /** Bits. */
  motionChannels(index: number): number { return this.#bindings.motion_info(index)[0] }
  motionRequired(index: number): number { return this.#bindings.motion_info(index)[1] }
  /** In seconds. */
  motionDuration(index: number): number { return this.#bindings.motion_info(index)[2] }

  setProfile(p: ResolvedProfile) {
    this.#c.set_profile(p.animationSpeed, p.animationIntensity, p.idleFrequency, p.blinkFrequency)
  }

  interact(encoded: number[]): boolean { return this.#c.interact(new Float32Array(encoded)) }
  pointer(yaw: number, pitch: number) { this.#c.set_pointer(yaw, pitch) }

  setBehavior(activity: number, encoded: number[], slots: [string, SlotSpec | null][]): boolean {
    return this.#c.set_behavior(activity, new Float32Array(encoded), JSON.stringify(slots))
  }
  resetBehavior(activity: number) { this.#c.reset_behavior(activity) }
  behaviorDefault(activity: number): number[] { return [...this.#bindings.behavior_default(activity)] }

  /** With `held` it stays, even when nothing wears it. */
  loadAsset(bytes: ArrayBuffer, key: string, anchor: string, follow: number, transform: TransformArray,
    fit: Required<AccessoryFit> | null, covers: string[], held: boolean): AssetOutcome {
    return answer(this.#c.load_asset(new Uint8Array(bytes), JSON.stringify({ key, anchor, follow, transform, fit, covers }), held))
  }

  /** Checks a part and keeps it until the next dress() that leaves it out. */
  loadPart(bytes: ArrayBuffer, { bindings, under, raise }: PartSpec): PartOutcome {
    return answer(this.#c.load_part(new Uint8Array(bytes), JSON.stringify({ bindings, under, raise })))
  }

  /** Lets go of the parts that were loaded and never shown. */
  dropParts() { this.#c.drop_parts() }

  /** Shows the look at once, or changes nothing. */
  dress(look: Look): { ok: true } | { ok: false; code: ErrorCode; message: string } {
    return answer(this.#c.dress(JSON.stringify(look)))
  }

  compatibility(handle: number): { status: CompatibilityStatus; scale: number } {
    const [status, scale] = this.#c.compatibility(handle)
    return { status: COMPATIBILITY[status], scale }
  }
  hasMeasurement(name: string): boolean { return this.#c.has_measurement(name) }
  holdAsset(handle: number, held: boolean) { this.#c.hold_asset(handle, held) }
  dropLeaving(handle: number) { this.#c.drop_leaving(handle) }
  assetAlive(handle: number): boolean { return this.#c.asset_alive(handle) }

  /** Gives 0, or a status. */
  attach(id: number, handle: number, anchor: string, slot: string, follow: number, visible: boolean,
    transition: number, transform: TransformArray, dynamics: number[], materials: number[]): number {
    return this.#c.attach(id, slot, visible, JSON.stringify({ handle, anchor, follow, transition, transform, dynamics, materials }))
  }
  detach(id: number): boolean { return this.#c.detach(id) }
  setVisible(id: number, visible: boolean): boolean { return this.#c.set_visible(id, visible) }
  setTransform(id: number, mask: number, transform: TransformArray): boolean {
    return this.#c.set_transform(id, mask, new Float32Array(transform))
  }
  setMaterials(id: number, materials: number[]): boolean { return this.#c.set_materials(id, new Float32Array(materials)) }
  materials(handle: number): string[] { return this.#c.asset_materials(handle) }
  shown(id: number): boolean { return this.#c.shown(id) }
  anchors(): string[] { return this.#c.anchors() }

  takeEvents(): RuntimeEvent[] {
    const numbers = this.#c.take_events()
    const events: RuntimeEvent[] = []
    for (let i = 0; i < numbers.length; i += 3) {
      const motion = MOTIONS[numbers[i + 1]]
      events.push(numbers[i] === 0
        ? { type: 'start', motion }
        : { type: 'end', motion, reason: numbers[i + 2] === 0 ? 'finished' : 'cancelled' })
    }
    return events
  }

  destroy() {
    this.#gpu++
    this.#c.free()
  }
}
