//! What a page calls for one character. Numbers and names that change with every frame go one by one. The rest goes as JSON,
//! and the calls that can be refused answer in JSON: `{"ok": true, …}` or `{"ok": false, "status": …, "message": …}`.
#![cfg(target_arch = "wasm32")]

mod gpu;

use std::collections::HashMap;

use ambit_core::appearance::{Cover, FollowMode, MaterialOverride, NamedColor, Part, PartDescription, Placement, Transition};
use ambit_core::attachment::{AssetDefaults, AttachError, AttachSpec, CharacterFit, Compatibility, Dynamics, Fit};
use ambit_core::behavior::{SlotAsset, decode_behavior, decode_group, default_behavior, encode_behavior};
use ambit_core::glam::{BVec3, Mat4, Quat, Vec3};
use ambit_core::model::{AnchorSpec, Binding, ErrorKind, ModelAsset, ModelData, ModelError, Shape, Warning};
use ambit_core::motion::{Activity, Motion, MotionConfig};
use ambit_core::player::{Event, Profile};
use ambit_core::session::{MAX_ASSET_BYTES, ModelDescription, Session, load_accessory};
use ambit_core::view::{Camera, PixelRect, character_view};
use ambit_render::Mesh;
use js_sys::Uint8Array;
use serde::Deserialize;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

use gpu::Gpu;

const MAX_PARTS: usize = 32;

/** The numbers are those of LOAD_STATUS in src/wasm.ts. */
#[derive(Clone, Copy)]
enum Status {
    InvalidModel = 1,
    UnsupportedModel = 2,
    InvalidConfig = 3,
    Gpu = 4,
    LimitExceeded = 5,
    UnknownAnchor = 6,
    UnknownAsset = 7,
}

struct Refusal(Status, String);

impl From<ModelError> for Refusal {
    fn from(e: ModelError) -> Self {
        let status = match e.kind {
            ErrorKind::Invalid => Status::InvalidModel,
            ErrorKind::Unsupported => Status::UnsupportedModel,
            ErrorKind::Config => Status::InvalidConfig,
        };
        Self(status, e.message)
    }
}

fn answer(result: Result<Value, Refusal>, warnings: &[Warning]) -> String {
    let mut out = match result {
        Ok(value) => value,
        Err(Refusal(status, message)) => json!({ "ok": false, "status": status as i32, "message": message }),
    };
    out["warnings"] = warnings.iter().map(|w| json!([w.code as i32, w.message])).collect();
    out.to_string()
}

/** What src/wasm.ts makes itself, so it always fits. */
fn parse<'a, T: Deserialize<'a>>(json: &'a str) -> T {
    serde_json::from_str(json).unwrap_or_else(|e| wasm_bindgen::throw_str(&e.to_string()))
}

/** Copies a file. A page may ask for more than there is memory. */
fn copy(bytes: &Uint8Array, what: &str) -> Result<Vec<u8>, Refusal> {
    let size = bytes.length() as usize;
    let mut out = Vec::new();
    if out.try_reserve_exact(size).is_err() {
        return Err(Refusal(Status::UnsupportedModel, format!("not enough memory for the {what}")));
    }
    out.resize(size, 0);
    bytes.copy_to(&mut out);
    Ok(out)
}

/** Position, rotation and scale. */
type Numbers = [f32; 10];

fn placement([px, py, pz, qx, qy, qz, qw, sx, sy, sz]: Numbers) -> Placement {
    Placement {
        position: Vec3::new(px, py, pz),
        rotation: Quat::from_xyzw(qx, qy, qz, qw).normalize(),
        scale: Vec3::new(sx, sy, sz),
    }
}

/** Starts with 0 when there are none. */
fn dynamics([on, frequency, damping_ratio, max_offset, max_angle, axes @ ..]: [f32; 11]) -> Option<Dynamics> {
    let [tx, ty, tz, rx, ry, rz] = axes.map(|a| a != 0.0);
    (on != 0.0).then_some(Dynamics {
        frequency,
        damping_ratio,
        max_offset,
        max_angle,
        translation_axes: BVec3::new(tx, ty, tz),
        rotation_axes: BVec3::new(rx, ry, rz),
    })
}

/** Red, green, blue and opacity. Below 0 is what stays. */
fn color([r, g, b, opacity]: [f32; 4]) -> (Option<Vec3>, Option<f32>) {
    ((r >= 0.0).then_some(Vec3::new(r, g, b)), (opacity >= 0.0).then_some(opacity))
}

/** The number of entries, and for each the index of the material and its color. */
fn materials(numbers: &[f32]) -> Vec<MaterialOverride> {
    let one = |&[index, r, g, b, a]: &[f32; 5]| {
        let (color, opacity) = color([r, g, b, a]);
        MaterialOverride { material: index as usize, color, opacity }
    };
    numbers.get(1..).unwrap_or_default().as_chunks().0.iter().map(one).collect()
}

fn follow(n: u32) -> FollowMode {
    if n == 1 { FollowMode::Deform } else { FollowMode::Rigid }
}
fn transition(n: u32) -> Transition {
    [Transition::Instant, Transition::Pop, Transition::Scale][n as usize]
}

#[derive(Deserialize)]
struct Bound {
    face: usize,
    node: String,
    target: String,
}

fn bindings(list: Vec<Bound>) -> Vec<Binding> {
    list.into_iter().map(|Bound { face, node, target }| Binding { face, node, target }).collect()
}

#[derive(Deserialize)]
struct Anchored {
    name: String,
    node: String,
    position: [f32; 3],
    rotation: [f32; 4],
}

/** ParsedConfig in src/config.ts. */
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    jump_height: f32,
    tilt_degrees: f32,
    expressions: Vec<String>,
    override_blink: Vec<u32>,
    bindings: Vec<Bound>,
    anchors: Vec<Anchored>,
    measurements: Vec<(String, f32)>,
    overrides: Vec<(String, Numbers)>,
}

impl From<Config> for ModelDescription {
    fn from(c: Config) -> Self {
        let anchor = |a: Anchored| AnchorSpec {
            name: a.name,
            node: a.node,
            position: a.position.into(),
            rotation: Quat::from_array(a.rotation),
        };
        Self {
            config: MotionConfig { jump_height: c.jump_height, tilt_degrees: c.tilt_degrees },
            expressions: c.expressions,
            override_blink: c.override_blink.iter().fold(0, |mask, face| mask | 1 << face),
            bindings: bindings(c.bindings),
            anchors: c.anchors.into_iter().map(anchor).collect(),
            fit: CharacterFit {
                measurements: c.measurements,
                overrides: c.overrides.into_iter().map(|(key, t)| (key, placement(t))).collect(),
                ..CharacterFit::default()
            },
        }
    }
}

#[derive(Deserialize)]
struct Fitted {
    measurement: String,
    reference: f32,
    #[serde(rename = "referenceHeight")]
    reference_height: f32,
    #[serde(rename = "minScale")]
    min_scale: f32,
    #[serde(rename = "maxScale")]
    max_scale: f32,
}

#[derive(Deserialize)]
struct AssetSpec {
    key: String,
    anchor: String,
    follow: u32,
    transform: Numbers,
    fit: Option<Fitted>,
    covers: Vec<String>,
}

#[derive(Deserialize)]
struct Under {
    place: String,
    hide: Vec<String>,
    show: Vec<String>,
}

#[derive(Deserialize)]
struct PartSpec {
    bindings: Vec<Bound>,
    under: Vec<Under>,
    raise: Vec<(String, f32)>,
}

/** What is worn, by the character or during an activity. */
#[derive(Deserialize)]
struct Wear {
    handle: i32,
    anchor: String,
    follow: u32,
    transition: u32,
    transform: Numbers,
    dynamics: [f32; 11],
    materials: Vec<f32>,
}

/** All that the parts, the colors and the shape of a character are at one time. */
#[derive(Default, Deserialize)]
struct Look {
    /** The handles of the parts. */
    parts: Vec<i32>,
    shape: Shape,
    colors: Vec<(String, [f32; 4])>,
    measurements: Vec<(String, f32)>,
}

/** An accessory. The file stays for when the GPU is lost. */
struct Asset {
    file: ModelAsset,
    mesh: Option<Mesh>,
}

/** A part that is loaded. It has the rest once it is worn, in the shape of the current look. */
struct Loaded {
    file: ModelAsset,
    description: PartDescription,
    targets: Vec<String>,
    part: Option<Part>,
    mesh: Option<Mesh>,
}

/** True when a model with these morph targets looks different in the other shape. */
fn reshapes(targets: &[String], a: &Shape, b: &Shape) -> bool {
    let weight = |shape: &Shape, target: &String| shape.iter().find(|(name, _)| name == target).map(|(_, w)| *w);
    targets.iter().any(|t| weight(a, t) != weight(b, t))
}

#[wasm_bindgen]
pub struct Character {
    session: Session,
    /** None before `draw_to`, and after the GPU was lost. */
    gpu: Option<Gpu>,
    file: Option<ModelAsset>,
    targets: Vec<String>,
    mesh: Option<Mesh>,
    assets: HashMap<i32, Asset>,
    parts: HashMap<i32, Loaded>,
    last_part: i32,
    look: Look,
    camera: Camera,
}

impl Character {
    /** None when the GPU is lost. */
    fn upload(&self, data: &ModelData) -> Result<Option<Mesh>, Refusal> {
        let uploaded = self.gpu.as_ref().map(|gpu| gpu.renderer.upload(data)).transpose();
        uploaded.map_err(|e| Refusal(Status::Gpu, format!("the model could not be uploaded to the GPU: {e}")))
    }

    fn forget(&mut self) {
        for handle in self.session.take_released() {
            self.assets.remove(&handle);
        }
    }

    fn try_load(&mut self, bytes: &Uint8Array, d: ModelDescription, warnings: &mut Vec<Warning>) -> Result<Value, Refusal> {
        let file = ModelAsset::parse(copy(bytes, "model")?)?;
        let data = file.bind(&d.bindings, &d.anchors, &Vec::new(), warnings)?;
        let Some(mesh) = self.upload(&data)? else {
            return Err(Refusal(Status::Gpu, "the GPU is lost".into()));
        };
        // Parts that were loaded for the new model and are not worn yet stay.
        let worn = std::mem::take(&mut self.look).parts;
        self.parts.retain(|handle, _| !worn.contains(handle));
        self.look.measurements = d.fit.measurements.clone();
        self.mesh = Some(mesh);
        self.file = Some(file);
        warnings.extend(self.session.set_model(&data, d));
        self.targets = data.targets;
        self.forget();
        Ok(json!({ "ok": true }))
    }

    fn try_load_asset(&mut self, bytes: &Uint8Array, spec: AssetSpec, held: bool) -> Result<Value, Refusal> {
        let (file, data) = load_accessory(copy(bytes, "accessory")?)?;
        let defaults = AssetDefaults {
            anchor: spec.anchor,
            transform: placement(spec.transform),
            follow: follow(spec.follow),
            key: spec.key,
            fit: spec.fit.map(|f| Fit {
                measurement: f.measurement,
                reference: f.reference,
                reference_height: f.reference_height,
                min_scale: f.min_scale,
                max_scale: f.max_scale,
            }),
            covers: spec.covers,
        };
        let mesh = self.upload(&data)?;
        let handle = self.session.add_asset(defaults, &data, held);
        let handle = handle.ok_or_else(|| Refusal(Status::LimitExceeded, "more than 32 assets are alive".into()))?;
        self.assets.insert(handle, Asset { file, mesh });
        Ok(json!({ "ok": true, "handle": handle }))
    }

    fn try_load_part(&mut self, bytes: &Uint8Array, spec: PartSpec, warnings: &mut Vec<Warning>) -> Result<Value, Refusal> {
        if bytes.length() as usize > MAX_ASSET_BYTES {
            return Err(Refusal(Status::UnsupportedModel, "part is larger than 64 MB".into()));
        }
        let file = ModelAsset::parse(copy(bytes, "part")?)?;
        let under = spec.under.into_iter().map(|u| Cover { place: u.place, hide: u.hide, show: u.show }).collect();
        let description = PartDescription { bindings: bindings(spec.bindings), under, raise: spec.raise };
        let targets = file.bind(&description.bindings, &[], &Vec::new(), warnings)?.targets;
        if self.parts.len() >= MAX_PARTS {
            return Err(Refusal(Status::LimitExceeded, "more than 32 parts are loaded".into()));
        }
        self.last_part += 1;
        self.parts.insert(self.last_part, Loaded { file, description, targets, part: None, mesh: None });
        Ok(json!({ "ok": true, "handle": self.last_part }))
    }

    /** Works the look out completely before anything of the old one is given up. */
    fn try_dress(&mut self, next: Look) -> Result<Value, Refusal> {
        let mut body = None;
        if let Some(file) = &self.file
            && reshapes(&self.targets, &self.look.shape, &next.shape)
        {
            let d = self.session.description();
            let data = file.bind(&d.bindings, &d.anchors, &next.shape, &mut Vec::new())?;
            let mesh = self.upload(&data)?;
            body = Some((data, mesh));
        }
        let mut fresh = Vec::new();
        for handle in &next.parts {
            let Some(p) = self.parts.get(handle) else {
                return Err(Refusal(Status::UnknownAsset, "a part is no longer loaded".into()));
            };
            if p.part.is_none() || reshapes(&p.targets, &self.look.shape, &next.shape) {
                let data = p.file.bind(&p.description.bindings, &[], &next.shape, &mut Vec::new())?;
                fresh.push((*handle, Part::new(*handle, &data, &p.description, self.session.frame()), self.upload(&data)?));
            }
        }

        if let Some((data, mesh)) = body {
            self.session.set_shape(&data);
            self.mesh = mesh;
        }
        for (handle, part, mesh) in fresh {
            let p = self.parts.get_mut(&handle).expect("found above");
            (p.part, p.mesh) = (Some(part), mesh);
        }
        if next.measurements != self.look.measurements {
            self.session.set_measurements(next.measurements.clone());
        }
        self.session.set_parts(next.parts.iter().filter_map(|handle| self.parts[handle].part.clone()).collect());
        let named = |(material, numbers): &(String, [f32; 4])| {
            let (color, opacity) = color(*numbers);
            NamedColor { material: material.clone(), color, opacity }
        };
        self.session.set_colors(next.colors.iter().map(named).collect());
        self.parts.retain(|handle, _| next.parts.contains(handle));
        self.look = next;
        Ok(json!({ "ok": true }))
    }

    /** Uploads everything to a new GPU. */
    fn upload_all(&mut self) -> Result<(), Refusal> {
        let d = self.session.description();
        let shape = &self.look.shape;
        if let Some(file) = &self.file {
            self.mesh = self.upload(&file.bind(&d.bindings, &d.anchors, shape, &mut Vec::new())?)?;
        }
        // Taken out while they change, and put back also when one of them fails.
        let mut assets = std::mem::take(&mut self.assets);
        let mut parts = std::mem::take(&mut self.parts);
        let result = (|| {
            for asset in assets.values_mut() {
                asset.mesh = self.upload(&asset.file.bind(&[], &[], &Vec::new(), &mut Vec::new())?)?;
            }
            for p in parts.values_mut().filter(|p| p.part.is_some()) {
                p.mesh = self.upload(&p.file.bind(&p.description.bindings, &[], &self.look.shape, &mut Vec::new())?)?;
            }
            Ok(())
        })();
        (self.assets, self.parts) = (assets, parts);
        result
    }
}

#[wasm_bindgen]
impl Character {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32) -> Self {
        Self {
            session: Session::new(seed.into()),
            gpu: None,
            file: None,
            targets: Vec::new(),
            mesh: None,
            assets: HashMap::new(),
            parts: HashMap::new(),
            last_part: 0,
            look: Look::default(),
            camera: Camera::default(),
        }
    }

    /** Takes a GPU, the first one or after `lose_gpu`. Everything there is goes to it. */
    pub fn draw_to(&mut self, gpu: Gpu) -> Result<(), JsError> {
        self.gpu = Some(gpu);
        self.upload_all().map_err(|Refusal(_, message)| JsError::new(&message))
    }

    /** Forgets what was on the GPU. The character goes on without being drawn. */
    pub fn lose_gpu(&mut self) {
        self.mesh = None;
        self.assets.values_mut().for_each(|a| a.mesh = None);
        self.parts.values_mut().for_each(|p| p.mesh = None);
        self.gpu = None;
        self.session.reset_dynamics();
    }

    pub fn load(&mut self, bytes: &Uint8Array, config: &str) -> String {
        let mut warnings = Vec::new();
        let result = self.try_load(bytes, parse::<Config>(config).into(), &mut warnings);
        answer(result, &warnings)
    }

    /** Tells what is in a model without showing it. */
    pub fn inspect(bytes: &Uint8Array, config: &str) -> String {
        let d = ModelDescription::from(parse::<Config>(config));
        let mut warnings = Vec::new();
        let mut inspect = || {
            let file = ModelAsset::parse(copy(bytes, "model")?)?;
            let data = file.bind(&d.bindings, &d.anchors, &Vec::new(), &mut warnings)?;
            Ok(json!({
                "ok": true,
                "materials": data.materials,
                "anchors": data.anchors.iter().map(|a| &a.name).collect::<Vec<_>>(),
                "targets": data.targets,
                "nodes": data.primitives.iter().map(|p| &p.node).collect::<Vec<_>>(),
                "height": data.frame.height,
            }))
        };
        let result = inspect();
        answer(result, &warnings)
    }

    /** With `held` the asset stays, even when nothing wears it. */
    pub fn load_asset(&mut self, bytes: &Uint8Array, spec: &str, held: bool) -> String {
        let result = self.try_load_asset(bytes, parse(spec), held);
        answer(result, &[])
    }

    /** Checks a part and keeps it until the next `dress` that leaves it out. */
    pub fn load_part(&mut self, bytes: &Uint8Array, spec: &str) -> String {
        let mut warnings = Vec::new();
        let result = self.try_load_part(bytes, parse(spec), &mut warnings);
        answer(result, &warnings)
    }

    /** Lets go of the parts that were loaded for a look that was never shown. */
    pub fn drop_parts(&mut self) {
        self.parts.retain(|handle, _| self.look.parts.contains(handle));
    }

    /** Shows the look at once, or changes nothing. */
    pub fn dress(&mut self, look: &str) -> String {
        answer(self.try_dress(parse(look)), &[])
    }

    /** False when nothing was drawn. */
    pub fn render(&mut self, width: u32, height: u32) -> Result<bool, JsError> {
        let (Some(gpu), Some(mesh)) = (&mut self.gpu, &self.mesh) else { return Ok(false) };
        if width == 0 || height == 0 {
            return Ok(false);
        }
        let rect = PixelRect { x: 0, y: 0, w: width as i32, h: height as i32 };
        let part = |handle: i32| self.parts.get(&handle)?.mesh.as_ref();
        let item = |handle: i32| self.assets.get(&handle)?.mesh.as_ref();
        let view = character_view(&self.session.state(), rect, (0, 1), &self.camera, mesh, part, item);
        gpu.draw((width, height), &[view]).map_err(|e| JsError::new(&e))
    }

    pub fn update(&mut self, dt: f32) {
        self.session.tick(dt);
        self.forget();
    }

    /** In radians. */
    pub fn view(&mut self, yaw: f32, pitch: f32, zoom: f32) {
        self.camera = Camera { orbit: Mat4::from_rotation_x(pitch) * Mat4::from_rotation_y(yaw), zoom };
    }

    /** For each event whether it is an end, the motion, and whether it was cancelled. */
    pub fn take_events(&mut self) -> Vec<u32> {
        let numbers = |e| match e {
            Event::Start(m) => [0, m as u32, 0],
            Event::Finished(m) => [1, m as u32, 0],
            Event::Cancelled(m) => [1, m as u32, 1],
        };
        self.session.take_events().into_iter().flat_map(numbers).collect()
    }

    pub fn set_activity(&mut self, activity: usize) {
        if let Some(activity) = Activity::from_index(activity) {
            self.session.set_activity(activity);
            self.forget();
        }
    }
    /** 0 when it has started, 1 when the model cannot, 2 when it cannot now. */
    pub fn play(&mut self, motion: usize, speed: f32, intensity: f32) -> u32 {
        Motion::from_index(motion).map_or(1, |m| self.session.play(m, speed, intensity) as u32)
    }
    pub fn supports(&self, motion: usize) -> bool {
        Motion::from_index(motion).is_some_and(|m| self.session.supports(m))
    }
    pub fn set_expression(&mut self, face: usize, weight: Option<f32>) -> bool {
        self.session.set_expression(face, weight)
    }
    pub fn supports_expression(&self, face: usize) -> bool {
        self.session.supports_expression(face)
    }
    pub fn stop(&mut self) {
        self.session.stop();
        self.forget();
    }
    pub fn set_halted(&mut self, halted: bool) {
        self.session.set_halted(halted);
    }
    pub fn set_reduced_motion(&mut self, reduced: bool) {
        self.session.set_reduced_motion(reduced);
    }
    pub fn set_gestures(&mut self, on: bool) {
        self.session.set_gestures(on);
    }
    pub fn set_profile(&mut self, speed: f32, intensity: f32, idle_frequency: f32, blink_frequency: f32) {
        self.session.set_profile(Profile { speed, intensity, idle_frequency, blink_frequency });
    }
    /** `group` is encoded as in src/behaviors.ts. */
    pub fn interact(&mut self, group: &[f32]) -> bool {
        decode_group(group).is_some_and(|group| self.session.interact(group))
    }
    pub fn set_pointer(&mut self, yaw: f32, pitch: f32) {
        self.session.set_pointer(yaw, pitch);
    }

    /** `slots` has the accessories by slot, with null for a slot that stays empty. */
    pub fn set_behavior(&mut self, activity: usize, behavior: &[f32], slots: &str) -> bool {
        let slot = |(slot, wear): (String, Option<Wear>)| match wear {
            None => SlotAsset { slot, ..SlotAsset::default() },
            Some(w) => SlotAsset {
                slot,
                asset: w.handle,
                anchor: w.anchor,
                transform: placement(w.transform),
                follow: follow(w.follow),
                transition: transition(w.transition),
                materials: materials(&w.materials),
                dynamics: dynamics(w.dynamics),
            },
        };
        let accessories = parse::<Vec<_>>(slots).into_iter().map(slot).collect();
        let (Some(activity), Some(d)) = (Activity::from_index(activity), decode_behavior(behavior)) else { return false };
        let set = self.session.set_behavior(activity, ambit_core::behavior::Definition { accessories, ..d });
        self.forget();
        set
    }
    pub fn reset_behavior(&mut self, activity: usize) {
        if let Some(activity) = Activity::from_index(activity) {
            self.session.reset_behavior(activity);
            self.forget();
        }
    }

    pub fn attach(&mut self, id: i32, slot: String, visible: bool, wear: &str) -> u32 {
        let w: Wear = parse(wear);
        let spec = AttachSpec {
            asset: w.handle,
            anchor: w.anchor,
            slot,
            transform: placement(w.transform),
            follow: follow(w.follow),
            visible,
            transition: transition(w.transition),
            materials: materials(&w.materials),
            dynamics: dynamics(w.dynamics),
        };
        let result = self.session.attach(id, spec);
        self.forget();
        match result {
            Ok(()) => 0,
            Err(AttachError::UnknownAnchor) => Status::UnknownAnchor as u32,
            Err(AttachError::UnknownAsset) => Status::UnknownAsset as u32,
            Err(AttachError::LimitExceeded) => Status::LimitExceeded as u32,
        }
    }
    pub fn detach(&mut self, id: i32) -> bool {
        let found = self.session.detach(id);
        self.forget();
        found
    }
    pub fn set_visible(&mut self, id: i32, visible: bool) -> bool {
        self.session.set_visible(id, visible)
    }
    /** The bits of `mask` say which of position, rotation and scale to change. */
    pub fn set_transform(&mut self, id: i32, mask: u32, transform: &[f32]) -> bool {
        let Ok(numbers) = transform.try_into() else { return false };
        let p = placement(numbers);
        let on = |bit| mask & bit != 0;
        self.session.set_transform(id, on(1).then_some(p.position), on(2).then_some(p.rotation), on(4).then_some(p.scale))
    }
    pub fn set_materials(&mut self, id: i32, numbers: &[f32]) -> bool {
        self.session.set_materials(id, materials(numbers))
    }
    pub fn shown(&self, id: i32) -> bool {
        self.session.attachments().shown(id)
    }

    pub fn hold_asset(&mut self, handle: i32, held: bool) {
        self.session.hold_asset(handle, held);
        self.forget();
    }
    pub fn drop_leaving(&mut self, handle: i32) {
        self.session.drop_leaving(handle);
        self.forget();
    }
    pub fn asset_alive(&self, handle: i32) -> bool {
        self.session.attachments().alive(handle)
    }
    pub fn asset_materials(&self, handle: i32) -> Vec<String> {
        self.session.attachments().material_names(handle).unwrap_or_default().to_vec()
    }
    /** 0 when it fits, 1 when it has to be adjusted, 2 when it does not, and the scale. */
    pub fn compatibility(&self, handle: i32) -> Vec<f32> {
        let (result, scale) = self.session.attachments().compatibility(handle);
        let index = match result {
            Compatibility::Compatible => 0.0,
            Compatibility::RequiresAdjustment => 1.0,
            Compatibility::Incompatible => 2.0,
        };
        vec![index, scale]
    }
    pub fn has_measurement(&self, name: &str) -> bool {
        self.look.measurements.iter().any(|(n, _)| n == name)
    }
    pub fn anchors(&self) -> Vec<String> {
        self.session.anchor_names().to_vec()
    }
}

/** What an activity does by default, encoded as in src/behaviors.ts. */
#[wasm_bindgen]
pub fn behavior_default(activity: usize) -> Vec<f32> {
    Activity::from_index(activity).map(|a| encode_behavior(&default_behavior(a))).unwrap_or_default()
}

/** The channels a motion moves and those a model needs for it, as bits, and how long it takes in seconds. */
#[wasm_bindgen]
pub fn motion_info(motion: usize) -> Vec<f32> {
    Motion::from_index(motion)
        .map(|m| m.def())
        .map_or(Vec::new(), |d| vec![f32::from(d.channels), f32::from(d.required), d.duration])
}
