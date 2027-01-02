//! How an accessory sways.

use std::f32::consts::PI;

use glam::{BVec3, Mat3, Mat4, Quat, Vec3};

const DYNAMICS_STEP: f32 = 1.0 / 240.0;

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

/** Follows the anchor on a spring. What is drawn is kept within the limits as an offset and a turn from the anchor. */
#[derive(Clone, Copy)]
pub struct Spring {
    pending: f32,
    position: Vec3,
    velocity: Vec3,
    last_position: Vec3,
    rotation: Quat,
    last_rotation: Quat,
    spin: Vec3,
    pub offset: Vec3,
    pub turn: Vec3,
}

pub fn orthonormal(m: &Mat4) -> Mat3 {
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

pub fn from_rotation_vector(r: Vec3) -> Quat {
    let angle = r.length();
    if angle < 1e-7 {
        Quat::from_xyzw(0.5 * r.x, 0.5 * r.y, 0.5 * r.z, 1.0).normalize()
    } else {
        Quat::from_axis_angle(r / angle, angle)
    }
}

fn mask(axes: BVec3, v: Vec3) -> Vec3 {
    Vec3::select(axes, v, Vec3::ZERO)
}

impl Spring {
    pub fn at(position: Vec3, rotation: Quat) -> Self {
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

    pub fn step(&mut self, d: &Dynamics, target: Vec3, axes: &Mat3, facing: Quat, dt: f32) {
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
