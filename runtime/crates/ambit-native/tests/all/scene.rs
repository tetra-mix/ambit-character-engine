use std::cell::Cell;
use std::path::PathBuf;
use std::rc::Rc;

use ambit_core::appearance::{Cover, NamedColor, PartDescription, Transition};
use ambit_core::attachment::AssetDefaults;
use ambit_core::glam::Vec3;
use ambit_core::model::{Binding, ModelData};
use ambit_core::motion::{Activity, Motion};
use ambit_core::session::ModelDescription;
use ambit_core::view::{MeshRef, PixelRect, PrimitiveLook};
use ambit_native::error::{Error, Result, Status};
use ambit_native::package::{AccessoryPackage, CharacterPackage, Look, PartPackage, WornAccessory, WornPart};
use ambit_native::scene::{ActorPlacement, ActorRef, MeshStore, Scene};

use super::repository;
use super::scenario::{anchor, ball_description, boy_description};

/** Counts instead of drawing. */
#[derive(Clone, Default)]
struct FakeStore {
    uploads: Rc<Cell<usize>>,
    alive: Rc<Cell<usize>>,
    broken: Rc<Cell<bool>>,
}
struct FakeMesh(Vec<PrimitiveLook>, Rc<Cell<usize>>);

impl MeshRef for &FakeMesh {
    fn looks(&self) -> &[PrimitiveLook] {
        &self.0
    }
}
impl Drop for FakeMesh {
    fn drop(&mut self) {
        self.1.set(self.1.get() - 1);
    }
}
impl MeshStore for FakeStore {
    type Mesh = FakeMesh;
    fn upload(&self, data: &ModelData) -> Result<FakeMesh> {
        if self.broken.get() {
            return Err(Error::gpu("broken"));
        }
        self.uploads.set(self.uploads.get() + 1);
        self.alive.set(self.alive.get() + 1);
        Ok(FakeMesh(data.primitives.iter().map(PrimitiveLook::from).collect(), self.alive.clone()))
    }
}

struct Stage {
    store: FakeStore,
    scene: Scene<FakeStore>,
}

impl Stage {
    fn new() -> Self {
        let store = FakeStore::default();
        Self { scene: Scene::new(store.clone()), store }
    }
    fn uploads(&self) -> usize {
        self.store.uploads.get()
    }
    fn alive(&self) -> usize {
        self.store.alive.get()
    }
    /** How many primitives the first actor draws. */
    fn drawn(&self) -> usize {
        self.scene.views(&[at(a(1, 1))]).unwrap()[0].opaque.len()
    }
}

fn a(actor: u64, generation: u64) -> ActorRef {
    ActorRef { actor, generation }
}
fn at(actor: ActorRef) -> ActorPlacement {
    ActorPlacement { actor, rect: PixelRect { x: 0, y: 0, w: 100, h: 100 } }
}

fn character(id: &str, model: PathBuf, description: ModelDescription) -> CharacterPackage {
    CharacterPackage { id: id.into(), model, description, ..Default::default() }
}
fn boy() -> CharacterPackage {
    character("boy", repository("3Dmodels/boy/model.glb"), boy_description())
}
fn ball() -> CharacterPackage {
    character("ball", repository("runtime/test/fixtures/face-sphere.glb"), ball_description())
}
fn doll() -> CharacterPackage {
    let anchors = vec![anchor("head", "Head", Vec3::Y)];
    let d = ModelDescription { anchors, ..Default::default() };
    character("doll", repository("runtime/test/fixtures/packages/doll/model.glb"), d)
}
fn accessory(id: &str, anchor: &str) -> AccessoryPackage {
    let defaults = AssetDefaults { anchor: anchor.into(), key: id.into(), ..Default::default() };
    AccessoryPackage { id: id.into(), model: repository("3Dmodels/accessories/hat/model.glb"), defaults, ..Default::default() }
}
fn hair(id: &str) -> PartPackage {
    let under = vec![Cover { place: "scalp".into(), hide: vec!["Hair".into()], show: vec!["HairUnderHat".into()] }];
    let model = repository("runtime/test/fixtures/parts").join(id).join("model.glb");
    let description = PartDescription { under, ..Default::default() };
    PartPackage { id: id.into(), model, description, ..Default::default() }
}
fn wide(part: &PartPackage, weight: f32) -> Look<'_> {
    let parts = vec![WornPart { package: part, description: part.description.clone() }];
    Look { parts, shape: vec![("FaceWidth".into(), weight)], ..Default::default() }
}
fn worn(package: &AccessoryPackage) -> WornAccessory<'_> {
    WornAccessory { package, spec: package.spec("headwear"), colors: Vec::new() }
}
fn color(material: &str) -> Vec<NamedColor> {
    vec![NamedColor { material: material.into(), color: Some(Vec3::X), opacity: None }]
}

#[track_caller]
fn refused<T>(status: Status, result: Result<T>) {
    assert_eq!(result.err().map(|e| e.status), Some(status));
}

#[test]
fn characters_with_the_same_model_share_its_mesh_and_the_last_one_takes_it_along() {
    let (mut s, hat) = (Stage::new(), accessory("hat", "head"));
    for actor in [1, 2] {
        s.scene.load(a(actor, 1), &boy(), None).unwrap();
    }
    assert_eq!(s.uploads(), 1);
    for actor in [1, 2] {
        s.scene.equip(a(actor, 1), "headwear", &hat).unwrap();
    }
    assert_eq!((s.uploads(), s.alive()), (2, 2));
    s.scene.unload(a(1, 1));
    assert_eq!(s.alive(), 2);
    s.scene.unload(a(2, 1));
    assert_eq!(s.alive(), 0);
}

#[test]
fn characters_with_the_same_model_do_not_move_in_step() {
    let mut s = Stage::new();
    let both = [at(a(1, 1)), at(a(2, 1))];
    for p in both {
        s.scene.load(p.actor, &boy(), None).unwrap();
    }
    let different = (0..1200).any(|_| {
        s.scene.tick(&both, 1.0 / 30.0).unwrap();
        let views = s.scene.views(&both).unwrap();
        let mut pairs = views[0].opaque.iter().zip(&views[1].opaque);
        pairs.any(|(one, other)| one.weights != other.weights)
    });
    assert!(different);
}

#[test]
fn only_a_later_generation_replaces_a_character_and_commands_to_an_older_one_are_stale() {
    let mut s = Stage::new();
    s.scene.load(a(1, 5), &boy(), None).unwrap();
    refused(Status::Stale, s.scene.load(a(1, 5), &ball(), None));
    refused(Status::Stale, s.scene.load(a(1, 4), &ball(), None));
    s.scene.load(a(1, 6), &ball(), None).unwrap();
    assert_eq!(s.alive(), 1);
    refused(Status::Stale, s.scene.set_activity(a(1, 5), Activity::Working));
    refused(Status::Stale, s.scene.tick(&[at(a(1, 5))], 0.1));
    s.scene.unload(a(1, 5));
    s.scene.set_activity(a(1, 6), Activity::Working).unwrap();
    s.scene.unload(a(1, 6));
    refused(Status::Stale, s.scene.play(a(1, 6), Motion::Wave));
}

#[test]
fn a_load_that_fails_keeps_the_character_that_was_there() {
    let mut s = Stage::new();
    s.scene.load(a(1, 1), &boy(), None).unwrap();
    let broken = CharacterPackage { model: repository("3Dmodels/catalog.json"), id: "broken".into(), ..ball() };
    refused(Status::Invalid, s.scene.load(a(1, 2), &broken, None));
    s.store.broken.set(true);
    refused(Status::Gpu, s.scene.load(a(1, 2), &ball(), None));
    s.store.broken.set(false);
    s.scene.tick(&[at(a(1, 1))], 0.1).unwrap();
    s.scene.load(a(1, 2), &ball(), None).unwrap();
    assert_eq!(s.alive(), 1);
}

#[test]
fn a_slot_holds_one_accessory_and_what_nobody_wears_is_let_go() {
    let (mut s, hat, scarf) = (Stage::new(), accessory("hat", "head"), accessory("scarf", "neck"));
    let one = a(1, 1);
    s.scene.load(one, &boy(), None).unwrap();
    let bare = s.drawn();
    s.scene.equip(one, "headwear", &hat).unwrap();
    let dressed = s.drawn();
    assert!(dressed > bare);
    s.scene.equip(one, "headwear", &hat).unwrap();
    assert_eq!((s.drawn(), s.uploads()), (dressed, 2));
    s.scene.equip(one, "neckwear", &scarf).unwrap();
    assert!(s.drawn() > dressed && s.alive() == 3);
    assert!(s.scene.remove(one, "headwear").unwrap());
    assert!(s.scene.remove(one, "neckwear").unwrap());
    assert!(!s.scene.remove(one, "neckwear").unwrap());
    assert_eq!((s.drawn(), s.alive()), (bare, 1));
}

#[test]
fn an_accessory_that_does_not_fit_leaves_nothing_behind() {
    let mut s = Stage::new();
    s.scene.load(a(1, 1), &ball(), None).unwrap();
    refused(Status::Unsupported, s.scene.equip(a(1, 1), "neckwear", &accessory("scarf", "neck")));
    assert_eq!(s.alive(), 1);
    assert!(!s.scene.remove(a(1, 1), "neckwear").unwrap());
}

#[test]
fn who_is_not_placed_stands_still_and_nobody_is_placed_twice() {
    let mut s = Stage::new();
    let (first, second) = (at(a(1, 1)), at(a(2, 1)));
    for p in [first, second] {
        s.scene.load(p.actor, &boy(), None).unwrap();
    }
    let matrix = |s: &Stage| s.scene.views(&[second]).unwrap()[0].opaque[0].matrix;
    let before = matrix(&s);
    for _ in 0..20 {
        s.scene.tick(&[first], 0.05).unwrap();
    }
    assert_eq!(matrix(&s), before);
    for _ in 0..20 {
        s.scene.tick(&[second], 0.05).unwrap();
    }
    assert_ne!(matrix(&s), before);
    refused(Status::Invalid, s.scene.tick(&[first, first], 0.1));
    let empty = ActorPlacement { rect: PixelRect { w: 0, ..first.rect }, ..first };
    refused(Status::Invalid, s.scene.tick(&[empty], 0.1));
}

#[test]
fn characters_that_look_the_same_share_their_meshes_and_other_looks_do_not() {
    let (mut s, tall) = (Stage::new(), hair("hair-tall"));
    let one = wide(&tall, 1.0);
    s.scene.load(a(1, 1), &doll(), Some(&one)).unwrap();
    s.scene.load(a(2, 1), &doll(), Some(&one)).unwrap();
    assert_eq!(s.uploads(), 2);
    s.scene.dress(a(2, 1), &wide(&tall, 0.5)).unwrap();
    assert_eq!((s.uploads(), s.alive()), (4, 4));
    s.scene.dress(a(2, 1), &one).unwrap();
    assert_eq!(s.alive(), 2);
    s.scene.dress(a(2, 1), &Look { colors: color("Hair"), ..wide(&tall, 1.0) }).unwrap();
    assert_eq!(s.uploads(), 4);
    let views = s.scene.views(&[at(a(1, 1)), at(a(2, 1))]).unwrap();
    assert_eq!((views[0].opaque.len(), views[1].opaque.len()), (2, 2));
    drop(views);
    s.scene.unload(a(1, 1));
    s.scene.unload(a(2, 1));
    assert_eq!(s.alive(), 0);
}

#[test]
fn a_part_shares_its_mesh_only_with_those_who_move_it_alike() {
    let (mut s, mut eyes) = (Stage::new(), hair("eyes-round"));
    eyes.description = PartDescription::default();
    let look = |node: &str| {
        let bindings = vec![Binding { face: 4, node: node.into(), target: "Blink".into() }];
        let description = PartDescription { bindings, ..Default::default() };
        Look { parts: vec![WornPart { package: &eyes, description }], ..Default::default() }
    };
    for (actor, node) in [(1, "Eye.L"), (2, "Eye.R"), (3, "Eye.L")] {
        s.scene.load(a(actor, 1), &doll(), Some(&look(node))).unwrap();
    }
    assert_eq!(s.uploads(), 3);
}

#[test]
fn a_look_puts_accessories_on_and_takes_them_off() {
    let (mut s, tall, mut cap) = (Stage::new(), hair("hair-tall"), accessory("cap", "head"));
    cap.defaults.covers = vec!["scalp".into()];
    let one = a(1, 1);
    let (bare, capped) = (wide(&tall, 0.0), Look { accessories: vec![worn(&cap)], ..wide(&tall, 0.0) });
    s.scene.load(one, &doll(), Some(&bare)).unwrap();
    for _ in 0..2 {
        s.scene.dress(one, &capped).unwrap();
        assert_eq!(s.alive(), 3);
    }
    assert!(s.scene.remove(one, "headwear").unwrap());
    assert_eq!(s.alive(), 2);
    s.scene.dress(one, &capped).unwrap();
    s.scene.dress(one, &bare).unwrap();
    assert_eq!(s.alive(), 2);
    assert!(!s.scene.remove(one, "headwear").unwrap());
}

#[test]
fn a_look_that_fails_leaves_the_old_one_as_it_was() {
    let (mut s, tall, hat) = (Stage::new(), hair("hair-tall"), accessory("hat", "head"));
    let one = a(1, 1);
    s.scene.load(one, &doll(), Some(&wide(&tall, 1.0))).unwrap();
    let with = |change: &dyn Fn(&mut WornAccessory)| {
        let mut item = worn(&hat);
        change(&mut item);
        Look { accessories: vec![item], ..wide(&tall, -1.0) }
    };
    refused(Status::Unsupported, s.scene.dress(one, &with(&|w| w.spec.anchor = "tail".into())));
    refused(Status::Invalid, s.scene.dress(one, &with(&|w| w.colors = color("Feather"))));
    let broken = PartPackage { model: repository("3Dmodels/catalog.json"), ..hair("broken") };
    refused(Status::Invalid, s.scene.dress(one, &wide(&broken, 1.0)));
    s.store.broken.set(true);
    refused(Status::Gpu, s.scene.dress(one, &wide(&tall, 0.25)));
    refused(Status::Gpu, s.scene.load(a(1, 2), &boy(), None));
    assert_eq!((s.alive(), s.drawn()), (2, 2));
    s.store.broken.set(false);
    s.scene.load(a(2, 1), &boy(), None).unwrap();
    refused(Status::Unsupported, s.scene.dress(a(2, 1), &wide(&tall, 1.0)));
}

#[test]
fn looks_can_change_as_often_as_wanted_while_the_clock_of_the_actor_stands_still() {
    let (mut s, tall) = (Stage::new(), hair("hair-tall"));
    let one = a(1, 1);
    s.scene.load(one, &doll(), Some(&wide(&tall, 0.0))).unwrap();
    for i in 0..80 {
        let hat = accessory(&format!("hat-{i}"), "head");
        let mut item = worn(&hat);
        item.spec.transition = Transition::Scale;
        s.scene.dress(one, &Look { accessories: vec![item], ..wide(&tall, 0.0) }).unwrap();
        s.scene.tick(&[at(one)], if i == 0 { 1.0 } else { 0.0 }).unwrap();
    }
}
