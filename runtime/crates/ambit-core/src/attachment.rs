//! Accessories: where they sit, how they come and go, and how they sway.

use std::f32::consts::PI;

use glam::{BVec3, Mat3, Mat4, Quat, Vec3};

use crate::appearance::{FollowMode, MaterialOverride, Placement, Transition};
use crate::behavior::SlotAsset;
use crate::frame::{Extent, Frame, character_extent, root_matrix};
use crate::model::{Anchor, ModelData};
use crate::motion::{Pose, smoothstep};

pub const MAX_ASSETS: usize = 32;
pub const MAX_BASE_ATTACHMENTS: usize = 16;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Dynamics {
    pub frequency: f32,
    pub damping_ratio: f32,
    pub max_offset: f32,
    /** In degrees. */
    pub max_angle: f32,
    pub translation_axes: BVec3,
    pub rotation_axes: BVec3,
}

impl Default for Dynamics {
    fn default() -> Self {
        Self {
            frequency: 5.0,
            damping_ratio: 0.7,
            max_offset: 0.03,
            max_angle: 8.0,
            translation_axes: BVec3::TRUE,
            rotation_axes: BVec3::TRUE,
        }
    }
}

/** Sizes an accessory by a measurement of the character, such as the width of the head. */
#[derive(Clone, Debug, PartialEq)]
pub struct Fit {
    pub measurement: String,
    pub reference: f32,
    pub reference_height: f32,
    pub min_scale: f32,
    pub max_scale: f32,
}

impl Fit {
    pub fn scale(&self, height: f32, measurement: Option<f32>) -> f32 {
        let k = measurement.map_or(1.0, |m| (m * self.reference_height / self.reference).clamp(self.min_scale, self.max_scale));
        height / self.reference_height * k
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AssetDefaults {
    pub anchor: String,
    pub transform: Placement,
    pub follow: FollowMode,
    /** By which a character names it in its overrides. */
    pub key: String,
    pub fit: Option<Fit>,
    /** The places it covers, such as the scalp. The parts of a character say what changes there. */
    pub covers: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CharacterFit {
    pub height: f32,
    pub measurements: Vec<(String, f32)>,
    pub overrides: Vec<(String, Placement)>,
}

impl Default for CharacterFit {
    fn default() -> Self {
        Self { height: 1.0, measurements: Vec::new(), overrides: Vec::new() }
    }
}

impl CharacterFit {
    pub fn measurement(&self, name: &str) -> Option<f32> {
        self.measurements.iter().find(|(n, _)| n == name).map(|(_, v)| *v)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Compatibility {
    Compatible,
    RequiresAdjustment,
    Incompatible,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AttachSpec {
    pub asset: i32,
    pub anchor: String,
    /** Empty for none. A slot holds one accessory. */
    pub slot: String,
    pub transform: Placement,
    pub follow: FollowMode,
    pub visible: bool,
    pub transition: Transition,
    pub materials: Vec<MaterialOverride>,
    pub dynamics: Option<Dynamics>,
}

impl Default for AttachSpec {
    fn default() -> Self {
        Self {
            asset: 0,
            anchor: String::new(),
            slot: String::new(),
            transform: Placement::default(),
            follow: FollowMode::Rigid,
            visible: true,
            transition: Transition::Instant,
            materials: Vec::new(),
            dynamics: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum AttachError {
    UnknownAnchor,
    UnknownAsset,
    LimitExceeded,
}

/** An accessory in a picture. */
#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub asset: i32,
    pub matrix: Mat4,
    pub materials: Vec<MaterialOverride>,
}

const POP_PEAK: f32 = 1.15;
const POP_RISE: f32 = 0.2;
const POP_DURATION: f32 = 0.35;
const SCALE_DURATION: f32 = 0.25;
const LEAVE_DURATION: f32 = 0.2;
const DYNAMICS_STEP: f32 = 1.0 / 240.0;
const DYNAMICS_RESET: f32 = 0.25;
const OUTLINE_DIRECTIONS: usize = 128;

struct Asset {
    handle: i32,
    defaults: AssetDefaults,
    outline: Vec<Vec3>,
    held: bool,
    materials: Vec<String>,
}

struct Attachment {
    id: i32,
    spec: AttachSpec,
    /** The transition that the last call asked for, until it is used. */
    pending: Option<Transition>,
}

/** Follows the anchor on a spring. What is drawn is kept within the limits as an offset and a turn from the anchor. */
#[derive(Clone, Copy)]
struct Spring {
    pending: f32,
    position: Vec3,
    velocity: Vec3,
    last_position: Vec3,
    rotation: Quat,
    last_rotation: Quat,
    spin: Vec3,
    offset: Vec3,
    turn: Vec3,
}

#[derive(Clone, Copy, PartialEq)]
enum Owner {
    Host(i32),
    Behavior,
}

/** Something that is drawn. It outlives its attachment for the time it takes to leave. */
struct Visual {
    owner: Owner,
    slot: String,
    asset: i32,
    anchor: String,
    transform: Placement,
    follow: FollowMode,
    kind: Transition,
    t: f32,
    leaving: bool,
    from: f32,
    local: Mat4,
    materials: Vec<MaterialOverride>,
    dynamics: Option<Dynamics>,
    spring: Option<Spring>,
}

impl Visual {
    fn scale(&self) -> f32 {
        let t = self.t;
        match self.kind {
            Transition::Instant => f32::from(!self.leaving),
            _ if self.leaving => self.from * (1.0 - smoothstep(t / LEAVE_DURATION)),
            // From where it was when it comes back before it has left.
            Transition::Scale => self.from + (1.0 - self.from) * smoothstep(t / SCALE_DURATION),
            Transition::Pop if t < POP_RISE => self.from + (POP_PEAK - self.from) * smoothstep(t / POP_RISE),
            Transition::Pop => POP_PEAK + (1.0 - POP_PEAK) * smoothstep((t - POP_RISE) / (POP_DURATION - POP_RISE)),
        }
    }

    fn begin(&mut self, kind: Transition, leaving: bool, instant: bool) {
        self.from = self.scale();
        self.kind = if instant { Transition::Instant } else { kind };
        self.t = 0.0;
        self.leaving = leaving;
    }
}

fn orthonormal(m: &Mat4) -> Mat3 {
    let x = m.x_axis.truncate().normalize();
    let z = x.cross(m.y_axis.truncate()).normalize();
    Mat3::from_cols(x, z.cross(x), z)
}

/** The axis times the angle, the short way round. */
fn rotation_vector(q: Quat) -> Vec3 {
    let q = if q.w < 0.0 { -q } else { q };
    let s = q.xyz().length();
    if s < 1e-7 { 2.0 * q.xyz() } else { q.xyz() * (2.0 * s.atan2(q.w) / s) }
}

fn from_rotation_vector(r: Vec3) -> Quat {
    let angle = r.length();
    if angle < 1e-7 {
        Quat::from_xyzw(0.5 * r.x, 0.5 * r.y, 0.5 * r.z, 1.0).normalize()
    } else {
        Quat::from_axis_angle(r / angle, angle)
    }
}

fn anchor_scale(anchor: &Mat4) -> f32 {
    let det = Mat3::from_mat4(*anchor).determinant().abs();
    if det > 1e-12 { det.cbrt() } else { 1.0 }
}

fn mask(axes: BVec3, v: Vec3) -> Vec3 {
    Vec3::select(axes, v, Vec3::ZERO)
}

/**
 * The points of a model that lie farthest out, which is all that its size depends on. The corners of its box would lie far
 * outside of anything round, and a character would look small under a hat.
 */
pub fn outline(data: &ModelData) -> Vec<Vec3> {
    let mut far = [(f32::MIN, Vec3::ZERO); OUTLINE_DIRECTIONS];
    let directions: [Vec3; OUTLINE_DIRECTIONS] = std::array::from_fn(|i| {
        // Spread evenly over a sphere.
        let y = 1.0 - (2 * i + 1) as f32 / OUTLINE_DIRECTIONS as f32;
        let (sin, cos) = (i as f32 * 2.399_963).sin_cos();
        let r = (1.0 - y * y).sqrt();
        Vec3::new(r * cos, y, r * sin)
    });
    for p in &data.primitives {
        for v in &p.position {
            let v = p.world.transform_point3(*v);
            for (d, best) in directions.iter().zip(&mut far) {
                let reach = v.dot(*d);
                if reach > best.0 {
                    *best = (reach, v);
                }
            }
        }
    }
    let mut points: Vec<Vec3> = Vec::new();
    for (reach, v) in far {
        if reach > f32::MIN && !points.contains(&v) {
            points.push(v);
        }
    }
    points
}

pub fn attachment_matrix(pose: &Pose, frame: &Frame, anchor: &Mat4, local: &Mat4, follow: FollowMode) -> Mat4 {
    let root = root_matrix(pose, frame);
    if follow == FollowMode::Deform {
        return root * *anchor * *local;
    }
    let point = root.transform_point3(anchor.w_axis.truncate());
    let mut orientation = *anchor;
    orientation.w_axis = glam::Vec4::W;
    Mat4::from_translation(point)
        * Mat4::from_quat(pose.body.rotate)
        * Mat4::from_scale(Vec3::splat(pose.body.grow / frame.height))
        * orientation
        * *local
}

impl Spring {
    fn at(position: Vec3, rotation: Quat) -> Self {
        Self {
            pending: 0.0,
            position,
            velocity: Vec3::ZERO,
            last_position: position,
            rotation,
            last_rotation: rotation,
            spin: Vec3::ZERO,
            offset: Vec3::ZERO,
            turn: Vec3::ZERO,
        }
    }

    fn step(&mut self, d: &Dynamics, target: Vec3, axes: &Mat3, facing: Quat, dt: f32) {
        self.pending += dt;
        let steps = (self.pending / DYNAMICS_STEP) as i32;
        self.pending -= steps as f32 * DYNAMICS_STEP;
        let omega = 2.0 * PI * d.frequency;
        let (k, c) = (omega * omega, 2.0 * d.damping_ratio * omega);
        for i in 1..=steps {
            let f = i as f32 / steps as f32;
            let p = self.last_position.lerp(target, f);
            let q = self.last_rotation.slerp(facing, f);
            self.velocity += (k * (p - self.position) - c * self.velocity) * DYNAMICS_STEP;
            self.position += self.velocity * DYNAMICS_STEP;
            self.spin += (k * rotation_vector(q * self.rotation.inverse()) - c * self.spin) * DYNAMICS_STEP;
            self.rotation = (from_rotation_vector(self.spin * DYNAMICS_STEP) * self.rotation).normalize();
        }
        if steps > 0 {
            self.last_position = target;
            self.last_rotation = facing;
        }
        let to_local = axes.transpose();
        self.offset = mask(d.translation_axes, to_local * (self.position - target)).clamp_length_max(d.max_offset);
        self.turn = mask(d.rotation_axes, to_local * rotation_vector(self.rotation * facing.inverse()))
            .clamp_length_max(d.max_angle.to_radians());
        self.position = target + *axes * self.offset;
        self.rotation = (from_rotation_vector(*axes * self.turn) * facing).normalize();
    }
}

#[derive(Default)]
pub struct Attachments {
    assets: Vec<Asset>,
    attachments: Vec<Attachment>,
    behavior: Vec<SlotAsset>,
    anchors: Vec<Anchor>,
    visuals: Vec<Visual>,
    character: CharacterFit,
    last_handle: i32,
    halted: bool,
    reduced: bool,
}

impl Attachments {
    /** `outline` is what `outline` gives for the model, and `materials` are the names of its materials. None when `MAX_ASSETS` are alive. */
    pub fn add_asset(&mut self, defaults: AssetDefaults, outline: Vec<Vec3>, held: bool, materials: Vec<String>) -> Option<i32> {
        if self.assets.len() >= MAX_ASSETS {
            return None;
        }
        self.last_handle += 1;
        self.assets.push(Asset { handle: self.last_handle, defaults, outline, held, materials });
        Some(self.last_handle)
    }

    pub fn set_held(&mut self, handle: i32, held: bool) {
        if let Some(a) = self.assets.iter_mut().find(|a| a.handle == handle) {
            a.held = held;
        }
    }

    fn asset(&self, handle: i32) -> Option<&Asset> {
        self.assets.iter().find(|a| a.handle == handle)
    }
    pub fn alive(&self, handle: i32) -> bool {
        self.asset(handle).is_some()
    }
    pub fn material_names(&self, handle: i32) -> Option<&[String]> {
        self.asset(handle).map(|a| &a.materials[..])
    }
    fn anchor(&self, name: &str) -> Option<&Mat4> {
        self.anchors.iter().find(|a| a.name == name).map(|a| &a.matrix)
    }

    pub fn attach(&mut self, id: i32, spec: AttachSpec) -> Result<(), AttachError> {
        if !self.alive(spec.asset) {
            return Err(AttachError::UnknownAsset);
        }
        if self.anchor(&spec.anchor).is_none() {
            return Err(AttachError::UnknownAnchor);
        }
        let replaced = self.attachments.iter().position(|a| !spec.slot.is_empty() && a.spec.slot == spec.slot);
        if replaced.is_none() && self.attachments.len() >= MAX_BASE_ATTACHMENTS {
            return Err(AttachError::LimitExceeded);
        }
        if let Some(i) = replaced {
            let old = self.attachments.remove(i);
            self.leave(old.id, spec.transition);
        }
        let pending = Some(spec.transition);
        self.attachments.push(Attachment { id, spec, pending });
        self.sync();
        Ok(())
    }

    pub fn detach(&mut self, id: i32) -> bool {
        let Some(i) = self.attachments.iter().position(|a| a.id == id) else { return false };
        let old = self.attachments.remove(i);
        self.leave(id, old.spec.transition);
        self.sync();
        true
    }

    fn leave(&mut self, id: i32, kind: Transition) {
        let instant = self.halted || self.reduced;
        for v in self.visuals.iter_mut().filter(|v| v.owner == Owner::Host(id) && !v.leaving) {
            v.begin(kind, true, instant);
        }
    }

    /** Ends the leaving transitions that still show the asset. What is attached stays. */
    pub fn drop_leaving(&mut self, asset: i32) {
        self.visuals.retain(|v| !(v.leaving && v.asset == asset));
    }

    /** False when nothing is attached under this number. */
    fn change(&mut self, id: i32, change: impl FnOnce(&mut Attachment)) -> bool {
        let Some(a) = self.attachments.iter_mut().find(|a| a.id == id) else { return false };
        change(a);
        self.sync();
        true
    }

    pub fn set_visible(&mut self, id: i32, visible: bool) -> bool {
        self.change(id, |a| {
            if a.spec.visible != visible {
                a.pending = Some(a.spec.transition);
            }
            a.spec.visible = visible;
        })
    }

    pub fn set_transform(&mut self, id: i32, position: Option<Vec3>, rotation: Option<Quat>, scale: Option<Vec3>) -> bool {
        self.change(id, |a| {
            let t = &mut a.spec.transform;
            t.position = position.unwrap_or(t.position);
            t.rotation = rotation.map_or(t.rotation, Quat::normalize);
            t.scale = scale.unwrap_or(t.scale);
        })
    }

    pub fn set_materials(&mut self, id: i32, materials: Vec<MaterialOverride>) -> bool {
        self.change(id, |a| a.spec.materials = materials)
    }

    pub fn shown(&self, id: i32) -> bool {
        self.visuals.iter().any(|v| v.owner == Owner::Host(id) && !v.leaving)
    }

    /** True once something that covers the place has at least half its size. */
    pub fn covers(&self, place: &str) -> bool {
        self.visuals.iter().any(|v| {
            let covers = self.asset(v.asset).is_some_and(|a| a.defaults.covers.iter().any(|c| c == place));
            covers && self.anchor(&v.anchor).is_some() && v.scale() >= 0.5
        })
    }

    pub fn set_behavior(&mut self, slots: Vec<SlotAsset>) {
        self.behavior = slots;
        self.sync();
    }

    /** A slot that names no anchor takes everything about the place from the asset. */
    fn resolved(&self, s: &SlotAsset) -> SlotAsset {
        let mut out = s.clone();
        if let Some(a) = self.asset(s.asset).filter(|_| s.anchor.is_empty()) {
            out.anchor = a.defaults.anchor.clone();
            out.transform = a.defaults.transform;
            out.follow = a.defaults.follow;
        }
        out
    }

    /** Returns the anchors that something needs and that are not there any more. */
    pub fn set_anchors(&mut self, anchors: Vec<Anchor>) -> Vec<String> {
        self.anchors = anchors;
        self.reset_dynamics();
        let slots = self.behavior.iter().filter(|s| s.asset > 0).map(|s| self.resolved(s).anchor);
        let mut missing: Vec<String> = Vec::new();
        for name in self.attachments.iter().map(|a| a.spec.anchor.clone()).chain(slots) {
            if self.anchor(&name).is_none() && !missing.contains(&name) {
                missing.push(name);
            }
        }
        // On another model nothing eases to its place.
        let halted = std::mem::replace(&mut self.halted, true);
        self.sync();
        self.halted = halted;
        missing
    }

    pub fn set_character(&mut self, character: CharacterFit) {
        self.character = character;
        self.sync();
    }

    pub fn set_measurements(&mut self, measurements: Vec<(String, f32)>) {
        self.character.measurements = measurements;
        self.sync();
    }

    fn local_matrix(&self, asset: &Asset, anchor: &Mat4, transform: &Placement) -> Mat4 {
        let mut local = transform.matrix();
        let a = anchor_scale(anchor);
        if let Some(fit) = &asset.defaults.fit {
            let scale = fit.scale(self.character.height, self.character.measurement(&fit.measurement)) / a;
            local = Mat4::from_scale(Vec3::splat(scale)) * local;
        }
        let key = &asset.defaults.key;
        if let Some((_, over)) = self.character.overrides.iter().rev().find(|(k, _)| k == key && !key.is_empty()) {
            let position = over.position * (self.character.height / a);
            local = Placement { position, ..*over }.matrix() * local;
        }
        local
    }

    /** How well an asset fits the character, and the scale it gets. */
    pub fn compatibility(&self, handle: i32) -> (Compatibility, f32) {
        let Some(a) = self.asset(handle) else { return (Compatibility::Compatible, 1.0) };
        if self.anchor(&a.defaults.anchor).is_none() {
            return (Compatibility::Incompatible, 1.0);
        }
        let Some(fit) = &a.defaults.fit else { return (Compatibility::Compatible, 1.0) };
        let m = self.character.measurement(&fit.measurement);
        let status = if m.is_some() { Compatibility::Compatible } else { Compatibility::RequiresAdjustment };
        (status, fit.scale(self.character.height, m))
    }

    pub fn set_clock(&mut self, halted: bool, reduced: bool) {
        self.halted = halted;
        self.reduced = reduced;
    }

    /** What the host has attached gives way to an accessory of the behavior in the same slot. */
    fn wanted(&self, spec: &AttachSpec) -> bool {
        spec.visible
            && self.anchor(&spec.anchor).is_some()
            && self.alive(spec.asset)
            && (spec.slot.is_empty() || !self.behavior.iter().any(|s| s.slot == spec.slot))
    }

    /** Brings what is drawn in line with what is attached. */
    fn sync(&mut self) {
        let instant = self.halted || self.reduced;
        let mut visuals = std::mem::take(&mut self.visuals);
        for v in visuals.iter_mut().filter(|v| !v.leaving) {
            let mut kind = Transition::Scale;
            let keep = match v.owner {
                Owner::Behavior => self.behavior.iter().any(|s| s.slot == v.slot && s.asset == v.asset),
                Owner::Host(id) => self.attachments.iter().find(|a| a.id == id).is_some_and(|a| {
                    kind = a.pending.unwrap_or(kind);
                    self.wanted(&a.spec)
                }),
            };
            if !keep {
                let kind = if self.anchor(&v.anchor).is_some() { kind } else { Transition::Instant };
                v.begin(kind, true, instant);
            }
        }

        let of_host = self.attachments.iter().filter(|a| self.wanted(&a.spec)).map(|a| {
            let s = &a.spec;
            let slot = SlotAsset {
                slot: s.slot.clone(),
                asset: s.asset,
                anchor: s.anchor.clone(),
                transform: s.transform,
                follow: s.follow,
                transition: a.pending.unwrap_or(Transition::Scale),
                materials: s.materials.clone(),
                dynamics: s.dynamics,
            };
            (Owner::Host(a.id), slot)
        });
        let of_behavior = self
            .behavior
            .iter()
            .map(|s| self.resolved(s))
            .filter(|s| self.alive(s.asset) && self.anchor(&s.anchor).is_some())
            .map(|s| (Owner::Behavior, s));
        for (owner, s) in of_host.chain(of_behavior) {
            let same = |v: &Visual| v.owner == owner && (owner != Owner::Behavior || (v.slot == s.slot && v.asset == s.asset));
            let i = visuals.iter().position(same).unwrap_or_else(|| {
                visuals.push(Visual {
                    owner,
                    slot: s.slot.clone(),
                    asset: s.asset,
                    anchor: s.anchor.clone(),
                    transform: s.transform,
                    follow: s.follow,
                    kind: Transition::Instant,
                    t: 0.0,
                    // So that it comes in below.
                    leaving: true,
                    from: 0.0,
                    local: Mat4::IDENTITY,
                    materials: Vec::new(),
                    dynamics: None,
                    spring: None,
                });
                visuals.len() - 1
            });
            let v = &mut visuals[i];
            if v.leaving {
                v.begin(s.transition, false, instant);
            }
            if v.anchor != s.anchor || s.dynamics.is_none() {
                v.spring = None;
            }
            v.asset = s.asset;
            v.anchor = s.anchor;
            v.transform = s.transform;
            v.follow = s.follow;
            v.materials = s.materials;
            v.dynamics = s.dynamics;
        }
        for v in &mut visuals {
            if let (Some(asset), Some(anchor)) = (self.asset(v.asset), self.anchor(&v.anchor)) {
                v.local = self.local_matrix(asset, anchor, &v.transform);
            }
        }
        self.visuals = visuals;
        for a in &mut self.attachments {
            a.pending = None;
        }
        self.update(0.0);
    }

    pub fn update(&mut self, dt: f32) {
        let mut visuals = std::mem::take(&mut self.visuals);
        visuals.retain_mut(|v| {
            v.t += dt;
            !v.leaving || (v.kind != Transition::Instant && v.t < LEAVE_DURATION && self.anchor(&v.anchor).is_some())
        });
        self.visuals = visuals;
    }

    /** Puts swaying attachments at rest, for when the host could not draw for a while. */
    pub fn reset_dynamics(&mut self) {
        for v in &mut self.visuals {
            v.spring = None;
        }
    }

    pub fn simulate(&mut self, pose: &Pose, frame: &Frame, dt: f32) {
        if self.halted {
            return;
        }
        for v in &mut self.visuals {
            let anchor = self.anchors.iter().find(|a| a.name == v.anchor);
            let (Some(d), Some(anchor)) = (&v.dynamics, anchor) else { continue };
            let at = attachment_matrix(pose, frame, &anchor.matrix, &Mat4::IDENTITY, v.follow);
            let target = at.w_axis.truncate();
            let axes = orthonormal(&at);
            let facing = Quat::from_mat3(&axes);
            match &mut v.spring {
                Some(s) if dt <= DYNAMICS_RESET && !self.reduced => s.step(d, target, &axes, facing, dt),
                spring => *spring = Some(Spring::at(target, facing)),
            }
        }
    }

    pub fn items(&self, pose: &Pose, frame: &Frame) -> Vec<Item> {
        let item = |v: &Visual| {
            let anchor = self.anchor(&v.anchor)?;
            let scale = v.scale();
            if scale <= 0.0 {
                return None;
            }
            let mut matrix = attachment_matrix(pose, frame, anchor, &v.local, v.follow) * Mat4::from_scale(Vec3::splat(scale));
            if let (Some(_), Some(s)) = (v.dynamics, v.spring) {
                let at = attachment_matrix(pose, frame, anchor, &Mat4::IDENTITY, v.follow);
                let pivot = at.w_axis.truncate();
                let axes = orthonormal(&at);
                matrix = Mat4::from_translation(pivot + axes * s.offset)
                    * Mat4::from_quat(from_rotation_vector(axes * s.turn))
                    * Mat4::from_translation(-pivot)
                    * matrix;
            }
            Some(Item { asset: v.asset, matrix, materials: v.materials.clone() })
        };
        self.visuals.iter().filter_map(item).collect()
    }

    /** How far the character reaches with all it wears or could wear, so that the picture does not jump with the activity. */
    pub fn extent<'a>(&self, frame: &Frame, slots: impl Iterator<Item = &'a SlotAsset>) -> Extent {
        let mut e = character_extent(frame);
        let rest = Pose::default();
        let mut include = |asset: i32, anchor: &str, transform: &Placement, dynamics: &Option<Dynamics>| {
            let (Some(asset), Some(anchor)) = (self.asset(asset), self.anchor(anchor)) else { return };
            let sway = dynamics.map_or(0.0, |d| d.max_offset);
            let local = self.local_matrix(asset, anchor, transform);
            let m = attachment_matrix(&rest, frame, anchor, &local, FollowMode::Deform);
            for &p in &asset.outline {
                let p = m.transform_point3(p);
                e.include(Extent { radius: p.length() + sway, top: p.y + sway });
            }
        };
        for Attachment { spec: s, .. } in &self.attachments {
            include(s.asset, &s.anchor, &s.transform, &s.dynamics);
        }
        for s in slots.map(|s| self.resolved(s)) {
            include(s.asset, &s.anchor, &s.transform, &s.dynamics);
        }
        e
    }

    /** Forgets the assets that nothing uses any more, and returns their handles. */
    pub fn collect<'a>(&mut self, slots: impl Iterator<Item = &'a SlotAsset>) -> Vec<i32> {
        let used: Vec<i32> = (slots.map(|s| s.asset))
            .chain(self.behavior.iter().map(|s| s.asset))
            .chain(self.attachments.iter().map(|a| a.spec.asset))
            .chain(self.visuals.iter().map(|v| v.asset))
            .collect();
        let mut freed = Vec::new();
        self.assets.retain(|a| {
            let keep = a.held || used.contains(&a.handle);
            if !keep {
                freed.push(a.handle);
            }
            keep
        });
        freed
    }
}
