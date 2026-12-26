use std::collections::HashSet;

use ambit_core::appearance::{MaterialOverride, Transition};
use ambit_core::attachment::{AssetDefaults, AttachError, AttachSpec, MAX_ASSETS};
use ambit_core::behavior::{Definition, SlotAsset};
use ambit_core::frame::framing;
use ambit_core::glam::Vec3;
use ambit_core::model::{MAX_EXPRESSIONS, ModelAsset, ModelData, WarningCode};
use ambit_core::motion::{Activity, FACE_COUNT, Motion};
use ambit_core::player::{Event, PlayResult};
use ambit_core::session::{MAX_ASSET_BYTES, ModelDescription, Session, load_accessory};
use ambit_core::view::{Camera, MeshRef, PixelRect, PrimitiveLook, character_view};

use super::scenario::{ball_description, boy_description, read};
use super::{bind, fixture};

fn load(bytes: Vec<u8>, d: &ModelDescription) -> ModelData {
    bind(bytes, &d.bindings, &d.anchors, &[]).0
}
fn boy() -> Session {
    let (mut s, d) = (Session::new(1), boy_description());
    assert!(s.set_model(&load(read("3Dmodels/boy/model.glb"), &d), d).is_empty());
    s
}
fn ball(d: ModelDescription) -> Session {
    let mut s = Session::new(3);
    s.set_model(&load(fixture("face-sphere.glb"), &d), d);
    s
}
fn hat(s: &mut Session) -> Option<i32> {
    let (_, data) = load_accessory(read("3Dmodels/accessories/hat/model.glb")).unwrap();
    s.add_asset(AssetDefaults { anchor: "head".into(), key: "hat".into(), ..AssetDefaults::default() }, &data, true)
}
fn wear(asset: i32, anchor: &str, slot: &str) -> AttachSpec {
    AttachSpec { asset, anchor: anchor.into(), slot: slot.into(), ..AttachSpec::default() }
}

#[test]
fn the_outline_of_a_ball_reaches_as_far_as_the_ball_and_not_to_the_corners_of_its_box() {
    let data = load_accessory(fixture("sphere.glb")).unwrap().1;
    let (middle, radius) = (data.frame.center, data.frame.radius);
    let points = ambit_core::attachment::outline(&data);
    let far = |f: fn(f32, f32) -> f32, from: f32| points.iter().map(|p| p.distance(middle)).fold(from, f);
    near!(far(f32::max, 0.0), radius, 0.02 * radius);
    near!(far(f32::min, f32::MAX), radius, 0.05 * radius);
}

#[test]
fn every_activity_and_every_motion_runs_on_both_models() {
    // The boy has no brows.
    for (mut s, brows) in [(boy(), false), (ball(ball_description()), true)] {
        let mut started = HashSet::new();
        for (i, &m) in Motion::ALL.iter().enumerate() {
            s.set_activity(Activity::ALL[i % Activity::ALL.len()]);
            let result = s.play(m, 1.0, 1.0);
            assert_eq!(result == PlayResult::Unsupported, m == Motion::RaiseABrow && !brows);
            for _ in 0..40 {
                s.tick(0.1);
            }
            started.extend(s.take_events().into_iter().map(|e| match e {
                Event::Start(m) | Event::Finished(m) | Event::Cancelled(m) => m as usize,
            }));
            let state = s.state();
            assert!(state.root.is_finite() && state.face.iter().all(|w| (-1e-4..=1.0001).contains(w)));
        }
        // Breathe and Float are always on and report no events.
        assert_eq!(started.len(), Motion::ALL.len() - 2 - usize::from(!brows));
    }
}

#[test]
fn another_model_keeps_what_is_worn_warns_about_a_missing_anchor_and_brings_its_own_framing() {
    let mut s = boy();
    let hat = hat(&mut s).unwrap();
    s.attach(1, wear(hat, "head", "headwear")).unwrap();
    s.attach(2, wear(hat, "neck", "scarf")).unwrap();
    let before = s.state();
    assert_eq!((before.items.len(), before.model_generation), (2, 1));
    near!(before.jump_height, 0.15, 1e-6);

    let d = ball_description();
    let warnings = s.set_model(&load(fixture("face-sphere.glb"), &d), d);
    assert_eq!((warnings.len(), warnings[0].code), (1, WarningCode::AnchorMissing));
    let after = s.state();
    assert_eq!((after.items.len(), after.model_generation), (1, 2));
    near!(after.jump_height, 0.25, 1e-6);
    assert_eq!(s.anchor_names(), ["head", "face"]);
    assert_eq!(s.description().fit.measurement("headWidth"), None);
    let o = framing(&after.extent, after.jump_height, 1.5);
    near!((o.right - o.left) / (o.top - o.bottom), 1.5, 1e-4);
}

#[test]
fn the_framing_eases_towards_an_accessory_and_jumps_there_while_halted() {
    let mut s = boy();
    let hat = hat(&mut s).unwrap();
    let bare = s.state().extent.top;
    s.attach(1, wear(hat, "head", "headwear")).unwrap();
    assert_eq!(s.state().extent.top, bare);
    s.tick(0.1);
    let part = s.state().extent.top;
    for _ in 0..5 {
        s.tick(0.1);
    }
    assert!(bare < part && part < s.state().extent.top);
    s.set_halted(true);
    s.detach(1);
    near!(s.state().extent.top, bare, 1e-6);
}

#[test]
fn an_asset_is_released_once_when_its_last_use_is_gone() {
    let mut s = boy();
    let hat = hat(&mut s).unwrap();
    assert!(!s.attachments().material_names(hat).unwrap().is_empty());
    s.attach(1, AttachSpec { transition: Transition::Pop, ..wear(hat, "head", "headwear") }).unwrap();
    let slot = SlotAsset { slot: "headwear".into(), asset: hat, anchor: "head".into(), ..SlotAsset::default() };
    let d = Definition { accessories: vec![slot], ..Definition::default() };
    assert!(s.set_behavior(Activity::Searching, d.clone()));
    s.hold_asset(hat, false);
    s.detach(1);
    for _ in 0..10 {
        s.tick(0.1);
    }
    assert!(s.take_released().is_empty() && s.attachments().alive(hat));
    s.reset_behavior(Activity::Searching);
    assert_eq!(s.take_released(), [hat]);
    assert!(s.take_released().is_empty());
    assert_eq!(s.attachments().material_names(hat), None);
    assert!(!s.set_behavior(Activity::Searching, d));
    assert_eq!(s.attach(2, wear(hat, "head", "headwear")), Err(AttachError::UnknownAsset));
}

#[test]
fn accessories_are_limited_in_number_and_size() {
    let mut s = boy();
    for _ in 0..MAX_ASSETS {
        assert!(hat(&mut s).is_some());
    }
    assert_eq!(hat(&mut s), None);
    assert!(load_accessory(vec![0; MAX_ASSET_BYTES + 1]).is_err());
}

#[test]
fn halting_holds_the_session_still_and_reduced_motion_keeps_it_upright() {
    let mut s = boy();
    s.set_activity(Activity::Working);
    s.set_halted(true);
    assert_eq!(s.play(Motion::LittleHop, 1.0, 1.0), PlayResult::Blocked);
    let before = s.state().root;
    for _ in 0..50 {
        s.tick(0.1);
    }
    assert_eq!(s.state().root, before);
    assert!(s.take_events().is_empty());

    s.set_halted(false);
    s.set_reduced_motion(true);
    for _ in 0..300 {
        s.tick(0.1);
        assert!(s.state().root.x_axis.y.abs() < 0.01 * before.x_axis.x);
    }
}

#[derive(Clone, Copy)]
struct Looks<'a>(&'a [PrimitiveLook]);
impl MeshRef for Looks<'_> {
    fn looks(&self) -> &[PrimitiveLook] {
        self.0
    }
}

#[test]
fn an_expression_of_the_characters_own_stands_next_to_the_standard_ones() {
    let mut d = ball_description();
    d.expressions = vec!["wonder".into(), "pout".into()];
    d.bindings[3].face = FACE_COUNT;
    let data = load(fixture("face-sphere.glb"), &d);
    assert_eq!((data.expressions, data.caps), (0b10111, [true, true, true, false]));

    let mut s = ball(d.clone());
    assert!(s.supports_expression(FACE_COUNT) && s.supports_expression(0));
    for unknown in [3, FACE_COUNT + 1, MAX_EXPRESSIONS] {
        assert!(!s.supports_expression(unknown) && !s.set_expression(unknown, Some(1.0)));
    }
    assert!(s.set_expression(FACE_COUNT, Some(0.7)) && s.set_expression(0, Some(0.5)));
    s.set_activity(Activity::Working);
    for _ in 0..120 {
        s.tick(1.0 / 60.0);
    }
    let state = s.state();
    assert_eq!((state.face[FACE_COUNT], state.face[0]), (0.7, 0.5));

    let looks: Vec<PrimitiveLook> = data.primitives.iter().map(PrimitiveLook::from).collect();
    let rect = PixelRect { x: 0, y: 0, w: 10, h: 10 };
    let view = character_view(&state, rect, (0, 1), &Camera::default(), Looks(&looks), |_| None, |_| None);
    let call = &view.opaque[0];
    for (&morph, weight) in call.morphs.iter().zip(call.weights).take(looks[0].morph_face.len()) {
        assert_eq!(weight, state.face[looks[0].morph_face[morph]]);
    }

    assert!(s.set_expression(FACE_COUNT, None));
    assert_eq!(s.state().face[FACE_COUNT], 0.0);
    s.set_expression(FACE_COUNT, Some(1.0));
    s.set_model(&data, d);
    assert_eq!(s.state().face[FACE_COUNT], 0.0);
}

#[test]
fn a_state_keeps_its_colors_when_the_session_goes_on() {
    let mut s = boy();
    let hat = hat(&mut s).unwrap();
    let red = vec![MaterialOverride { material: 0, color: Some(Vec3::X), opacity: None }];
    s.attach(1, AttachSpec { materials: red.clone(), ..wear(hat, "head", "") }).unwrap();
    let state = s.state();
    s.set_materials(1, Vec::new());
    s.detach(1);
    s.tick(1.0);
    assert_eq!((state.items.len(), &state.items[0].materials), (1, &red));
    assert!(s.state().items.is_empty());
}

#[test]
fn a_model_that_cannot_be_read_is_an_error_before_the_session_hears_of_it() {
    let bytes = read("3Dmodels/boy/model.glb");
    assert!(ModelAsset::parse(bytes[..bytes.len() / 2].to_vec()).is_err());
}
