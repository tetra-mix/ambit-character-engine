use ambit_core::frame::{Extent, Frame, character_extent, framing, root_matrix};
use ambit_core::glam::{Vec3, Vec4};
use ambit_core::motion::{BREATHE_STRETCH, BodyOffset, FLOAT_HEIGHT, Motion, MotionConfig, Pose, sample};

use super::{pitch, roll, yaw};

fn at(motion: Motion, t: f32) -> Pose {
    sample(motion, t, 1.0, false, &MotionConfig::default())
}

fn frame(center: Vec3, min_y: f32, height: f32, radius: f32) -> Frame {
    Frame { center, min_y, height, radius, ..Frame::default() }
}

fn body(body: BodyOffset) -> Pose {
    Pose { body, ..Pose::default() }
}

#[test]
fn body_motions_reach_their_extremes_and_return_to_neutral() {
    near!(yaw(at(Motion::LookAround, 0.5).body.rotate), 22.0, 1e-3);
    near!(yaw(at(Motion::LookAround, 1.5).body.rotate), -22.0, 1e-3);
    near!(yaw(sample(Motion::LookAround, 0.5, 1.0, true, &MotionConfig::default()).body.rotate), -22.0, 1e-3);
    near!(yaw(at(Motion::LookAround, 2.4).body.rotate), 0.0, 1e-3);
    near!(roll(at(Motion::CuriousTilt, 0.6).body.rotate), 16.0, 1e-3);
    near!(roll(at(Motion::CuriousTilt, 1.4).body.rotate), 0.0, 1e-3);
    near!(pitch(at(Motion::SlowNod, 0.6).body.rotate), 12.0, 1e-3);
    near!(pitch(at(Motion::SlowNod, 1.3).body.rotate), 0.0, 1e-3);
    near!(yaw(at(Motion::TurnToProfile, 1.0).body.rotate), 90.0, 1e-3);
    near!(yaw(at(Motion::TurnToProfile, 2.0).body.rotate), 0.0, 1e-3);
    near!(at(Motion::SquishAndStretch, 0.25).body.scale_y, 0.85, 1e-5);
    near!(at(Motion::SquishAndStretch, 0.5).body.scale_y, 1.1, 1e-5);
    near!(at(Motion::SquishAndStretch, 0.75).body.scale_y, 1.0, 1e-5);
    near!(at(Motion::LittleShiver, 0.0).body.translate.x, 0.0, 1e-6);
    near!(at(Motion::LittleShiver, 0.45).body.translate.x, 0.0, 1e-6);
    near!(roll(at(Motion::LittleShiver, 0.45).body.rotate), 0.0, 1e-4);
}

#[test]
fn a_hop_peaks_at_the_jump_height_and_lands_without_leftover_deformation() {
    let config = MotionConfig { jump_height: 0.2, ..MotionConfig::default() };
    let hop = |t| sample(Motion::LittleHop, t, 1.0, false, &config).body;
    near!(hop(0.45).translate.y, 0.2, 1e-5);
    near!(hop(0.18).scale_y, 0.9, 1e-5);
    near!(hop(0.86).translate.y, 0.0, 1e-6);
    near!(hop(0.86).scale_y, 1.0, 1e-6);
}

#[test]
fn eye_motions_close_the_intended_eyes() {
    near!(at(Motion::Wink, 0.275).face[0], 1.0, 1e-5);
    near!(at(Motion::Wink, 0.275).face[1], 0.0, 1e-6);
    near!(sample(Motion::Wink, 0.275, 0.5, false, &MotionConfig::default()).face[0], 0.5, 1e-5);
    near!(at(Motion::DoubleBlink, 0.145).face[1], 1.0, 1e-5);
    near!(at(Motion::DoubleBlink, 0.29).face[0], 0.0, 1e-5);
    near!(at(Motion::DoubleBlink, 0.435).face[0], 1.0, 1e-5);
    near!(at(Motion::EyesClosed, 0.5).face[0], 1.0, 1e-6);
    near!(at(Motion::EyesClosed, 1.1).face[1], 0.0, 1e-6);
}

#[test]
fn names_and_numbers_lead_back_to_the_motion() {
    for (i, &m) in Motion::ALL.iter().enumerate() {
        assert_eq!((Motion::from_index(i), Motion::from_name(m.name())), (Some(m), Some(m)));
    }
    assert_eq!((Motion::from_index(Motion::ALL.len()), Motion::from_name("Nothing")), (None, None));
}

#[test]
fn the_root_matrix_squashes_from_the_bottom_and_lifts_by_the_jump_height() {
    let f = frame(Vec3::Y, 0.0, 2.0, 1.2);
    let top = |pose: Pose| (root_matrix(&pose, &f) * Vec4::new(0.0, 2.0, 0.0, 1.0)).y;
    near!(top(Pose::default()), 0.5, 1e-6);
    let squash = root_matrix(&body(BodyOffset { scale_y: 0.81, ..BodyOffset::default() }), &f);
    near!((squash * Vec4::W).y, -0.5, 1e-6);
    near!((squash * Vec4::new(1.0, 0.0, 0.0, 1.0)).x, 0.5 / 0.9, 1e-5);
    near!(top(body(BodyOffset { translate: Vec3::Y * 0.15, ..BodyOffset::default() })), 0.65, 1e-6);
    let o = framing(&character_extent(&f), 0.15, 1.0);
    near!(o.top - o.bottom, o.right - o.left, 1e-5);
    assert!(o.top >= 1.1 * 0.6 + 0.15 - 1e-5);
    assert!(o.left <= -0.66 + 1e-5);
}

#[test]
fn framing_leaves_room_for_the_tallest_stretch_even_without_a_jump() {
    let f = frame(Vec3::ZERO, -0.5, 1.0, 0.5);
    let tallest = body(BodyOffset { scale_y: 1.1 * (1.0 + BREATHE_STRETCH), ..BodyOffset::default() });
    let top = root_matrix(&tallest, &f) * Vec4::new(0.0, 0.5, 0.0, 1.0);
    assert!(top.y <= framing(&character_extent(&f), 0.0, 1.0).top);
}

#[test]
fn every_motion_ends_neutral() {
    for jump_height in [0.0, 0.3] {
        let config = MotionConfig { jump_height, tilt_degrees: 30.0 };
        for &m in Motion::ALL {
            for (intensity, mirror) in [(1.0, false), (1.0, true), (0.5, false), (0.5, true)] {
                let end = sample(m, m.def().duration, intensity, mirror, &config);
                // The last bit of the angle is all that a quaternion can tell near 0 and 360 degrees.
                assert!(end.body.rotate.w.abs() > 1.0 - 1e-7, "{m:?} ends turned");
                near!(end.body.translate.length(), 0.0, 1e-5);
                near!(end.body.scale_y, 1.0, 1e-5);
                near!(end.body.grow, 1.0, 1e-5);
                assert!(end.face.iter().all(|&w| w < 1e-5), "{m:?} ends with a face");
            }
        }
    }
}

#[test]
fn every_motion_stays_inside_the_frame() {
    let f = frame(Vec3::ZERO, -0.5, 1.0, 0.5);
    let extent: Extent = character_extent(&f);
    let h = 0.35;
    let points = [
        Vec3::Y * 0.5,
        Vec3::X * 0.5,
        Vec3::X * -0.5,
        Vec3::Y * -0.5,
        Vec3::Z * 0.5,
        Vec3::Z * -0.5,
        Vec3::new(h, h, 0.0),
        Vec3::new(-h, h, 0.0),
        Vec3::new(0.0, h, h),
        Vec3::new(0.0, -h, -h),
    ];
    for jump_height in [0.0, 0.3] {
        let config = MotionConfig { jump_height, tilt_degrees: 30.0 };
        for aspect in [1.0, 0.5] {
            let o = framing(&extent, jump_height, aspect);
            for &m in Motion::ALL {
                for step in 0..=(m.def().duration * 100.0) as usize {
                    for mirror in [false, true] {
                        let mut pose = sample(m, step as f32 * 0.01, 1.0, mirror, &config);
                        pose.body.translate.y += FLOAT_HEIGHT;
                        pose.body.scale_y *= 1.0 + BREATHE_STRETCH;
                        let root = root_matrix(&pose, &f);
                        for p in points {
                            let w = root.transform_point3(p);
                            let inside = w.y <= o.top && w.y >= o.bottom && w.x <= o.right && w.x >= o.left;
                            assert!(inside, "{m:?} leaves the frame at step {step}");
                        }
                    }
                }
            }
        }
    }
}
