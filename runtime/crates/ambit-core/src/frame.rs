use glam::{Mat4, Vec3};

use crate::motion::Pose;

/** The size of a model in its own units, at rest. */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame {
    pub lo: Vec3,
    pub hi: Vec3,
    pub center: Vec3,
    pub min_y: f32,
    pub height: f32,
    pub radius: f32,
}

impl Default for Frame {
    fn default() -> Self {
        Self { lo: Vec3::splat(-0.5), hi: Vec3::splat(0.5), center: Vec3::ZERO, min_y: -0.5, height: 1.0, radius: 0.5 }
    }
}

/** How far a character reaches from its center, with its height as the unit. */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Extent {
    pub radius: f32,
    pub top: f32,
}

impl Default for Extent {
    fn default() -> Self {
        Self { radius: 0.5, top: 0.5 }
    }
}

impl Extent {
    pub fn include(&mut self, other: Extent) {
        self.radius = self.radius.max(other.radius);
        self.top = self.top.max(other.top);
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ortho {
    pub left: f32,
    pub right: f32,
    pub bottom: f32,
    pub top: f32,
    pub near: f32,
    pub far: f32,
}

const STRETCH_MARGIN: f32 = 1.1;
const TALLEST_STRETCH: f32 = 1.14;
const MAX_LIFT: f32 = 0.10;
const MAX_SHIFT: f32 = 0.09;

/** From the units of the model to those of the picture, where the character is 1 tall. It stretches from the feet up. */
pub fn root_matrix(pose: &Pose, frame: &Frame) -> Mat4 {
    let body = &pose.body;
    let bottom = Vec3::new(0.0, (frame.min_y - frame.center.y) / frame.height, 0.0);
    let side = 1.0 / body.scale_y.sqrt();
    Mat4::from_translation(body.translate)
        * Mat4::from_quat(body.rotate)
        * Mat4::from_translation(bottom)
        * Mat4::from_scale(body.grow * Vec3::new(side, body.scale_y, side))
        * Mat4::from_translation(-bottom)
        * Mat4::from_scale(Vec3::splat(1.0 / frame.height))
        * Mat4::from_translation(-frame.center)
}

pub fn character_extent(frame: &Frame) -> Extent {
    Extent { radius: frame.radius / frame.height, top: 0.5 }
}

/** What the picture shows, so that no motion leaves it. */
pub fn framing(extent: &Extent, jump_height: f32, aspect: f32) -> Ortho {
    let half = STRETCH_MARGIN * extent.radius;
    let stretched_top = TALLEST_STRETCH * (extent.top + 0.5) - 0.5;
    let lift = jump_height.max(MAX_LIFT);
    let (mut left, mut right, mut bottom, mut top) = (-half - MAX_SHIFT, half + MAX_SHIFT, -half, half.max(stretched_top) + lift);
    let (width, height) = (right - left, top - bottom);
    if width / height < aspect {
        let grow = (height * aspect - width) / 2.0;
        left -= grow;
        right += grow;
    } else {
        let grow = (width / aspect - height) / 2.0;
        bottom -= grow;
        top += grow;
    }
    let depth = 2.0 * half + lift + 1.0;
    Ortho { left, right, bottom, top, near: -depth, far: depth }
}
