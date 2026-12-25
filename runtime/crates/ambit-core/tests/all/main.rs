//! The tests that see the core from outside, in one binary.

macro_rules! near {
    ($a:expr, $b:expr, $eps:expr) => {{
        let (a, b, eps) = (f64::from($a), f64::from($b), f64::from($eps));
        assert!((a - b).abs() <= eps, "{} = {a}, expected {b}", stringify!($a));
    }};
}

mod appearance;
mod attachment;
mod behavior;
mod dynamics;
mod fitting;
mod golden;
mod model;
mod motion;
mod player;
#[path = "../scenario/mod.rs"]
mod scenario;
mod session;

use ambit_core::controller::Controller;
use ambit_core::glam::{BVec3, Mat4, Quat, Vec3};
use ambit_core::model::{AnchorSpec, Binding, ModelAsset, ModelData, Shape, Warning};
use ambit_core::motion::MotionConfig;
use ambit_core::player::Capabilities;

const STEP: f32 = 1.0 / 120.0;

/** The outline of a box. */
fn corners(lo: Vec3, hi: Vec3) -> Vec<Vec3> {
    let pick = |c: usize| Vec3::select(BVec3::new(c & 1 != 0, c & 2 != 0, c & 4 != 0), hi, lo);
    (0..8).map(pick).collect()
}

/** Eyes, left brow, right brow. */
fn controller(caps: [bool; 3]) -> Controller {
    let mut c = Controller::new(7);
    c.set_model([caps[0], caps[0], caps[1], caps[2]] as Capabilities, MotionConfig::default());
    c
}

fn eyed() -> Controller {
    controller([true, false, false])
}

fn run(c: &mut Controller, seconds: f32) {
    for _ in 0..(seconds / STEP).round() as usize {
        c.update(STEP);
    }
}

fn pitch(q: Quat) -> f32 {
    (2.0 * q.x.atan2(q.w)).to_degrees()
}
fn yaw(q: Quat) -> f32 {
    (2.0 * q.y.atan2(q.w)).to_degrees()
}
fn roll(q: Quat) -> f32 {
    (2.0 * q.z.atan2(q.w)).to_degrees()
}

fn at(m: &Mat4) -> Vec3 {
    m.w_axis.truncate()
}
fn size(m: &Mat4) -> f32 {
    m.x_axis.truncate().length()
}

fn fixture(path: &str) -> Vec<u8> {
    scenario::read(&format!("runtime/test/fixtures/{path}"))
}

fn bind(bytes: Vec<u8>, bindings: &[Binding], anchors: &[AnchorSpec], shape: &[(&str, f32)]) -> (ModelData, Vec<Warning>) {
    let shape: Shape = shape.iter().map(|&(name, w)| (name.into(), w)).collect();
    let mut warnings = Vec::new();
    let data = ModelAsset::parse(bytes).and_then(|a| a.bind(bindings, anchors, &shape, &mut warnings)).unwrap();
    (data, warnings)
}
