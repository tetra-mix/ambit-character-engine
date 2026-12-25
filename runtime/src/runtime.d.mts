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
  _ace_override_blink(instance: number, face: number): void
  _ace_config(instance: number, jumpHeight: number, tiltDegrees: number): void
  _ace_bind(instance: number, face: number, node: number, target: number): void
  _ace_load(instance: number, bytes: number, size: number): number
  _ace_restore(instance: number): number
  _ace_message(instance: number): number
  _ace_warning_count(instance: number): number
  _ace_warning(instance: number, index: number): number
  _ace_clear_warnings(instance: number): void
  _ace_set_activity(instance: number, activity: number): void
  _ace_play(instance: number, motion: number, speed: number, intensity: number): number
  _ace_set_expression(instance: number, face: number, weight: number): number
  _ace_supports(instance: number, motion: number): number
  _ace_supports_expression(instance: number, face: number): number
  _ace_stop(instance: number): void
  _ace_set_halted(instance: number, halted: number): void
  _ace_set_reduced_motion(instance: number, reduced: number): void
  _ace_update(instance: number, dt: number): void
  _ace_render(instance: number, width: number, height: number): void
  _ace_take_events(instance: number, count: number): number
  _ace_scratch(instance: number, count: number): number
  _ace_anchor(instance: number, name: number, node: number, transform: number): void
  _ace_warning_code(instance: number, index: number): number
  _ace_motion_channels(motion: number): number
  _ace_motion_required(motion: number): number
  _ace_motion_duration(motion: number): number
  _ace_set_profile(instance: number, speed: number, intensity: number, idle: number, blink: number): void
  _ace_interact(instance: number, data: number, count: number): number
  _ace_pointer(instance: number, yaw: number, pitch: number): void
  _ace_behavior_slot(instance: number, slot: number, asset: number, anchor: number, follow: number, transition: number,
    transform: number): void
  _ace_behavior_set(instance: number, activity: number, data: number, count: number): number
  _ace_behavior_reset(instance: number, activity: number): void
  _ace_behavior_default(instance: number, activity: number, count: number): number
  _ace_asset_load(instance: number, bytes: number, size: number, key: number, anchor: number, follow: number,
    transform: number, measurement: number, held: number): number
  _ace_measurement(instance: number, name: number, value: number): void
  _ace_override(instance: number, key: number, transform: number): void
  _ace_compatibility(instance: number, handle: number, status: number): number
  _ace_has_measurement(instance: number, name: number): number
  _ace_asset_uploaded(instance: number, handle: number): number
  _ace_asset_hold(instance: number, handle: number, held: number): void
  _ace_asset_drop_leaving(instance: number, handle: number): void
  _ace_asset_alive(instance: number, handle: number): number
  _ace_attach(instance: number, id: number, asset: number, anchor: number, slot: number, follow: number,
    visible: number, transition: number, transform: number): number
  _ace_detach(instance: number, id: number): number
  _ace_set_visible(instance: number, id: number, visible: number): number
  _ace_set_transform(instance: number, id: number, mask: number, transform: number): number
  _ace_attachment_shown(instance: number, id: number): number
  _ace_inspector_create(): number
  _ace_inspect(instance: number, bytes: number, size: number): number
  _ace_inspected_material_count(instance: number): number
  _ace_inspected_material_name(instance: number, index: number): number
  _ace_inspected_target_count(instance: number): number
  _ace_inspected_target_name(instance: number, index: number): number
  _ace_inspected_node_count(instance: number): number
  _ace_inspected_node_name(instance: number, index: number): number
  _ace_inspected_height(instance: number): number
  _ace_set_materials(instance: number, id: number, materials: number): number
  _ace_asset_material_count(instance: number, asset: number): number
  _ace_asset_material_name(instance: number, asset: number, index: number): number
  _ace_part_begin(instance: number): void
  _ace_part_bind(instance: number, face: number, node: number, target: number): void
  _ace_part_cover(instance: number, place: number, node: number, show: number): void
  _ace_view(instance: number, yaw: number, pitch: number, zoom: number): void
  _ace_asset_cover(instance: number, handle: number, place: number): void
  _ace_part_load(instance: number, bytes: number, size: number): number
  _ace_look_begin(instance: number): void
  _ace_look_part(instance: number, handle: number): void
  _ace_look_shape(instance: number, target: number, weight: number): void
  _ace_look_color(instance: number, material: number, values: number): void
  _ace_look_measurement(instance: number, name: number, value: number): void
  _ace_look_commit(instance: number, lost: number): number
  _ace_anchor_count(instance: number): number
  _ace_anchor_name(instance: number, index: number): number
}

export default function createRuntime(options: {
  instantiateWasm(
    imports: WebAssembly.Imports,
    receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ): object
}): Promise<RuntimeModule>
