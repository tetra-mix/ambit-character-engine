use super::corners;
use ambit_core::appearance::{FollowMode, Placement, Transition};
use ambit_core::attachment::{AssetDefaults, AttachError, AttachSpec, Attachments, MAX_ASSETS, attachment_matrix};
use ambit_core::behavior::SlotAsset;
use ambit_core::frame::Frame;
use ambit_core::glam::{Mat4, Quat, Vec3};
use ambit_core::model::Anchor;
use ambit_core::motion::{BodyOffset, Pose};

use super::size;

const FRAME: Frame =
    Frame { lo: Vec3::splat(-0.5), hi: Vec3::splat(0.5), center: Vec3::ZERO, min_y: -0.5, height: 1.0, radius: 0.5 };

fn anchor(name: &str, position: Vec3) -> Anchor {
    Anchor { name: name.into(), matrix: Mat4::from_translation(position) }
}
fn head_and_face() -> Vec<Anchor> {
    vec![anchor("head", Vec3::Y * 0.5), anchor("face", Vec3::new(0.0, 0.1, 0.4))]
}
fn attachments() -> Attachments {
    let mut m = Attachments::default();
    m.set_anchors(head_and_face());
    m
}

fn on(anchor: &str) -> AssetDefaults {
    AssetDefaults { anchor: anchor.into(), ..AssetDefaults::default() }
}
fn add(m: &mut Attachments, anchor: &str, held: bool) -> i32 {
    m.add_asset(on(anchor), corners(Vec3::splat(-0.1), Vec3::splat(0.1)), held, Vec::new()).unwrap()
}
fn spec(asset: i32, slot: &str, anchor: &str) -> AttachSpec {
    AttachSpec { asset, slot: slot.into(), anchor: anchor.into(), ..AttachSpec::default() }
}
fn slot(slot: &str, asset: i32) -> SlotAsset {
    SlotAsset { slot: slot.into(), asset, ..SlotAsset::default() }
}
fn none() -> std::iter::Empty<&'static SlotAsset> {
    std::iter::empty()
}

fn drawn(m: &Attachments) -> Vec<i32> {
    m.items(&Pose::default(), &FRAME).iter().map(|i| i.asset).collect()
}
/** The scale of the only thing that is drawn. */
fn scale(m: &Attachments) -> f32 {
    let items = m.items(&Pose::default(), &FRAME);
    assert_eq!(items.len(), 1);
    size(&items[0].matrix)
}

#[test]
fn rigid_follows_the_squashed_anchor_without_changing_its_own_size() {
    let place = |body, anchor: Vec3, follow| {
        let pose = Pose { body, ..Pose::default() };
        attachment_matrix(&pose, &FRAME, &Mat4::from_translation(anchor), &Mat4::IDENTITY, follow)
    };
    let squash = BodyOffset { scale_y: 0.8, ..BodyOffset::default() };
    let rigid = place(squash, Vec3::Y * 0.5, FollowMode::Rigid);
    let deform = place(squash, Vec3::Y * 0.5, FollowMode::Deform);
    near!(rigid.x_axis.length(), 1.0, 1e-5);
    near!(rigid.y_axis.length(), 1.0, 1e-5);
    near!(deform.y_axis.length(), 0.8, 1e-5);
    near!(deform.x_axis.length(), 1.0 / 0.8f32.sqrt(), 1e-5);
    near!(rigid.w_axis.y, deform.w_axis.y, 1e-6);
    near!(rigid.w_axis.y, -0.5 + 0.8, 1e-5);

    let closer = BodyOffset { grow: 1.08, ..BodyOffset::default() };
    near!(size(&place(closer, Vec3::Y * 0.5, FollowMode::Rigid)), 1.08, 1e-5);

    let turned = BodyOffset { rotate: Quat::from_rotation_y(90f32.to_radians()), ..BodyOffset::default() };
    near!(place(turned, Vec3::Z * 0.4, FollowMode::Rigid).w_axis.x, 0.4, 1e-5);
}

#[test]
fn a_behavior_slot_hides_what_is_attached_and_keeps_changes_made_meanwhile() {
    let mut m = attachments();
    let [sunglasses, round, black] = [0; 3].map(|_| add(&mut m, "face", true));
    m.attach(1, spec(sunglasses, "eyewear", "face")).unwrap();
    assert!(m.shown(1));
    m.set_behavior(vec![slot("eyewear", round)]);
    assert!(!m.shown(1));
    m.update(1.0);
    assert_eq!(drawn(&m), [round]);
    m.attach(2, spec(black, "eyewear", "face")).unwrap();
    assert!(!m.shown(2));
    m.set_behavior(Vec::new());
    m.update(1.0);
    assert!(m.shown(2));
    assert_eq!(drawn(&m), [black]);
    // A slot without an asset only hides.
    m.set_behavior(vec![slot("eyewear", 0)]);
    m.update(1.0);
    assert!(drawn(&m).is_empty());
}

#[test]
fn attachments_without_a_slot_or_in_different_slots_stack_and_a_slot_holds_one() {
    let mut m = attachments();
    let hat = add(&mut m, "head", true);
    let [glasses, badge] = [0; 2].map(|_| add(&mut m, "face", true));
    m.attach(1, spec(hat, "headwear", "head")).unwrap();
    m.attach(2, spec(glasses, "eyewear", "face")).unwrap();
    m.attach(3, spec(badge, "", "face")).unwrap();
    m.attach(4, spec(badge, "", "face")).unwrap();
    assert_eq!(drawn(&m).len(), 4);
    m.attach(5, spec(glasses, "headwear", "head")).unwrap();
    m.update(1.0);
    assert_eq!(drawn(&m).len(), 4);
    assert!(!m.detach(1));
    assert!([hat, glasses, badge].iter().all(|&a| m.alive(a)));
}

#[test]
fn an_unknown_anchor_is_rejected_and_another_model_hides_and_then_restores() {
    let mut m = attachments();
    let a = add(&mut m, "face", true);
    assert_eq!(m.attach(1, spec(a, "eyewear", "tail")), Err(AttachError::UnknownAnchor));
    m.attach(1, spec(a, "eyewear", "face")).unwrap();
    assert_eq!(m.set_anchors(vec![anchor("head", Vec3::ZERO)]), ["face"]);
    assert!(!m.shown(1));
    assert!(drawn(&m).is_empty());
    assert!(m.set_anchors(head_and_face()).is_empty());
    assert!(m.shown(1));
    assert_eq!(drawn(&m), [a]);
}

#[test]
fn pop_overshoots_scale_grows_and_a_halted_clock_makes_it_instant() {
    let mut m = attachments();
    let a = add(&mut m, "face", true);
    m.attach(1, AttachSpec { transition: Transition::Pop, ..spec(a, "eyewear", "face") }).unwrap();
    m.update(0.2);
    near!(scale(&m), 1.15, 1e-4);
    m.update(0.2);
    near!(scale(&m), 1.0, 1e-4);
    m.detach(1);
    m.update(0.1);
    near!(scale(&m), 0.5, 1e-4);
    m.update(0.2);
    assert!(drawn(&m).is_empty());

    m.set_clock(true, false);
    m.attach(2, AttachSpec { transition: Transition::Scale, ..spec(a, "eyewear", "face") }).unwrap();
    near!(scale(&m), 1.0, 1e-4);
}

#[test]
fn assets_stay_alive_while_anything_refers_to_them() {
    let mut m = attachments();
    let a = add(&mut m, "face", false);
    m.attach(1, AttachSpec { transition: Transition::Scale, ..spec(a, "eyewear", "face") }).unwrap();
    assert!(m.collect(none()).is_empty());
    m.detach(1);
    assert!(m.collect(none()).is_empty());
    m.update(0.25);
    assert_eq!(m.collect(none()), [a]);
    assert!(!m.alive(a));

    let b = add(&mut m, "face", false);
    assert!(m.collect([slot("eyewear", b)].iter()).is_empty());
    assert_eq!(m.collect(none()), [b]);
}

#[test]
fn leaving_can_be_ended_for_one_asset_also_while_the_clock_is_halted() {
    let mut m = attachments();
    let (a, b, c) = (add(&mut m, "face", true), add(&mut m, "head", true), add(&mut m, "face", true));
    m.attach(1, AttachSpec { transition: Transition::Pop, ..spec(a, "eyewear", "face") }).unwrap();
    m.attach(2, AttachSpec { transition: Transition::Pop, ..spec(b, "headwear", "head") }).unwrap();
    m.update(1.0);
    m.detach(1);
    m.detach(2);
    for handle in [a, b, c] {
        m.set_held(handle, false);
    }
    m.set_clock(true, false);
    assert_eq!(m.collect(none()), [c]);
    m.drop_leaving(a);
    assert_eq!(m.collect(none()), [a]);
    assert!(m.alive(b));

    let d = add(&mut m, "face", false);
    m.attach(3, spec(d, "eyewear", "face")).unwrap();
    m.drop_leaving(d);
    assert!(m.collect(none()).is_empty());
    assert!(m.shown(3));
}

#[test]
fn attachments_and_assets_have_limits() {
    let mut m = attachments();
    let a = add(&mut m, "face", true);
    for i in 1..=16 {
        m.attach(i, spec(a, "", "face")).unwrap();
    }
    assert_eq!(m.attach(100, spec(a, "", "face")), Err(AttachError::LimitExceeded));
    assert_eq!(m.attach(100, spec(99, "", "face")), Err(AttachError::UnknownAsset));
    for _ in 1..MAX_ASSETS {
        add(&mut m, "face", true);
    }
    assert_eq!(m.add_asset(on("face"), corners(Vec3::ZERO, Vec3::ZERO), true, Vec::new()), None);
}

#[test]
fn the_extent_grows_to_hold_a_hat_also_one_of_a_behavior() {
    let mut m = attachments();
    let bounds = corners(Vec3::new(-0.2, 0.0, -0.2), Vec3::new(0.2, 0.4, 0.2));
    let hat = m.add_asset(on("head"), bounds, true, Vec::new()).unwrap();
    near!(m.extent(&FRAME, none()).top, 0.5, 1e-6);
    near!(m.extent(&FRAME, [slot("headwear", hat)].iter()).top, 0.9, 1e-5);
    m.attach(1, spec(hat, "headwear", "head")).unwrap();
    let e = m.extent(&FRAME, none());
    near!(e.top, 0.9, 1e-5);
    assert!(e.radius > 0.9);
}

#[test]
fn a_change_of_the_place_keeps_what_is_not_named() {
    let mut m = attachments();
    let a = add(&mut m, "face", true);
    let transform = Placement { position: Vec3::X, scale: Vec3::splat(2.0), ..Placement::default() };
    m.attach(1, AttachSpec { transform, ..spec(a, "", "face") }).unwrap();
    assert!(m.set_transform(1, Some(Vec3::Y), None, None));
    near!(scale(&m), 2.0, 1e-5);
    near!(m.items(&Pose::default(), &FRAME)[0].matrix.w_axis.y, 1.1, 1e-5);
    assert!(!m.set_transform(2, None, None, None));
}

#[test]
fn what_comes_back_while_it_leaves_grows_from_the_size_it_has() {
    for transition in [Transition::Scale, Transition::Pop] {
        let mut m = attachments();
        let asset = add(&mut m, "head", true);
        m.attach(1, AttachSpec { transition, ..spec(asset, "a", "head") }).unwrap();
        m.update(1.0);
        m.set_visible(1, false);
        m.update(0.05);
        let left = scale(&m);
        assert!(left > 0.1 && left < 1.0);
        m.set_visible(1, true);
        near!(scale(&m), left, 1e-5);
        m.update(1.0);
        near!(scale(&m), 1.0, 1e-5);
    }
}
