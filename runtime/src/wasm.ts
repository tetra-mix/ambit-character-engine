import createRuntime, { type RuntimeModule } from './runtime.mjs'
import type { ParsedConfig } from './config.js'
import { CharacterError, MOTIONS, type ErrorCode, type RuntimeEvent } from './types.js'

const MAX_MODEL_BYTES = 256 * 1024 * 1024

let compiled: Promise<WebAssembly.Module> | undefined

function compile(): Promise<WebAssembly.Module> {
  compiled ??= WebAssembly.compileStreaming(fetch(new URL('./runtime.wasm', import.meta.url))).catch(error => {
    compiled = undefined
    throw error
  })
  return compiled
}

const LOAD_STATUS: Record<number, ErrorCode> = {
  1: 'INVALID_MODEL',
  2: 'UNSUPPORTED_MODEL',
  3: 'INVALID_CONFIG',
  4: 'WEBGL_UNAVAILABLE',
}

export type LoadOutcome = { ok: true; warnings: string[] } | { ok: false; code: ErrorCode; message: string }

export class Runtime {
  private constructor(
    private readonly m: RuntimeModule,
    private readonly context: number,
    private readonly ptr: number,
  ) {}

  static async create(gl: WebGL2RenderingContext, seed: number): Promise<Runtime | undefined> {
    let m: RuntimeModule
    try {
      const module = await compile()
      let failed: (error: unknown) => void = () => {}
      const instantiation = new Promise<never>((_, reject) => { failed = reject })
      m = await Promise.race([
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
    const context = m.GL.registerContext(gl, { majorVersion: 2, minorVersion: 0 })
    m.GL.makeContextCurrent(context)
    const ptr = m._ace_create(seed >>> 0)
    if (!ptr) {
      m.GL.deleteContext(context)
      return undefined
    }
    return new Runtime(m, context, ptr)
  }

  load(bytes: ArrayBuffer, config: ParsedConfig): LoadOutcome {
    const { m, ptr } = this
    m._ace_config(ptr, config.jumpHeight, config.tiltDegrees)
    for (const b of config.bindings) {
      const node = this.string(b.node)
      const target = this.string(b.target)
      m._ace_bind(ptr, b.eye, node, target)
      m._free(node)
      m._free(target)
    }
    if (bytes.byteLength > MAX_MODEL_BYTES) {
      return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'model is larger than 256 MB' }
    }
    const data = m._malloc(bytes.byteLength)
    if (!data) return { ok: false, code: 'UNSUPPORTED_MODEL', message: 'not enough memory for the model' }
    m.HEAPU8.set(new Uint8Array(bytes), data)
    const status = m._ace_load(ptr, data, bytes.byteLength)
    const warnings = this.takeWarnings()
    if (status !== 0) return { ok: false, code: LOAD_STATUS[status], message: m.UTF8ToString(m._ace_message(ptr)) }
    return { ok: true, warnings }
  }

  restore(): boolean {
    return this.m._ace_restore(this.ptr) === 0
  }

  setActivity(index: number) { this.m._ace_set_activity(this.ptr, index) }
  play(index: number, speed: number, intensity: number): number { return this.m._ace_play(this.ptr, index, speed, intensity) }
  setExpression(eye: number, weight: number | null): boolean {
    return this.m._ace_set_expression(this.ptr, eye, weight ?? NaN) !== 0
  }
  supports(index: number): boolean { return this.m._ace_supports(this.ptr, index) !== 0 }
  supportsExpression(eye: number): boolean { return this.m._ace_supports_expression(this.ptr, eye) !== 0 }
  stop() { this.m._ace_stop(this.ptr) }
  setHalted(halted: boolean) { this.m._ace_set_halted(this.ptr, halted ? 1 : 0) }
  setReducedMotion(reduced: boolean) { this.m._ace_set_reduced_motion(this.ptr, reduced ? 1 : 0) }
  update(dt: number) { this.m._ace_update(this.ptr, dt) }
  render(width: number, height: number) { this.m._ace_render(this.ptr, width, height) }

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
    this.m.GL.deleteContext(this.context)
  }

  private takeWarnings(): string[] {
    const { m, ptr } = this
    const out: string[] = []
    const n = m._ace_warning_count(ptr)
    for (let i = 0; i < n; i++) out.push(m.UTF8ToString(m._ace_warning(ptr, i)))
    m._ace_clear_warnings(ptr)
    return out
  }

  private string(text: string): number {
    const size = this.m.lengthBytesUTF8(text) + 1
    const p = this.m._malloc(size)
    this.m.stringToUTF8(text, p, size)
    return p
  }
}
