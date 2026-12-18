export interface RuntimeModule {
  HEAPU8: Uint8Array
  GL: {
    registerContext(context: WebGL2RenderingContext, attributes: { majorVersion: number; minorVersion: number }): number
    makeContextCurrent(handle: number): boolean
    deleteContext(handle: number): void
  }
  UTF8ToString(pointer: number): string
  stringToUTF8(text: string, pointer: number, maxBytes: number): void
  lengthBytesUTF8(text: string): number
  _malloc(size: number): number
  _free(pointer: number): void
  _ace_create(seed: number): number
  _ace_destroy(instance: number): void
  _ace_config(instance: number, jumpHeight: number, tiltDegrees: number): void
  _ace_bind(instance: number, eye: number, node: number, target: number): void
  _ace_load(instance: number, bytes: number, size: number): number
  _ace_restore(instance: number): number
  _ace_message(instance: number): number
  _ace_warning_count(instance: number): number
  _ace_warning(instance: number, index: number): number
  _ace_clear_warnings(instance: number): void
  _ace_set_activity(instance: number, activity: number): void
  _ace_play(instance: number, motion: number, speed: number, intensity: number): number
  _ace_set_expression(instance: number, eye: number, weight: number): number
  _ace_supports(instance: number, motion: number): number
  _ace_supports_expression(instance: number, eye: number): number
  _ace_stop(instance: number): void
  _ace_set_halted(instance: number, halted: number): void
  _ace_set_reduced_motion(instance: number, reduced: number): void
  _ace_update(instance: number, dt: number): void
  _ace_render(instance: number, width: number, height: number): void
  _ace_take_events(instance: number, count: number): number
}

export default function createRuntime(options: {
  instantiateWasm(
    imports: WebAssembly.Imports,
    receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ): object
}): Promise<RuntimeModule>
