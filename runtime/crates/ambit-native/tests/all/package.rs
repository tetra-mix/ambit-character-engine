use std::path::{Path, PathBuf};

use ambit_core::appearance::FollowMode;
use ambit_core::glam::Vec3;
use ambit_core::motion::FACE_COUNT;
use ambit_native::error::Result;
use ambit_native::package::{AccessoryPackage, Catalog, CharacterPackage, PartPackage};

use super::repository;

fn models(path: &str) -> PathBuf {
    repository("3Dmodels").join(path)
}
fn fixtures(path: &str) -> PathBuf {
    repository("runtime/test/fixtures").join(path)
}

/** A directory with the files of a test, removed at the end. */
struct Directory(PathBuf);

impl Directory {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("ambit-package-{name}-{}", std::process::id()));
        std::fs::create_dir_all(path.join("inside")).unwrap();
        let d = Self(path);
        d.write("model.glb", "x");
        d.write("outside.glb", "x");
        d
    }
    fn write(&self, name: &str, text: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::write(&path, text).unwrap();
        path
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/** Empty when nothing is refused. */
fn why<T>(result: Result<T>) -> String {
    result.err().map(|e| e.message).unwrap_or_default()
}
#[track_caller]
fn refused<T>(result: Result<T>, part: &str) {
    let why = why(result);
    assert!(why.contains(part) && !why.is_empty(), "{why:?} should contain {part:?}");
}

fn manifest(version: u32, kind: &str, more: &str) -> String {
    format!(r#"{{"packageVersion": {version}, "kind": "{kind}", "id": "a", "model": "./model.glb"{more}}}"#)
}

#[test]
fn soft_boy_is_read_as_the_web_reads_it() {
    let p = CharacterPackage::read(&models("boy/character.json")).unwrap();
    let d = &p.description;
    assert_eq!((p.id.as_str(), p.model.file_name().unwrap().to_str().unwrap()), ("soft-boy", "model.glb"));
    assert_eq!((d.bindings.len(), d.bindings[0].face, d.bindings[0].node.as_str()), (4, 0, "Eye.L"));
    assert_eq!(d.bindings[3].target, "Blink");
    assert_eq!((d.anchors.len(), d.config.jump_height, d.config.tilt_degrees), (7, 0.15, 16.0));
    assert_eq!((d.fit.measurements.len(), d.fit.overrides.len()), (3, 2));
    let (_, hat) = d.fit.overrides.iter().find(|(id, _)| id == "hat").unwrap();
    assert_eq!((hat.scale, hat.position), (Vec3::splat(0.78), Vec3::ZERO));
}

#[test]
fn an_accessory_keeps_its_fit_its_slot_and_its_place() {
    let p = AccessoryPackage::read(&models("accessories/glasses/accessory.json")).unwrap();
    let d = &p.defaults;
    assert_eq!((p.id.as_str(), p.slot.as_deref()), ("glasses", Some("eyewear")));
    assert_eq!((d.key.as_str(), d.anchor.as_str(), d.follow), ("glasses", "face", FollowMode::Rigid));
    assert_eq!(d.transform.position, Vec3::new(0.0, 0.0, 10.0));
    let fit = d.fit.as_ref().unwrap();
    assert_eq!((fit.reference, fit.max_scale), (342.0, 2.0));
}

#[test]
fn a_config_can_be_a_file_and_hold_a_profile() {
    let read = |name: &str| CharacterPackage::read(&fixtures("packages").join(name).join("character.json")).unwrap();
    assert_eq!(read("face").description.bindings.len(), 4);
    let p = read("sphere").profile;
    assert_eq!((p.speed, p.idle_frequency, p.blink_frequency), (0.5, 2.0, 1.0));
}

#[test]
fn the_bad_packages_of_the_web_tests_are_refused_here_too() {
    // missing.json is not here: it names a file that is not there, which only shows when the model is needed.
    for name in ["config", "data", "escape", "kind", "remote", "version", "redirect"] {
        refused(CharacterPackage::read(&fixtures("packages/bad").join(format!("{name}.json"))), "");
    }
}

#[test]
fn what_the_config_and_the_manifest_may_hold() {
    let dir = Directory::new("config");
    let read = |text: &str| CharacterPackage::read(&dir.write("p.json", text));
    let character = |more: &str| read(&manifest(1, "character", more));
    let config = |config: &str| character(&format!(r#", "config": {{{config}}}"#));
    let accessory = |more: &str| AccessoryPackage::read(&dir.write("a.json", &manifest(2, "accessory", more)));
    assert_eq!(why(character("")), "");
    refused(read("{"), "not valid JSON");
    refused(read("[]"), "must be an object");
    refused(character(r#", "extra": 1"#), "unknown key \"extra\"");
    refused(config(r#""version": 6"#), "config.version");
    assert_eq!(why(config(r#""version": 5, "expressions": {"smile": [], "blinkLeft": []}"#)), "");
    refused(config(r#""version": 4, "expressions": {"smile": []}"#), "unknown key");
    assert_eq!(why(config(r#""version": 5, "expressions": {"smile": []}, "overrideBlink": ["smile"]"#)), "");
    refused(config(r#""version": 5, "expressions": {"smile": []}, "overrideBlink": ["blinkLeft"]"#), "own names");
    refused(config(r#""version": 4, "overrideBlink": []"#), "version 5");
    refused(config(r#""version": 5, "expressions": {"big smile": []}"#), "expression name");
    refused(config(r#""version": 1, "anchors": {}"#), "version 2 or later");
    refused(config(r#""version": 3, "measurements": {}"#), "version 4");
    refused(config(r#""version": 2, "expressions": {"browLeft": []}"#), "unknown key");
    refused(config(r#""version": 4, "motion": {"jumpHeight": 0.31}"#), "jumpHeight must be a number from 0.0 up to 0.3");
    refused(config(r#""version": 4, "anchors": {"a": {}}"#), "needs a node or a position");
    refused(config(r#""version": 4, "anchors": {"a": {"position": [0, 0]}}"#), "3 numbers");
    let rotation = r#""version": 4, "anchors": {"a": {"position": [0, 0, 0], "rotation": [0, 0, 0, 0]}}"#;
    refused(config(rotation), "zero length");
    refused(config(r#""version": 4, "accessoryOverrides": {"hat": {"position": [2, 0, 0]}}"#), "up to 1");
    let sways = r#", "anchor": "head", "dynamics": {"maxAngle": 5, "rotationAxes": [true, false, true]}"#;
    assert_eq!(why(accessory(sways)), "");
    assert_eq!(why(accessory(r#", "covers": ["scalp"]"#)), "");
    refused(accessory(r#", "covers": "scalp""#), "up to 8 names");
    refused(accessory(r#", "slot": "a b""#), "slot");
    refused(accessory(r#", "followMode": "loose""#), "followMode");
    refused(accessory(r#", "transform": {"scale": [0, 1, 1]}"#), "above 0");
    refused(accessory(r#", "fit": {"measurement": "a", "reference": 1}"#), "referenceHeight");
}

#[test]
fn expressions_with_names_of_their_own_are_numbered_after_the_standard_ones() {
    let dir = Directory::new("names");
    let text = manifest(
        1,
        "character",
        r#", "config": {"version": 5, "expressions": {
            "smile": [{"node": "Head", "target": "Smile"}], "browLeft": [{"node": "Head", "target": "Brow"}]}}"#,
    );
    let d = CharacterPackage::read(&dir.write("p.json", &text)).unwrap().description;
    assert_eq!(d.expressions, ["smile"]);
    let bindings: Vec<_> = d.bindings.iter().map(|b| (b.face, b.target.as_str())).collect();
    assert_eq!(bindings, [(2, "Brow"), (FACE_COUNT, "Smile")]);
}

#[test]
fn a_file_must_stay_inside_the_directory_of_the_manifest() {
    let dir = Directory::new("inside");
    let read = |model: &str| {
        let text = format!(r#"{{"packageVersion": 1, "kind": "character", "id": "a", "model": "{model}"}}"#);
        CharacterPackage::read(&dir.write("inside/p.json", &text))
    };
    for out in ["../outside.glb", "a/../../outside.glb", "."] {
        refused(read(out), "inside the package directory");
    }
    for other in ["/etc/hosts", "C:/x.glb", "file:///x.glb", "%2e%2e/x.glb"] {
        refused(read(other), "relative path");
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.0.join("outside.glb"), dir.0.join("inside/link.glb")).unwrap();
        refused(read("link.glb"), "inside the package directory");
    }
}

fn catalog() -> Catalog {
    Catalog::read(&models("catalog.json")).unwrap()
}

#[test]
fn a_catalog_finds_packages_by_id_and_refuses_one_that_comes_twice() {
    let c = catalog();
    assert!(c.character("soft-boy").is_some() && c.character("test-round").is_some());
    assert!(c.accessory("glasses").is_some() && c.accessory("hat").is_some());
    assert!(c.character("glasses").is_none() && c.accessory("soft-boy").is_none() && c.character("").is_none());
    let dir = Directory::new("twice");
    dir.write("p.json", &manifest(1, "character", ""));
    let read = |text: &str| Catalog::read(&dir.write("c.json", text));
    refused(read(r#"{"catalogVersion": 1, "characters": ["p.json", "./p.json"]}"#), "already used");
    refused(read(r#"{"catalogVersion": 2}"#), "catalogVersion");
    refused(Catalog::read(Path::new("none.json")), "could not be opened");
}

#[test]
fn a_preset_changes_the_default_look() {
    let c = catalog();
    let human = c.character("human-v1").unwrap();
    let custom = human.customization.as_ref().unwrap();
    assert_eq!(custom.family, "human-v1");
    assert!(c.default_look(c.character("soft-boy").unwrap()).unwrap().is_none());
    let plain = c.default_look(human).unwrap().unwrap();
    assert_eq!(plain.parts.len(), custom.slots.iter().filter(|s| s.part.is_some()).count());
    assert!(plain.colors.is_empty() && plain.accessories.is_empty());
    assert_eq!(plain.measurements, human.description.fit.measurements);

    let preset = br##"{"version": 2, "characterId": "human-v1", "parts": {"hair": "hair-bob@7", "cheeks": null},
        "morphs": {"faceWidth": 1}, "materials": {"hair": {"color": "#f00", "opacity": 0.5}},
        "accessories": {"headwear": {"asset": "hat", "transform": {"position": [0, 1, 0]},
            "materials": {"Hat": {"color": "#00ff00"}}}}}"##;
    let look = c.look(human, preset).unwrap();
    assert_eq!(look.parts.len(), plain.parts.len() - 1);
    assert!(look.parts.iter().any(|p| p.package.id == "hair-bob"));
    assert!(look.shape.contains(&("FaceWidth".into(), 1.0)));
    let color = &look.colors[0];
    assert_eq!((look.colors.len(), color.material.as_str(), color.color, color.opacity), (1, "Hair", Some(Vec3::X), Some(0.5)));
    let width = |m: &[(String, f32)]| m.iter().find(|(name, _)| name == "headWidth").unwrap().1;
    assert!(width(&look.measurements) > width(&plain.measurements) + 0.1);
    let hat = &look.accessories[0];
    assert_eq!((look.accessories.len(), hat.spec.anchor.as_str(), hat.spec.transform.position.y), (1, "head", 1.0));
    assert_eq!(hat.package.defaults.covers, ["scalp"]);
}

#[test]
fn a_preset_that_does_not_fit_is_refused_with_a_reason() {
    let c = catalog();
    let (human, boy) = (c.character("human-v1").unwrap(), c.character("soft-boy").unwrap());
    let look = |more: &str| {
        let preset = format!(r#"{{"version": 2, "characterId": "human-v1"{more}}}"#);
        c.look(human, preset.as_bytes()).map(|_| ())
    };
    let with = |more: &str| look(&format!(r#", "accessories": {{}}, {more}"#));
    assert_eq!(why(look(r#", "accessories": {}"#)), "");
    refused(look(""), "accessories");
    refused(c.look(human, br#"{"version": 2, "characterId": "soft-boy", "accessories": {}}"#), "not for human-v1");
    refused(with(r#""parts": {"tail": null}"#), "no slot tail");
    refused(with(r#""parts": {"eyes": null}"#), "cannot be empty");
    refused(with(r#""parts": {"hair": "hair-none"}"#), "not in the catalog");
    refused(with(r#""parts": {"hair": "eyes-big"}"#), "slot eyes");
    refused(with(r#""parts": {"hair": "https://example.com/a.glb"}"#), "ID of a part");
    refused(with(r#""parts": {"hair": "hair-bob@0"}"#), "ID of a part");
    refused(with(r#""morphs": {"faceWidth": 1.5}"#), "faceWidth");
    refused(with(r#""materials": {"hair": {"color": "red"}}"#), "#RRGGBB");
    refused(look(r#", "accessories": {"headwear": {"asset": "halo"}}"#), "halo");
    refused(c.look(human, b"{"), "not valid JSON");
    refused(c.look(boy, br#"{"version": 2, "characterId": "soft-boy", "accessories": {}}"#), "no customization");
}

#[test]
fn parts_and_customizations() {
    let tall = PartPackage::read(&fixtures("parts/hair-tall/part.json")).unwrap();
    let under = &tall.description.under;
    assert_eq!((tall.revision, tall.slot.as_str(), under.len(), under[0].place.as_str()), (3, "hair", 1, "scalp"));
    assert_eq!(under[0].show, ["HairUnderHat"]);
    let round = Catalog::read(&fixtures("catalog.json")).unwrap();
    assert_eq!(round.part("eyes-round").unwrap().description.bindings.len(), 2);

    let dir = Directory::new("parts");
    let write = |more: &str| dir.write("p.json", &manifest(1, "part", &format!(r#", "family": "f", "slot": "s"{more}"#)));
    let part = |more: &str| PartPackage::read(&write(more));
    assert_eq!(why(part("")), "");
    refused(part(r#", "revision": 1.5"#), "whole");
    refused(part(r#", "under": {"scalp": {"fold": []}}"#), "fold");
    refused(part(r#", "raise": {"head": "high"}"#), "raise.head");
    assert_eq!(part(r#", "raise": {"head": 0.5}"#).unwrap().description.raise, [("head".to_string(), 0.5)]);
    write("");
    refused(Catalog::read(&dir.write("c.json", r#"{"catalogVersion": 1, "parts": {"b": "p.json"}}"#)), "the ID is a");

    // The character has only one of the names of the part, with a number of its own.
    write(
        r#", "expressions": {"blinkRight": [{"node": "N", "target": "R"}], "shout": [{"node": "N", "target": "S"}],
            "wonder": [{"node": "N", "target": "W"}]}"#,
    );
    let character = |more: &str| dir.write("a.json", &manifest(2, "character", more));
    character(
        r#", "config": {"version": 5, "expressions": {"wonder": []}},
            "customization": {"version": 1, "family": "f", "slots": {"s": {"default": "a"}}}"#,
    );
    let c = r#"{"catalogVersion": 1, "characters": ["a.json"], "parts": {"a": "p.json"}}"#;
    let c = Catalog::read(&dir.write("c.json", c)).unwrap();
    let look = c.default_look(c.character("a").unwrap()).unwrap().unwrap();
    let numbered: Vec<_> = look.parts[0].description.bindings.iter().map(|b| (b.face, b.target.as_str())).collect();
    assert_eq!(numbered, [(1, "R"), (FACE_COUNT, "W")]);

    let custom = |more: &str| {
        let customization = format!(r#", "customization": {{"version": 1, "family": "f"{more}}}"#);
        CharacterPackage::read(&character(&customization))
    };
    assert_eq!(why(custom("")), "");
    let limits =
        r#", "morphs": {"a": {"target": "T", "min": 0.1, "max": 0.7, "default": 0.7}}, "presets": {"p": {"morphs": {"a": 0.1}}}"#;
    assert_eq!(why(custom(limits)), "");
    refused(custom(r#", "morphs": {"a": {"target": "T", "min": 0.1}}"#), "leaves out 0");
    refused(custom(r#", "slots": {"eyes": {"required": true}}"#), "default");
    refused(custom(r#", "morphs": {"a": {"target": "T"}, "b": {"target": "T"}}"#), "twice");
    refused(custom(r#", "materials": {"a": {"material": "M", "slot": "tail"}}"#), "tail");
    refused(custom(r#", "presets": {"a": {"morphs": {"b": 1}}}"#), "customization.morphs");
}
