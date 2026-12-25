import { encodeDynamics } from './dynamics.js'
import createRuntime, { type RuntimeModule } from './runtime.mjs'
import type { SlotSpec } from './behaviors.js'
import type { ParsedConfig } from './config.js'
import type { ParsedPart } from './package.js'
import type { ResolvedProfile } from './profile.js'
import {
  CharacterError, EXPRESSIONS, MOTIONS,
  type AccessoryFit, type CompatibilityStatus, type ErrorCode, type RuntimeEvent, type WarningCode,
} from './types.js'

const MAX_MODEL_BYTES = 256 * 1024 * 1024

let compiled: Promise<WebAssembly.Module> | undefined

function compile(): Promise<WebAssembly.Module> {
  compiled ??= WebAssembly.compileStreaming(fetch(new URL('./runtime.wasm', import.meta.url))).catch(error => {
    compiled = undefined
    throw error
  })
  return compiled
}

async function instantiate(): Promise<RuntimeModule> {
  try {
    const module = await compile()
    let failed: (error: unknown) => void = () => {}
    const instantiation = new Promise<never>((_, reject) => { failed = reject })
    return await Promise.race([
      createRuntime({
        instantiateWasm(imports, receive) {
          WebAssembly.instantiate(module, imports).then(instance => receive(instance, module), failed)
          return {}
        },
      }),
      instantiation,
    ])
  } catch (error) {
    throw new CharacterError('FETCH_FAILED', 'The runtime Wasm could not be loaded', { cause: error })
  }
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
export type AssetOutcome = { ok: true; handle: number; uploaded: boolean } | { ok: false; code: ErrorCode; message: string }
export type PartOutcome = { ok: true; handle: number; warnings: Warning[] } | { ok: false; code: ErrorCode; message: string }
export type PartSpec = Pick<ParsedPart, 'bindings' | 'under'>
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

export class Runtime {
  /** The names of the expressions that only this model has. */
  ownExpressions: string[] = []

  private constructor(
    private readonly m: RuntimeModule,
    private readonly context: number,
    private readonly ptr: number,
  ) {}

  static async create(gl: WebGL2RenderingContext, seed: number): Promise<Runtime | undefined> {
    const m = await instantiate()
    const context = m.GL.registerContext(gl, { majorVersion: 2, minorVersion: 0 })
    m.GL.makeContextCurrent(context)
    const ptr = m._ace_create(seed >>> 0)
    if (!ptr) {
      m.GL.deleteContext(context)
      return undefined
    }
    return new Runtime(m, context, ptr)
  }

  static async inspector(): Promise<Runtime> {
    const m = await instantiate()
    return new Runtime(m, 0, m._ace_inspector_create())
  }

  load(bytes: ArrayBuffer, config: ParsedConfig): LoadOutcome {
    const { m, ptr } = this
    this.configure(config)
    if (bytes.byteLength > MAX_MODEL_BYTES) {
      return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'model is larger than 256 MB' }
    }
    const data = this.copy(bytes)
    if (!data) return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'not enough memory for the model' }
    const status = m._ace_load(ptr, data, bytes.byteLength)
    const warnings = this.takeWarnings()
    if (status !== 0) return { ok: false, code: LOAD_STATUS[status], message: m.UTF8ToString(m._ace_message(ptr)) }
    this.ownExpressions = config.expressions
    return { ok: true, warnings }
  }

  inspect(bytes: ArrayBuffer, config: ParsedConfig): Inspection {
    const { m, ptr } = this
    this.configure(config)
    const data = this.copy(bytes)
    if (!data) return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'not enough memory for the model', warnings: [] }
    const status = m._ace_inspect(ptr, data, bytes.byteLength)
    const warnings = this.takeWarnings()
    if (status !== 0) return { ok: false, code: LOAD_STATUS[status], message: m.UTF8ToString(m._ace_message(ptr)), warnings }
    const names = (count: number, name: (i: number) => number) => Array.from({ length: count }, (_, i) => m.UTF8ToString(name(i)))
    return {
      ok: true, warnings, anchors: this.anchors(), height: m._ace_inspected_height(ptr),
      materials: names(m._ace_inspected_material_count(ptr), i => m._ace_inspected_material_name(ptr, i)),
      targets: names(m._ace_inspected_target_count(ptr), i => m._ace_inspected_target_name(ptr, i)),
      nodes: names(m._ace_inspected_node_count(ptr), i => m._ace_inspected_node_name(ptr, i)),
    }
  }

  /** Gives the number of an expression, or -1 when the model on show does not know the name. */
  expression(name: string): number {
    return [...EXPRESSIONS, ...this.ownExpressions].indexOf(name)
  }

  private configure(config: ParsedConfig) {
    const { m, ptr } = this
    m._ace_config(ptr, config.jumpHeight, config.tiltDegrees)
    for (const b of config.bindings) {
      this.withStrings([b.node, b.target], ([node, target]) => m._ace_bind(ptr, b.face, node, target))
    }
    for (const face of config.overrideBlink) m._ace_override_blink(ptr, face)
    for (const a of config.anchors) {
      const floats = this.floats([...a.position, ...a.rotation])
      this.withStrings([a.name, a.node], ([name, node]) => m._ace_anchor(ptr, name, node, floats))
    }
    for (const [name, value] of config.measurements) {
      this.withStrings([name], ([n]) => m._ace_measurement(ptr, n, value))
    }
    for (const [key, t] of config.overrides) {
      const floats = this.floats(t)
      this.withStrings([key], ([k]) => m._ace_override(ptr, k, floats))
    }
  }

  restore(): boolean {
    return this.m._ace_restore(this.ptr) === 0
  }

  setActivity(index: number) { this.m._ace_set_activity(this.ptr, index) }
  play(index: number, speed: number, intensity: number): number { return this.m._ace_play(this.ptr, index, speed, intensity) }
  setExpression(face: number, weight: number | null): boolean {
    return this.m._ace_set_expression(this.ptr, face, weight ?? NaN) !== 0
  }
  supports(index: number): boolean { return this.m._ace_supports(this.ptr, index) !== 0 }
  supportsExpression(face: number): boolean { return this.m._ace_supports_expression(this.ptr, face) !== 0 }
  stop() { this.m._ace_stop(this.ptr) }
  setHalted(halted: boolean) { this.m._ace_set_halted(this.ptr, halted ? 1 : 0) }
  setReducedMotion(reduced: boolean) { this.m._ace_set_reduced_motion(this.ptr, reduced ? 1 : 0) }
  update(dt: number) { this.m._ace_update(this.ptr, dt) }
  view(yaw: number, pitch: number, zoom: number) { this.m._ace_view(this.ptr, yaw, pitch, zoom) }
  render(width: number, height: number) { this.m._ace_render(this.ptr, width, height) }

  motionChannels(index: number): number { return this.m._ace_motion_channels(index) }
  motionRequired(index: number): number { return this.m._ace_motion_required(index) }
  motionDuration(index: number): number { return this.m._ace_motion_duration(index) }

  setProfile(p: ResolvedProfile) {
    this.m._ace_set_profile(this.ptr, p.animationSpeed, p.animationIntensity, p.idleFrequency, p.blinkFrequency)
  }

  interact(encoded: number[]): boolean { return this.m._ace_interact(this.ptr, this.floats(encoded), encoded.length) > 0 }
  pointer(yaw: number, pitch: number) { this.m._ace_pointer(this.ptr, yaw, pitch) }

  setBehavior(activity: number, encoded: number[], slots: [string, SlotSpec | null][]): boolean {
    for (const [slot, spec] of slots) {
      const floats = this.floats([...spec?.transform ?? [0, 0, 0, 0, 0, 0, 1, 1, 1, 1], ...spec?.dynamics ?? encodeDynamics(null),
        ...spec?.materials ?? [0]])
      this.withStrings([slot, spec?.anchor ?? ''], ([s, a]) =>
        this.m._ace_behavior_slot(this.ptr, s, spec?.handle ?? 0, a, spec?.follow ?? 0, spec?.transition ?? 2, floats))
    }
    return this.m._ace_behavior_set(this.ptr, activity, this.floats(encoded), encoded.length) === 0
  }

  resetBehavior(activity: number) { this.m._ace_behavior_reset(this.ptr, activity) }

  behaviorDefault(activity: number): number[] {
    const { m } = this
    const countPtr = m._malloc(4)
    const data = m._ace_behavior_default(this.ptr, activity, countPtr) >> 2
    const count = new Int32Array(m.HEAPU8.buffer, countPtr, 1)[0]
    m._free(countPtr)
    return Array.from(new Float32Array(m.HEAPU8.buffer).subarray(data, data + count))
  }

  loadAsset(bytes: ArrayBuffer, key: string, anchor: string, follow: number, transform: TransformArray,
    fit: Required<AccessoryFit> | null, covers: string[], held: boolean): AssetOutcome {
    const { m, ptr } = this
    const data = this.copy(bytes)
    if (!data) return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'not enough memory for the accessory' }
    const fitValues = fit ? [1, fit.reference, fit.referenceHeight, fit.minScale, fit.maxScale] : [0, 0, 0, 0, 0]
    const floats = this.floats([...transform, ...fitValues])
    const handle = this.withStrings([key, anchor, fit?.measurement ?? ''], ([k, a, f]) =>
      m._ace_asset_load(ptr, data, bytes.byteLength, k, a, follow, floats, f, held ? 1 : 0))
    if (handle < 0) return { ok: false, code: LOAD_STATUS[-handle], message: m.UTF8ToString(m._ace_message(ptr)) }
    for (const name of covers) this.withStrings([name], ([n]) => m._ace_asset_cover(ptr, handle, n))
    return { ok: true, handle, uploaded: m._ace_asset_uploaded(ptr, handle) !== 0 }
  }

  /** Checks a part and keeps it until the next dress() that leaves it out. */
  loadPart(bytes: ArrayBuffer, part: PartSpec): PartOutcome {
    const { m, ptr } = this
    m._ace_part_begin(ptr)
    for (const b of part.bindings) this.withStrings([b.node, b.target], ([node, target]) => m._ace_part_bind(ptr, b.face, node, target))
    for (const { place, hide, show } of part.under) {
      for (const [list, on] of [[hide, 0], [show, 1]] as const) {
        for (const name of list) this.withStrings([place, name], ([p, n]) => m._ace_part_cover(ptr, p, n, on))
      }
    }
    const data = this.copy(bytes)
    if (!data) return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'not enough memory for the part' }
    const handle = m._ace_part_load(ptr, data, bytes.byteLength)
    const warnings = this.takeWarnings()
    if (handle < 0) return { ok: false, code: LOAD_STATUS[-handle], message: m.UTF8ToString(m._ace_message(ptr)) }
    return { ok: true, handle, warnings }
  }

  /** Shows the look at once, or changes nothing. */
  dress(look: Look, lost: boolean): { ok: true } | { ok: false; code: ErrorCode; message: string } {
    const { m, ptr } = this
    m._ace_look_begin(ptr)
    for (const handle of look.parts) m._ace_look_part(ptr, handle)
    for (const [target, weight] of look.shape) this.withStrings([target], ([t]) => m._ace_look_shape(ptr, t, weight))
    for (const [material, values] of look.colors) {
      const floats = this.floats(values)
      this.withStrings([material], ([name]) => m._ace_look_color(ptr, name, floats))
    }
    for (const [name, value] of look.measurements) this.withStrings([name], ([n]) => m._ace_look_measurement(ptr, n, value))
    const status = m._ace_look_commit(ptr, lost ? 1 : 0)
    return status === 0 ? { ok: true } : { ok: false, code: LOAD_STATUS[status], message: m.UTF8ToString(m._ace_message(ptr)) }
  }

  compatibility(handle: number): { status: CompatibilityStatus; scale: number } {
    const { m } = this
    const statusPtr = m._malloc(4)
    const scale = m._ace_compatibility(this.ptr, handle, statusPtr)
    const status = new Int32Array(m.HEAPU8.buffer, statusPtr, 1)[0]
    m._free(statusPtr)
    return { status: COMPATIBILITY[status], scale }
  }

  hasMeasurement(name: string): boolean {
    return this.withStrings([name], ([n]) => this.m._ace_has_measurement(this.ptr, n)) !== 0
  }

  holdAsset(handle: number, held: boolean) { this.m._ace_asset_hold(this.ptr, handle, held ? 1 : 0) }
  dropLeaving(handle: number) { this.m._ace_asset_drop_leaving(this.ptr, handle) }
  assetAlive(handle: number): boolean { return this.m._ace_asset_alive(this.ptr, handle) !== 0 }

  attach(id: number, handle: number, anchor: string, slot: string, follow: number, visible: boolean,
    transition: number, transform: TransformArray, dynamics: number[], materials: number[]): number {
    const floats = this.floats([...transform, ...dynamics, ...materials])
    return this.withStrings([anchor, slot], ([a, s]) =>
      this.m._ace_attach(this.ptr, id, handle, a, s, follow, visible ? 1 : 0, transition, floats))
  }

  detach(id: number): boolean { return this.m._ace_detach(this.ptr, id) !== 0 }
  setVisible(id: number, visible: boolean): boolean { return this.m._ace_set_visible(this.ptr, id, visible ? 1 : 0) !== 0 }
  setTransform(id: number, mask: number, transform: TransformArray): boolean {
    return this.m._ace_set_transform(this.ptr, id, mask, this.floats(transform)) !== 0
  }
  setMaterials(id: number, materials: number[]): boolean {
    return this.m._ace_set_materials(this.ptr, id, this.floats(materials)) !== 0
  }
  materials(handle: number): string[] {
    const { m, ptr } = this
    const out: string[] = []
    for (let i = 0; i < m._ace_asset_material_count(ptr, handle); i++) out.push(m.UTF8ToString(m._ace_asset_material_name(ptr, handle, i)))
    return out
  }
  shown(id: number): boolean { return this.m._ace_attachment_shown(this.ptr, id) !== 0 }

  anchors(): string[] {
    const out: string[] = []
    for (let i = 0; i < this.m._ace_anchor_count(this.ptr); i++) out.push(this.m.UTF8ToString(this.m._ace_anchor_name(this.ptr, i)))
    return out
  }

  takeEvents(): RuntimeEvent[] {
    const { m, ptr } = this
    const countPtr = m._malloc(4)
    const data = m._ace_take_events(ptr, countPtr) >> 2
    const count = new Int32Array(m.HEAPU8.buffer, countPtr, 1)[0]
    m._free(countPtr)
    const heap = new Int32Array(m.HEAPU8.buffer)
    const events: RuntimeEvent[] = []
    for (let i = 0; i < count; i++) {
      const [type, motion, reason] = heap.subarray(data + i * 3, data + i * 3 + 3)
      events.push(type === 0
        ? { type: 'start', motion: MOTIONS[motion] }
        : { type: 'end', motion: MOTIONS[motion], reason: reason === 0 ? 'finished' : 'cancelled' })
    }
    return events
  }

  destroy() {
    this.m._ace_destroy(this.ptr)
    if (this.context) this.m.GL.deleteContext(this.context)
  }

  private takeWarnings(): Warning[] {
    const { m, ptr } = this
    const out: Warning[] = []
    const n = m._ace_warning_count(ptr)
    for (let i = 0; i < n; i++) {
      out.push({ code: WARNINGS[m._ace_warning_code(ptr, i)], message: m.UTF8ToString(m._ace_warning(ptr, i)) })
    }
    m._ace_clear_warnings(ptr)
    return out
  }

  private copy(bytes: ArrayBuffer): number {
    const data = this.m._malloc(bytes.byteLength)
    if (data) this.m.HEAPU8.set(new Uint8Array(bytes), data)
    return data
  }

  private floats(values: number[]): number {
    const p = this.m._ace_scratch(this.ptr, values.length)
    new Float32Array(this.m.HEAPU8.buffer).set(values, p >> 2)
    return p
  }

  private withStrings<T>(texts: string[], use: (pointers: number[]) => T): T {
    const pointers = texts.map(text => {
      const size = this.m.lengthBytesUTF8(text) + 1
      const p = this.m._malloc(size)
      this.m.stringToUTF8(text, p, size)
      return p
    })
    try {
      return use(pointers)
    } finally {
      for (const p of pointers) this.m._free(p)
    }
  }
}
