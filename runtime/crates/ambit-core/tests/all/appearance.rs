use ambit_core::appearance::{Cover, NamedColor, Part, PartDescription, Transition};
use ambit_core::attachment::{AssetDefaults, AttachSpec, Fit};
use ambit_core::behavior::{Definition, SlotAsset};
use ambit_core::glam::{Mat4, Vec3, Vec4};
use ambit_core::model::{AnchorSpec, Binding, MAX_EXPRESSIONS, ModelData};
use ambit_core::motion::{Activity, FACE_COUNT, Motion};
use ambit_core::player::{Event, PlayResult};
use ambit_core::session::{ModelDescription, Session, load_accessory};
use ambit_core::view::{DrawItem, MeshRef, PixelRect, PrimitiveLook, View};

use super::scenario::{anchor, binding};
use super::{at, bind, fixture, size};

fn anchors() -> Vec<AnchorSpec> {
    vec![anchor("head", "Head", Vec3::Y), anchor("ear.left", "Head", Vec3::X), anchor("inside", "Head", Vec3::ZERO)]
}
fn eyes() -> Vec<Binding> {
    vec![binding(0, "Eye.L", "Blink"), binding(1, "Eye.R", "Blink")]
}
fn doll(shape: &[(&str, f32)]) -> ModelData {
    bind(fixture("packages/doll/model.glb"), &[], &anchors(), shape).0
}
fn ball() -> ModelData {
    load_accessory(fixture("sphere.glb")).unwrap().1
}

fn reach(m: &ModelData) -> f32 {
    m.primitives.iter().flat_map(|p| &p.position).fold(0.0, |x, p| x.max(p.x))
}
fn anchor_at(m: &ModelData, name: &str) -> Vec3 {
    at(&m.anchors.iter().find(|a| a.name == name).unwrap().matrix)
}

fn dressed(override_blink: u32) -> Session {
    let mut d = ModelDescription { anchors: anchors(), override_blink, ..ModelDescription::default() };
    d.fit.measurements = vec![("headWidth".into(), 1.0)];
    let mut s = Session::new(1);
    s.set_model(&doll(&[]), d);
    s
}
fn part(s: &Session, id: i32, name: &str, bindings: Vec<Binding>, under: Vec<Cover>) -> Part {
    let (data, _) = bind(fixture(&format!("parts/{name}/model.glb")), &bindings, &[], &[]);
    Part::new(id, &data, &PartDescription { bindings, under, ..Default::default() }, s.frame())
}
fn put_on(s: &mut Session, id: i32, name: &str, bindings: Vec<Binding>) {
    let p = part(s, id, name, bindings, Vec::new());
    s.set_parts(vec![p]);
}
fn color(material: &str, color: Vec3) -> NamedColor {
    NamedColor { material: material.into(), color: Some(color), opacity: None }
}

#[test]
fn a_shape_is_worked_into_the_vertices_in_both_directions_and_the_frame_stays() {
    let (rest, wide, narrow) = (doll(&[]), doll(&[("FaceWidth", 1.0)]), doll(&[("FaceWidth", -1.0)]));
    assert_eq!(rest.targets, ["FaceWidth"]);
    near!(reach(&rest), 1.0, 1e-5);
    near!(reach(&wide), 1.2, 1e-5);
    near!(reach(&narrow), 0.8, 1e-5);
    near!(wide.frame.hi.x, rest.frame.hi.x, 1e-5);
    near!(wide.frame.radius, rest.frame.radius, 1e-5);
    assert!(wide.primitives[0].morphs.is_empty());
}

#[test]
fn a_shape_a_model_does_not_have_changes_nothing() {
    let (rest, other) = (doll(&[]), doll(&[("EyeSize", 1.0)]));
    assert_eq!(rest.primitives[0].position, other.primitives[0].position);
    assert_eq!(rest.primitives[0].normal, other.primitives[0].normal);
}

#[test]
fn anchors_follow_the_surface_near_them() {
    let wide = doll(&[("FaceWidth", 1.0)]);
    near!(anchor_at(&wide, "ear.left").x, 1.2, 5e-3);
    near!(anchor_at(&wide, "head").distance(Vec3::Y), 0.0, 5e-3);
    assert!(anchor_at(&wide, "inside").length() < 0.21);
}

#[test]
fn a_target_of_an_expression_is_left_to_it_and_the_shape_still_applies_next_to_it() {
    let shape = [("Blink", 1.0), ("FaceWidth", 1.0)];
    let (m, _) = bind(fixture("parts/eyes-round/model.glb"), &eyes(), &[], &shape);
    assert_eq!(m.caps, [true, true, false, false]);
    assert_eq!((m.primitives[0].morphs.len(), &m.targets[..]), (1, &["FaceWidth".to_string()][..]));
    near!(reach(&m), 0.51 * 1.2, 1e-4);
}

#[test]
fn parts_bring_their_expressions_and_take_them_away_again() {
    let mut s = dressed(0);
    assert!(!s.supports_expression(0));
    put_on(&mut s, 7, "eyes-round", eyes());
    assert!(s.supports_expression(0) && s.supports_expression(1) && s.supports(Motion::Wink));
    assert!(s.set_expression(0, Some(1.0)));
    s.tick(0.5);
    let state = s.state();
    assert_eq!(state.parts.iter().map(|p| p.part).collect::<Vec<_>>(), [7]);
    near!(state.face[0], 1.0, 1e-5);

    let own = FACE_COUNT + 1;
    put_on(&mut s, 8, "eyes-round", vec![binding(own, "Eye.L", "Blink")]);
    assert!(!s.supports_expression(0) && !s.supports_expression(FACE_COUNT));
    assert!(s.set_expression(own, Some(1.0)));
    s.tick(0.5);
    near!(s.state().face[own], 1.0, 1e-5);

    s.set_parts(Vec::new());
    assert!(!s.supports_expression(own) && s.state().parts.is_empty());
}

#[test]
fn the_eyelids_give_way_to_an_expression_that_shapes_the_eyes_as_long_as_something_shows_it() {
    for overrides in [true, false] {
        let mut s = dressed(if overrides { 1 << FACE_COUNT } else { 0 });
        let mut smiling = eyes();
        smiling.push(binding(FACE_COUNT, "Eye.L", "FaceWidth"));
        put_on(&mut s, 1, "eyes-round", smiling);
        s.set_expression(0, Some(0.8));
        s.set_expression(FACE_COUNT, Some(0.5));
        s.tick(0.5);
        near!(s.state().face[0], if overrides { 0.4 } else { 0.8 }, 1e-5);
        near!(s.state().face[FACE_COUNT], 0.5, 1e-5);
        s.set_expression(FACE_COUNT, Some(1.0));
        near!(s.state().face[0], if overrides { 0.0 } else { 0.8 }, 1e-5);
        put_on(&mut s, 2, "eyes-round", eyes());
        near!(s.state().face[0], 0.8, 1e-5);
    }
}

#[test]
fn exchanging_a_part_does_not_stop_a_motion() {
    let mut s = dressed(0);
    put_on(&mut s, 1, "eyes-round", eyes());
    assert_eq!(s.play(Motion::LittleHop, 1.0, 1.0), PlayResult::Started);
    s.tick(0.1);
    put_on(&mut s, 2, "eyes-flat", eyes());
    s.set_shape(&doll(&[("FaceWidth", 0.5)]));
    s.set_measurements(vec![("headWidth".into(), 1.1)]);
    s.tick(0.1);
    assert_eq!(s.take_events(), [Event::Start(Motion::LittleHop)]);
}

#[test]
fn a_color_goes_to_the_material_of_that_name_on_the_character_and_on_its_parts() {
    let mut s = dressed(0);
    put_on(&mut s, 1, "hair-cap", Vec::new());
    s.set_colors(vec![color("Hair", Vec3::X), color("Skin", Vec3::Y), color("Horn", Vec3::ONE)]);
    let state = s.state();
    let colors = |m: &[ambit_core::appearance::MaterialOverride]| m.iter().map(|m| m.color).collect::<Vec<_>>();
    assert_eq!(colors(&state.materials), [Some(Vec3::Y)]);
    assert_eq!(colors(&state.parts[0].materials), [Some(Vec3::X)]);
    put_on(&mut s, 2, "hair-tall", Vec::new());
    assert_eq!(s.state().parts[0].materials.len(), 1);
}

#[test]
fn tall_hair_widens_the_picture_but_does_not_scale_the_character() {
    let mut s = dressed(0);
    let before = s.state();
    put_on(&mut s, 1, "hair-tall", Vec::new());
    let first = s.state();
    s.tick(1.0);
    let after = s.state();
    assert!(after.extent.top > before.extent.top + 0.2);
    near!(after.extent.top, first.extent.top, 1e-6);
    near!(size(&after.root), size(&before.root), 0.05);
}

#[test]
fn hair_changes_under_a_hat_also_when_a_behavior_puts_the_hat_on() {
    let mut s = dressed(0);
    let under = Cover { place: "scalp".into(), hide: vec!["Hair".into()], show: vec!["HairUnderHat".into()] };
    let hair = part(&s, 1, "hair-tall", Vec::new(), vec![under]);
    s.set_parts(vec![hair]);
    let hidden = |s: &Session| s.state().parts[0].hidden.clone();
    let (loose, covered) = ([false, true], [true, false]);
    assert_eq!(hidden(&s), loose);

    let mut add = |covers: &[&str]| {
        let covers = covers.iter().map(|c| c.to_string()).collect();
        s.add_asset(AssetDefaults { anchor: "head".into(), covers, ..AssetDefaults::default() }, &ball(), true).unwrap()
    };
    let (hat, band) = (add(&["scalp"]), add(&[]));
    let on = |asset, transition| AttachSpec {
        asset,
        anchor: "head".into(),
        slot: "headwear".into(),
        transition,
        ..AttachSpec::default()
    };
    s.attach(2, on(band, Transition::Instant)).unwrap();
    s.tick(0.3);
    assert_eq!(hidden(&s), loose);
    s.attach(1, on(hat, Transition::Scale)).unwrap();
    assert_eq!(hidden(&s), loose);
    s.tick(0.3);
    assert_eq!(hidden(&s), covered);
    s.detach(1);
    s.tick(0.3);
    assert_eq!(hidden(&s), loose);

    let slot = SlotAsset { slot: "headwear".into(), asset: hat, transition: Transition::Instant, ..SlotAsset::default() };
    assert!(s.set_behavior(Activity::Working, Definition { accessories: vec![slot], ..Definition::default() }));
    s.set_activity(Activity::Working);
    s.tick(0.1);
    assert_eq!(hidden(&s), covered);
}

#[test]
fn a_part_raises_what_lies_on_it() {
    let mut s = dressed(0);
    let asset = s.add_asset(AssetDefaults { anchor: "head".into(), ..AssetDefaults::default() }, &ball(), true).unwrap();
    s.attach(1, AttachSpec { asset, anchor: "head".into(), ..AttachSpec::default() }).unwrap();
    let height = |s: &Session| at(&s.state().items[0].matrix).y;
    let bare = height(&s);
    let hair = Part { raise: vec![("head".into(), 0.3)], ..part(&s, 1, "hair-tall", Vec::new(), Vec::new()) };
    s.set_parts(vec![hair]);
    let raised = height(&s);
    near!(raised - bare, 0.3 / s.frame().height, 1e-5);
    s.set_shape(&doll(&[("FaceWidth", 1.0)]));
    near!(height(&s), raised, 0.02);
    s.set_parts(Vec::new());
    near!(height(&s), bare, 0.02);
}

#[test]
fn a_shape_moves_what_is_worn_and_scales_it_with_the_measurements() {
    let mut s = dressed(0);
    let fit = Fit { measurement: "headWidth".into(), reference: 1.0, reference_height: 1.0, min_scale: 0.5, max_scale: 2.0 };
    let defaults = AssetDefaults { anchor: "ear.left".into(), fit: Some(fit), ..AssetDefaults::default() };
    let asset = s.add_asset(defaults, &ball(), true).unwrap();
    s.attach(1, AttachSpec { asset, anchor: "ear.left".into(), ..AttachSpec::default() }).unwrap();
    let before = s.state().items[0].matrix;
    s.set_shape(&doll(&[("FaceWidth", 1.0)]));
    s.set_measurements(vec![("headWidth".into(), 1.2)]);
    let after = s.state().items[0].matrix;
    near!(at(&after).x - at(&before).x, 0.1, 5e-3);
    near!(size(&after) / size(&before), 1.2, 1e-3);
}

#[test]
fn another_model_starts_without_parts_and_colors() {
    let mut s = dressed(0);
    put_on(&mut s, 1, "hair-cap", Vec::new());
    s.set_colors(vec![color("Skin", Vec3::ZERO)]);
    s.set_model(&doll(&[]), ModelDescription::default());
    assert!(s.state().parts.is_empty() && s.state().materials.is_empty());
}

#[derive(Clone, Copy)]
struct Looks<'a>(&'a [PrimitiveLook]);
impl MeshRef for Looks<'_> {
    fn looks(&self) -> &[PrimitiveLook] {
        self.0
    }
}

#[test]
fn a_picture_takes_the_morph_targets_with_the_most_weight() {
    let look = PrimitiveLook {
        world: Mat4::IDENTITY,
        base_color: Vec4::ONE,
        roughness: 1.0,
        blend: false,
        material: None,
        morph_face: vec![5, 4, 9, 8, 7, 6],
    };
    let looks = [look];
    let mut face = [0.0; MAX_EXPRESSIONS];
    let drawn = |face: &[f32; MAX_EXPRESSIONS]| {
        let item = DrawItem { mesh: Looks(&looks), matrix: Mat4::IDENTITY, face: Some(face), materials: &[], hidden: &[] };
        let call = &View::new(PixelRect::default(), Mat4::IDENTITY, &[item]).opaque[0];
        (call.morphs, call.weights)
    };
    assert_eq!(drawn(&face), ([0, 1, 2, 3], [0.0; 4]));
    face[6] = 1.0;
    assert_eq!(drawn(&face), ([0, 1, 2, 5], [0.0, 0.0, 0.0, 1.0]));
    (face[4], face[5], face[7], face[8]) = (0.1, 0.2, 0.3, 0.4);
    assert_eq!(drawn(&face), ([0, 3, 4, 5], [0.2, 0.4, 0.3, 1.0]));
}

#[test]
fn what_is_hidden_is_not_drawn_and_what_is_clear_is_drawn_later() {
    let look = |alpha| PrimitiveLook {
        world: Mat4::IDENTITY,
        base_color: Vec4::new(1.0, 1.0, 1.0, alpha),
        roughness: 1.0,
        blend: false,
        material: None,
        morph_face: Vec::new(),
    };
    let looks = [look(1.0), look(1.0), look(1.0), look(0.5)];
    let item = DrawItem {
        mesh: Looks(&looks),
        matrix: Mat4::IDENTITY,
        face: None,
        materials: &[],
        hidden: &[false, true, false, false],
    };
    let v = View::new(PixelRect::default(), Mat4::IDENTITY, &[item]);
    let drawn = |calls: &[ambit_core::view::DrawCall<Looks>]| calls.iter().map(|c| c.primitive).collect::<Vec<_>>();
    assert_eq!((drawn(&v.opaque), drawn(&v.blended)), (vec![0, 2], vec![3]));
}

#[test]
fn an_expression_can_be_let_go_of_after_the_part_that_has_it_was_taken_off() {
    let mut s = dressed(0);
    let own = FACE_COUNT + 1;
    let both = || vec![binding(0, "Eye.L", "Blink"), binding(own, "Eye.R", "Blink")];
    put_on(&mut s, 1, "eyes-round", both());
    assert!(s.set_expression(0, Some(1.0)) && s.set_expression(own, Some(1.0)));
    s.set_parts(Vec::new());
    assert!(!s.set_expression(0, None) && !s.set_expression(own, None));
    put_on(&mut s, 2, "eyes-round", both());
    s.tick(0.5);
    near!(s.state().face[own], 0.0, 1e-5);
    assert!(s.play(Motion::DoubleBlink, 1.0, 1.0) != PlayResult::Blocked);
}
