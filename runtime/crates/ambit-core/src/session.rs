//! One character as a host sees it.

use crate::appearance::{MaterialOverride, NamedColor, Part, extent_in, resolve_colors};
use crate::attachment::{AssetDefaults, AttachError, AttachSpec, Attachments, CharacterFit, Item, outline};
use crate::behavior::{Definition, Group, MAX_BEHAVIOR_SLOTS};
use crate::controller::Controller;
use crate::frame::{Extent, Frame, root_matrix};
use crate::model::{
    Anchor, AnchorSpec, Binding, MAX_EXPRESSIONS, ModelAsset, ModelData, ModelError, Warning, WarningCode, unsupported,
};
use crate::motion::{Activity, FACE_COUNT, Motion, MotionConfig, smoothstep};
use crate::player::{Bend, Capabilities, Event, PlayResult, Profile};
use crate::reaction::Reaction;
use glam::{Mat4, Quat, Vec3};

pub const MAX_ASSET_BYTES: usize = 64 << 20;
const EXTENT_EASE: f32 = 0.3;

/** What a host says about a model, next to the bytes of the GLB. */
#[derive(Clone, Debug, Default)]
pub struct ModelDescription {
    /** The names of the expressions the character adds. The first one has the number `FACE_COUNT`. */
    pub expressions: Vec<String>,
    /** A bit for each expression that shapes the eyes. The eyelids open as its weight goes up, since morph targets add up. */
    pub override_blink: u32,
    pub bindings: Vec<Binding>,
    pub anchors: Vec<AnchorSpec>,
    pub config: MotionConfig,
    /** The height is taken from the model. */
    pub fit: CharacterFit,
}

/** Parses the GLB of an accessory. The caller uploads the data and then gives it to `Session::add_asset`. */
pub fn load_accessory(bytes: Vec<u8>) -> Result<(ModelAsset, ModelData), ModelError> {
    if bytes.len() > MAX_ASSET_BYTES {
        return Err(unsupported("accessory is larger than 64 MB"));
    }
    let asset = ModelAsset::parse(bytes)?;
    let data = asset.bind(&[], &[], &Vec::new(), &mut Vec::new())?;
    Ok((asset, data))
}

/** A part of the character. It is drawn with the matrix and the face of the character. */
#[derive(Clone, Debug, PartialEq)]
pub struct PartItem {
    /** `Part::id`. */
    pub part: i32,
    pub materials: Vec<MaterialOverride>,
    /** One flag for each primitive. */
    pub hidden: Vec<bool>,
}

/**
 * All a renderer needs for one picture, whatever draws it. Matrices are right-handed and Y-up.
 * It holds everything itself, so it stays valid when the session goes on.
 */
#[derive(Clone, Debug, PartialEq)]
pub struct CharacterState {
    /** The number of ticks so far. */
    pub frame_no: u64,
    /** Goes up by one with every model. A picture of an older generation shows the wrong meshes. */
    pub model_generation: u64,
    pub root: Mat4,
    /** The weights of the expressions, by the number in `Binding::face`. Parts take them too. */
    pub face: [f32; MAX_EXPRESSIONS],
    /** The colors of the character itself. */
    pub materials: Vec<MaterialOverride>,
    pub parts: Vec<PartItem>,
    pub items: Vec<Item>,
    /** With the easing towards new accessories already applied. */
    pub extent: Extent,
    pub jump_height: f32,
    /** How far a motion has taken the character off the ground, with its height as the unit. */
    pub lift: f32,
    /** How much larger than at rest the body is, in the direction in which it is stretched most. */
    pub stretched: f32,
}

struct WornPart {
    part: Part,
    materials: Vec<MaterialOverride>,
}

/** What the model has by itself, without its parts. */
#[derive(Default)]
struct Body {
    caps: Capabilities,
    expressions: u32,
    materials: Vec<String>,
    anchors: Vec<String>,
    /** In the current shape. */
    places: Vec<Anchor>,
}

/** Eases the framing from one extent to another. */
struct Easing {
    now: Extent,
    from: Extent,
    to: Extent,
    t: f32,
}

impl Easing {
    fn at(extent: Extent) -> Self {
        Self { now: extent, from: extent, to: extent, t: EXTENT_EASE }
    }

    fn update(&mut self, dt: f32) {
        if self.t >= EXTENT_EASE {
            return;
        }
        self.t = (self.t + dt).min(EXTENT_EASE);
        let a = smoothstep(self.t / EXTENT_EASE);
        self.now.radius = self.from.radius + (self.to.radius - self.from.radius) * a;
        self.now.top = self.from.top + (self.to.top - self.from.top) * a;
    }
}

/**
 * One character without its GPU resources: behavior, pose, attachments, the table of assets and the framing.
 *
 * A host changes the model in two steps, so that a failed upload leaves the old model in place: it binds a `ModelAsset`,
 * uploads the result, and then calls `set_model`. The session never keeps meshes. Handles of assets that nothing uses any
 * more pile up until `take_released`, so that the host can free their GPU resources.
 */
pub struct Session {
    controller: Controller,
    attachments: Attachments,
    frame: Frame,
    description: ModelDescription,
    body: Body,
    shape_extent: Extent,
    parts: Vec<WornPart>,
    colors: Vec<NamedColor>,
    body_colors: Vec<MaterialOverride>,
    expressions: u32,
    /** Of the character's own expressions. */
    weights: [f32; MAX_EXPRESSIONS],
    accessories_version: u32,
    extent: Easing,
    frame_no: u64,
    generation: u64,
    moved: bool,
    released: Vec<i32>,
}

const NO_EXTENT: Extent = Extent { radius: 0.0, top: -0.5 };

impl Session {
    pub fn new(seed: u64) -> Self {
        Self {
            controller: Controller::new(seed),
            attachments: Attachments::default(),
            frame: Frame::default(),
            description: ModelDescription::default(),
            body: Body::default(),
            shape_extent: NO_EXTENT,
            parts: Vec::new(),
            colors: Vec::new(),
            body_colors: Vec::new(),
            expressions: 0,
            weights: [0.0; MAX_EXPRESSIONS],
            accessories_version: 0,
            extent: Easing::at(Extent::default()),
            frame_no: 0,
            generation: 0,
            moved: false,
            released: Vec::new(),
        }
    }

    /** Shows a parsed model. Returns the warnings about anchors that attachments use and the model lacks. */
    pub fn set_model(&mut self, data: &ModelData, description: ModelDescription) -> Vec<Warning> {
        self.frame = data.frame;
        self.description = description;
        self.description.fit.height = data.frame.height;
        self.controller.set_model(data.caps, self.description.config);
        self.expressions = data.expressions;
        self.weights = [0.0; MAX_EXPRESSIONS];
        self.attachments.set_character(self.description.fit.clone());
        self.body = Body {
            caps: data.caps,
            expressions: data.expressions,
            materials: data.materials.clone(),
            anchors: data.anchors.iter().map(|a| a.name.clone()).collect(),
            places: data.anchors.clone(),
        };
        self.shape_extent = NO_EXTENT;
        self.parts.clear();
        self.colors.clear();
        self.body_colors.clear();
        let missing = self.place_anchors();
        self.sync();
        self.extent = Easing::at(self.target_extent());
        self.generation += 1;
        self.moved = false;
        let warning = |name| Warning { code: WarningCode::AnchorMissing, message: format!("anchor {name} is not on this model") };
        missing.into_iter().map(warning).collect()
    }

    /** Puts the anchors where the shape and the parts have them. */
    fn place_anchors(&mut self) -> Vec<String> {
        let mut anchors = self.body.places.clone();
        for (name, height) in self.parts.iter().flat_map(|w| &w.part.raise) {
            for a in anchors.iter_mut().filter(|a| a.name == *name) {
                a.matrix.w_axis.y += height;
            }
        }
        self.attachments.set_anchors(anchors)
    }

    /** Puts the same model in another shape: `data` is what binding gives for it. Nothing that is playing stops. */
    pub fn set_shape(&mut self, data: &ModelData) {
        self.body.places.clone_from(&data.anchors);
        self.place_anchors();
        self.shape_extent = extent_in(data, &self.frame);
        self.sync();
        self.reframe();
    }

    /** Replaces those of the description. */
    pub fn set_measurements(&mut self, measurements: Vec<(String, f32)>) {
        self.description.fit.measurements.clone_from(&measurements);
        self.attachments.set_measurements(measurements);
        self.reframe();
    }

    /** Replaces all parts. A new model starts without parts, in its own shape and colors. */
    pub fn set_parts(&mut self, parts: Vec<Part>) {
        let mut caps = self.body.caps;
        self.expressions = self.body.expressions;
        for p in &parts {
            for f in 0..FACE_COUNT {
                caps[f] |= p.caps[f];
            }
            self.expressions |= p.expressions;
        }
        let raised = |parts: &[WornPart]| parts.iter().flat_map(|w| w.part.raise.clone()).collect::<Vec<_>>();
        let before = raised(&self.parts);
        self.parts = parts.into_iter().map(|part| WornPart { part, materials: Vec::new() }).collect();
        if raised(&self.parts) != before {
            self.place_anchors();
        }
        self.controller.set_capabilities(caps);
        self.recolor();
        self.reframe();
    }

    pub fn set_colors(&mut self, colors: Vec<NamedColor>) {
        self.colors = colors;
        self.recolor();
    }

    fn recolor(&mut self) {
        self.body_colors = resolve_colors(&self.colors, &self.body.materials);
        for w in &mut self.parts {
            w.materials = resolve_colors(&self.colors, &w.part.materials);
        }
    }

    /** After a change of the look. A model that has not moved yet starts in the right size. */
    fn reframe(&mut self) {
        self.retarget();
        if !self.moved {
            self.extent = Easing::at(self.extent.to);
        }
    }

    /** Eases the framing towards what is worn now. */
    fn retarget(&mut self) {
        let target = self.target_extent();
        self.extent = if self.controller.player().halted() {
            Easing::at(target)
        } else {
            Easing { now: self.extent.now, from: self.extent.now, to: target, t: 0.0 }
        };
    }

    fn target_extent(&self) -> Extent {
        let mut e = self.attachments.extent(&self.frame, self.controller.behavior().all_accessories());
        e.include(self.shape_extent);
        for w in &self.parts {
            e.include(w.part.extent);
        }
        e
    }

    pub fn frame(&self) -> &Frame {
        &self.frame
    }
    pub fn has_model(&self) -> bool {
        self.generation > 0
    }
    pub fn description(&self) -> &ModelDescription {
        &self.description
    }
    pub fn anchor_names(&self) -> &[String] {
        &self.body.anchors
    }
    pub fn attachments(&self) -> &Attachments {
        &self.attachments
    }

    /** Returns the handle, or None when `MAX_ASSETS` are alive. */
    pub fn add_asset(&mut self, defaults: AssetDefaults, data: &ModelData, held: bool) -> Option<i32> {
        self.attachments.add_asset(defaults, outline(data), held, data.materials.clone())
    }
    /** An asset that is not held goes away with the last thing that uses it. */
    pub fn hold_asset(&mut self, handle: i32, held: bool) {
        self.attachments.set_held(handle, held);
        self.sync();
    }
    /** See `Attachments::drop_leaving`. */
    pub fn drop_leaving(&mut self, handle: i32) {
        self.attachments.drop_leaving(handle);
        self.sync();
    }
    /** The handles of the assets that went away since the last call. */
    pub fn take_released(&mut self) -> Vec<i32> {
        std::mem::take(&mut self.released)
    }

    pub fn attach(&mut self, id: i32, spec: AttachSpec) -> Result<(), AttachError> {
        let result = self.attachments.attach(id, spec);
        self.sync();
        if result.is_ok() {
            self.retarget();
        }
        result
    }
    pub fn detach(&mut self, id: i32) -> bool {
        let ok = self.attachments.detach(id);
        self.sync();
        if ok {
            self.retarget();
        }
        ok
    }
    pub fn set_visible(&mut self, id: i32, visible: bool) -> bool {
        let ok = self.attachments.set_visible(id, visible);
        self.sync();
        ok
    }
    pub fn set_transform(&mut self, id: i32, position: Option<Vec3>, rotation: Option<Quat>, scale: Option<Vec3>) -> bool {
        let ok = self.attachments.set_transform(id, position, rotation, scale);
        if ok {
            self.retarget();
        }
        ok
    }
    pub fn set_materials(&mut self, id: i32, materials: Vec<MaterialOverride>) -> bool {
        self.attachments.set_materials(id, materials)
    }
    /** See `Attachments::reset_dynamics`. */
    pub fn reset_dynamics(&mut self) {
        self.attachments.reset_dynamics();
    }

    /** False when a slot names an asset that is not alive, or there are too many slots. */
    pub fn set_behavior(&mut self, activity: Activity, definition: Definition) -> bool {
        let slots = &definition.accessories;
        if slots.len() > MAX_BEHAVIOR_SLOTS || slots.iter().any(|s| s.asset != 0 && !self.attachments.alive(s.asset)) {
            return false;
        }
        self.controller.set_behavior(activity, Some(definition));
        self.sync();
        self.retarget();
        true
    }
    pub fn reset_behavior(&mut self, activity: Activity) {
        self.controller.set_behavior(activity, None);
        self.sync();
        self.retarget();
    }
    /** See `Controller::set_gestures`. */
    pub fn set_gestures(&mut self, on: bool) {
        self.controller.set_gestures(on);
        self.sync();
    }

    pub fn set_activity(&mut self, activity: Activity) {
        self.controller.set_activity(activity);
        self.sync();
    }
    pub fn play(&mut self, motion: Motion, speed: f32, intensity: f32) -> PlayResult {
        self.controller.play(motion, speed, intensity)
    }
    /** See `Controller::react`. */
    pub fn react(&mut self, reaction: Reaction, strength: f32) -> PlayResult {
        self.controller.react(reaction, strength)
    }
    /**
     * Holds an expression at a weight, or lets go of it. A standard one goes back to what the motions do, one of the
     * character's own to 0. False when the model does not have it.
     */
    pub fn set_expression(&mut self, face: usize, weight: Option<f32>) -> bool {
        if face < FACE_COUNT {
            return self.controller.set_expression(face, weight);
        }
        let supported = self.supports_expression(face);
        // One that is held can be let go of also after the part that has it was taken off.
        if supported || (weight.is_none() && face < self.weights.len()) {
            self.weights[face] = weight.unwrap_or(0.0);
        }
        supported
    }
    pub fn set_profile(&mut self, profile: Profile) {
        self.controller.set_profile(profile);
    }
    pub fn interact(&mut self, group: Option<Group>) -> bool {
        self.controller.interact(group)
    }
    pub fn set_pointer(&mut self, yaw: f32, pitch: f32) {
        self.controller.set_pointer(yaw, pitch);
    }
    /** See `Controller::set_facing`. */
    pub fn set_facing(&mut self, yaw: f32, pitch: f32) {
        self.controller.set_facing(yaw, pitch);
    }
    /** See `Controller::set_bend`. */
    pub fn set_bend(&mut self, bend: Bend) {
        self.controller.set_bend(bend);
    }
    pub fn stop(&mut self) {
        self.controller.stop();
        self.sync();
    }
    pub fn set_halted(&mut self, halted: bool) {
        self.controller.set_halted(halted);
        self.sync();
    }
    pub fn set_reduced_motion(&mut self, reduced: bool) {
        self.controller.set_reduced_motion(reduced);
        self.sync();
    }
    pub fn supports(&self, motion: Motion) -> bool {
        self.controller.player().supports(motion)
    }
    pub fn supports_expression(&self, face: usize) -> bool {
        face < MAX_EXPRESSIONS && self.expressions & (1 << face) != 0
    }

    /** Moves the clock on. The host limits the step. */
    pub fn tick(&mut self, dt: f32) {
        self.moved = true;
        self.controller.update(dt);
        self.attachments.update(dt);
        self.sync();
        self.attachments.simulate(&self.controller.pose(), &self.frame, dt);
        self.extent.update(dt);
        self.frame_no += 1;
    }

    pub fn state(&self) -> CharacterState {
        let pose = self.controller.pose();
        let mut face = self.weights;
        face[..FACE_COUNT].copy_from_slice(&pose.face);
        let shaping = self.description.override_blink & self.expressions;
        let eyes: f32 = (FACE_COUNT..MAX_EXPRESSIONS).filter(|f| shaping & (1 << f) != 0).map(|f| self.weights[f]).sum();
        for eyelid in &mut face[..2] {
            *eyelid *= 1.0 - eyes.min(1.0);
        }
        let part = |w: &WornPart| PartItem {
            part: w.part.id,
            materials: w.materials.clone(),
            hidden: w.part.hidden(|place| self.attachments.covers(place)),
        };
        CharacterState {
            frame_no: self.frame_no,
            model_generation: self.generation,
            root: root_matrix(&pose, &self.frame),
            face,
            materials: self.body_colors.clone(),
            parts: self.parts.iter().map(part).collect(),
            items: self.attachments.items(&pose, &self.frame),
            extent: self.extent.now,
            jump_height: self.controller.player().config().jump_height,
            lift: pose.body.translate.y,
            stretched: pose.body.scale_y.max(1.0 / pose.body.scale_y.sqrt()),
        }
    }

    /** Hands over the events since the last call. They pile up until then. */
    pub fn take_events(&mut self) -> Vec<Event> {
        self.controller.take_events()
    }

    /** Brings the attachments in line with the controller, and lets go of what nothing uses any more. */
    fn sync(&mut self) {
        let player = self.controller.player();
        let behavior = self.controller.behavior();
        self.attachments.set_clock(player.halted(), player.reduced_motion());
        if behavior.accessories_version() != self.accessories_version {
            self.accessories_version = behavior.accessories_version();
            self.attachments.set_behavior(behavior.current().accessories.clone());
        }
        self.released.extend(self.attachments.collect(behavior.all_accessories()));
    }
}
