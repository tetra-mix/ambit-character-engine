use super::corners;
use ambit_core::appearance::{MaterialOverride, Placement};
use ambit_core::attachment::{AssetDefaults, AttachSpec, Attachments, CharacterFit, Compatibility, Fit, attachment_matrix};
use ambit_core::behavior::SlotAsset;
use ambit_core::frame::Frame;
use ambit_core::glam::{Mat4, Vec3};
use ambit_core::model::Anchor;
use ambit_core::motion::Pose;

use super::{at, size};

fn frame(height: f32) -> Frame {
    Frame { center: Vec3::ZERO, min_y: -height / 2.0, height, radius: height / 2.0, ..Frame::default() }
}

fn face(matrix: Mat4) -> Vec<Anchor> {
    vec![Anchor { name: "face".into(), matrix }]
}

fn character(height: f32, eyes: Option<f32>, over: Option<Placement>) -> CharacterFit {
    CharacterFit {
        height,
        measurements: eyes.map(|e| ("eyeDistance".into(), e)).into_iter().collect(),
        overrides: over.map(|p| ("glasses".into(), p)).into_iter().collect(),
    }
}

/** A character with glasses on, made for eyes that are 0.32 apart. `unit` is the size of the glasses' own units. */
struct Worn {
    m: Attachments,
    frame: Frame,
    asset: i32,
}

impl Worn {
    fn new(height: f32, eyes: Option<f32>, unit: f32, node_scale: f32) -> Self {
        let mut m = Attachments::default();
        m.set_character(character(height, eyes, None));
        let place = Mat4::from_translation(Vec3::new(0.0, 0.1 * height, 0.4 * height));
        m.set_anchors(face(place * Mat4::from_scale(Vec3::splat(node_scale))));
        let fit = Fit {
            measurement: "eyeDistance".into(),
            reference: 0.32 * unit,
            reference_height: unit,
            min_scale: 0.5,
            max_scale: 2.0,
        };
        let defaults = AssetDefaults { anchor: "face".into(), key: "glasses".into(), fit: Some(fit), ..AssetDefaults::default() };
        let asset = m.add_asset(defaults, corners(Vec3::splat(-0.2), Vec3::splat(0.2)), true, Vec::new()).unwrap();
        let spec = AttachSpec { asset, anchor: "face".into(), slot: "eyewear".into(), ..AttachSpec::default() };
        m.attach(1, spec).unwrap();
        Self { m, frame: frame(height), asset }
    }

    fn drawn(&self) -> Mat4 {
        self.m.items(&Pose::default(), &self.frame)[0].matrix
    }
    fn width(&self) -> f32 {
        size(&self.drawn())
    }
}

#[test]
fn the_same_glasses_come_out_at_each_characters_eye_distance_whatever_their_units() {
    for unit in [1.0, 1000.0] {
        let round = Worn::new(1.0, Some(0.32), unit, 1.0);
        let wide = Worn::new(240.0, Some(0.5), unit, 1.0);
        near!(round.width() * 0.32 * unit, 0.32, 1e-5);
        near!(wide.width() * 0.32 * unit, 0.5, 1e-5);
        near!(wide.m.compatibility(wide.asset).1, 240.0 * 0.5 / 0.32 / unit, 1e-2);
    }
}

#[test]
fn the_fitted_scale_is_limited_relative_to_the_reference_character() {
    near!(Worn::new(1.0, Some(0.05), 1.0, 1.0).width(), 0.5, 1e-5);
    near!(Worn::new(10.0, Some(3.0), 1.0, 1.0).width(), 2.0, 1e-5);
}

#[test]
fn a_missing_measurement_keeps_the_reference_proportion_and_asks_for_adjustment() {
    let w = Worn::new(240.0, None, 1.0, 1.0);
    let (status, scale) = w.m.compatibility(w.asset);
    assert_eq!(status, Compatibility::RequiresAdjustment);
    near!(scale, 240.0, 1e-3);
    near!(w.width(), 1.0, 1e-5);
}

#[test]
fn a_missing_anchor_is_incompatible() {
    let mut w = Worn::new(1.0, Some(0.32), 1.0, 1.0);
    w.m.set_anchors(vec![Anchor { name: "head".into(), matrix: Mat4::IDENTITY }]);
    assert_eq!(w.m.compatibility(w.asset).0, Compatibility::Incompatible);
}

#[test]
fn a_scaled_anchor_node_does_not_change_the_fitted_size() {
    near!(Worn::new(1.0, Some(0.4), 1.0, 100.0).width(), Worn::new(1.0, Some(0.4), 1.0, 1.0).width(), 1e-5);
}

#[test]
fn an_override_moves_the_accessory_in_units_of_the_character_height() {
    for height in [1.0, 240.0] {
        let base = Worn::new(height, Some(0.32), 1.0, 1.0);
        let mut moved = Worn::new(height, Some(0.32), 1.0, 1.0);
        let over = Placement { position: Vec3::Y * 0.02, scale: Vec3::splat(1.1), ..Placement::default() };
        moved.m.set_character(character(height, Some(0.32), Some(over)));
        near!(at(&moved.drawn()).y - at(&base.drawn()).y, 0.02, 1e-5);
        near!(moved.width() / base.width(), 1.1, 1e-5);
    }
}

#[test]
fn an_accessory_without_fit_or_override_goes_right_on_the_anchor() {
    let mut m = Attachments::default();
    m.set_character(character(240.0, Some(0.5), None));
    let anchor = Mat4::from_translation(Vec3::new(0.0, 20.0, 90.0));
    m.set_anchors(face(anchor));
    let transform = Placement { position: Vec3::Z * 10.0, ..Placement::default() };
    let defaults = AssetDefaults { anchor: "face".into(), transform, ..AssetDefaults::default() };
    let asset = m.add_asset(defaults, corners(Vec3::NEG_ONE, Vec3::ONE), true, Vec::new()).unwrap();
    m.attach(1, AttachSpec { asset, anchor: "face".into(), transform, ..AttachSpec::default() }).unwrap();
    let (pose, f) = (Pose::default(), frame(240.0));
    let wanted = attachment_matrix(&pose, &f, &anchor, &transform.matrix(), Default::default());
    assert!(m.items(&pose, &f)[0].matrix.abs_diff_eq(wanted, 1e-6));
}

#[test]
fn an_accessory_of_a_behavior_goes_to_the_same_place() {
    let base = Worn::new(240.0, Some(0.5), 1.0, 1.0);
    let mut w = Worn::new(240.0, Some(0.5), 1.0, 1.0);
    w.m.detach(1);
    w.m.update(1.0);
    let slot = SlotAsset { slot: "eyewear".into(), asset: w.asset, anchor: "face".into(), ..SlotAsset::default() };
    w.m.set_behavior(vec![slot.clone()]);
    w.m.update(1.0);
    assert!(w.drawn().abs_diff_eq(base.drawn(), 1e-6));

    let transform = Placement { position: Vec3::Z * 0.1, ..Placement::default() };
    w.m.set_behavior(vec![SlotAsset { transform, ..slot }]);
    near!(at(&w.drawn()).z - at(&base.drawn()).z, 0.1 * 375.0 / 240.0, 1e-5);
}

#[test]
fn everything_worn_keeps_its_own_colors() {
    let mut w = Worn::new(1.0, Some(0.32), 1.0, 1.0);
    let paint = |material, color, opacity| vec![MaterialOverride { material, color, opacity }];
    let (clear, red, blue) = (paint(1, None, Some(0.4)), paint(0, Some(Vec3::X), None), paint(0, Some(Vec3::Z), Some(1.0)));
    let second = AttachSpec { asset: w.asset, anchor: "face".into(), materials: red.clone(), ..AttachSpec::default() };
    w.m.attach(2, second).unwrap();
    w.m.set_materials(1, clear.clone());
    let colors = |w: &Worn| w.m.items(&Pose::default(), &w.frame).into_iter().map(|i| i.materials).collect::<Vec<_>>();
    assert_eq!(colors(&w), [clear, red]);
    let slot = SlotAsset { slot: "eyewear".into(), asset: w.asset, materials: blue.clone(), ..SlotAsset::default() };
    w.m.set_behavior(vec![slot]);
    w.m.update(1.0);
    assert!(colors(&w).contains(&blue));
}
