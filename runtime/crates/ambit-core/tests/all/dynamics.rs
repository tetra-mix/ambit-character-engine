use super::corners;
use std::f32::consts::PI;

use ambit_core::attachment::{AssetDefaults, AttachSpec, Attachments, Dynamics};
use ambit_core::frame::Frame;
use ambit_core::glam::{BVec3, Mat4, Quat, Vec3};
use ambit_core::model::Anchor;
use ambit_core::motion::Pose;

use super::at;

const FRAME: Frame = Frame { lo: Vec3::NEG_ONE, hi: Vec3::ONE, center: Vec3::ZERO, min_y: -1.0, height: 2.0, radius: 1.0 };
const TICK: f32 = 1.0 / 60.0;

/** A hat on a character that is moved by hand. */
struct Rig {
    m: Attachments,
    pose: Pose,
}

impl Rig {
    /** Has settled already. */
    fn new(dynamics: Option<Dynamics>, dt: f32) -> Self {
        let mut m = Attachments::default();
        m.set_anchors(vec![Anchor { name: "head".into(), matrix: Mat4::from_translation(Vec3::Y * 1.2) }]);
        let defaults = AssetDefaults { anchor: "head".into(), ..AssetDefaults::default() };
        let asset = m.add_asset(defaults, corners(Vec3::splat(-0.1), Vec3::splat(0.1)), true, Vec::new()).unwrap();
        m.attach(1, AttachSpec { asset, anchor: "head".into(), dynamics, ..AttachSpec::default() }).unwrap();
        let mut rig = Self { m, pose: Pose::default() };
        rig.run(0.1, dt);
        rig
    }

    fn step(&mut self, dt: f32) {
        self.m.update(dt);
        self.m.simulate(&self.pose, &FRAME, dt);
    }
    fn run(&mut self, seconds: f32, dt: f32) {
        for _ in 0..(seconds / dt).round() as usize {
            self.step(dt);
        }
    }
    fn move_to(&mut self, x: f32) {
        self.pose.body.translate.x = x;
    }
    fn matrix(&self) -> Mat4 {
        self.m.items(&self.pose, &FRAME)[0].matrix
    }
    fn lag(&self) -> Vec3 {
        at(&self.matrix()) - Vec3::new(self.pose.body.translate.x, 0.6, 0.0)
    }
}

#[test]
fn nothing_sways_unless_asked_for() {
    let mut r = Rig::new(None, TICK);
    r.move_to(0.2);
    r.step(TICK);
    near!(r.lag().length(), 0.0, 1e-6);
}

#[test]
fn a_sudden_move_leaves_the_attachment_behind_and_then_it_settles() {
    let mut r = Rig::new(Some(Dynamics::default()), TICK);
    r.move_to(0.2);
    r.step(TICK);
    let lag = -r.lag().x;
    assert!(lag > 0.01 && lag <= 0.03 + 1e-5, "{lag}");
    r.run(2.0, TICK);
    near!(r.lag().length(), 0.0, 1e-4);
}

#[test]
fn the_same_motion_sways_the_same_at_30_60_and_144_frames_per_second() {
    let [a, b, c] = [30.0, 60.0, 144.0].map(|fps: f32| {
        let mut r = Rig::new(Some(Dynamics::default()), 1.0 / fps);
        for i in 1..=fps as usize {
            r.move_to(0.05 * (2.0 * PI * 1.5 * i as f32 / fps).sin());
            r.step(1.0 / fps);
        }
        r.lag().x
    });
    assert!(b.abs() > 0.005);
    near!(a, b, 0.002);
    near!(c, b, 0.002);
}

#[test]
fn only_the_chosen_axes_sway() {
    let translation_axes = BVec3::new(false, true, true);
    let mut r = Rig::new(Some(Dynamics { translation_axes, ..Dynamics::default() }), TICK);
    r.move_to(0.2);
    r.step(TICK);
    near!(r.lag().x, 0.0, 1e-5);
}

#[test]
fn reduced_motion_and_a_long_pause_put_the_attachment_back_on_its_anchor() {
    let mut r = Rig::new(Some(Dynamics::default()), TICK);
    r.move_to(0.2);
    r.step(0.3);
    near!(r.lag().length(), 0.0, 1e-6);
    r.m.set_clock(false, true);
    r.move_to(0.4);
    r.step(TICK);
    near!(r.lag().length(), 0.0, 1e-6);
}

#[test]
fn the_extent_leaves_room_for_the_sway() {
    let top = |dynamics| Rig::new(dynamics, TICK).m.extent(&FRAME, std::iter::empty()).top;
    assert!(top(None) > 0.6);
    near!(top(Some(Dynamics::default())) - top(None), 0.03, 1e-5);
}

#[test]
fn a_sudden_turn_lags_by_at_most_the_largest_angle_and_turns_about_the_anchor() {
    let mut r = Rig::new(Some(Dynamics::default()), TICK);
    r.pose.body.rotate = Quat::from_rotation_z(30f32.to_radians());
    r.step(TICK);
    let m = r.matrix();
    let angle = m.x_axis.y.atan2(m.x_axis.x).to_degrees();
    assert!((30.0 - 8.0 - 1e-3..29.5).contains(&angle), "{angle}");
    near!((at(&m) - r.pose.body.rotate * Vec3::Y * 0.6).length(), 0.0, 0.031);
}
