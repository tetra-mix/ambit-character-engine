//! One minute that uses everything a session can do.

use std::fmt::Write;

use ambit_core::appearance::{FollowMode, MaterialOverride, Placement, Transition};
use ambit_core::attachment::{AssetDefaults, AttachSpec, CharacterFit, Dynamics, Fit};
use ambit_core::behavior::{Action, Group, SlotAsset, default_behavior};
use ambit_core::glam::{Mat4, Quat, Vec3};
use ambit_core::model::{AnchorSpec, Binding, ModelAsset};
use ambit_core::motion::{Activity, FACE_COUNT, Motion, MotionConfig};
use ambit_core::player::{Event, Profile};
use ambit_core::session::{ModelDescription, Session, load_accessory};

pub fn read(path: &str) -> Vec<u8> {
    let path = format!("{}/../../../{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

pub fn anchor(name: &str, node: &str, position: Vec3) -> AnchorSpec {
    AnchorSpec { name: name.into(), node: node.into(), position, rotation: Quat::IDENTITY }
}

pub fn binding(face: usize, node: &str, target: &str) -> Binding {
    Binding { face, node: node.into(), target: target.into() }
}

pub fn boy_description() -> ModelDescription {
    let bindings = [(0, "Eye.L"), (0, "Glint.L"), (1, "Eye.R"), (1, "Glint.R")];
    let hat = Placement { scale: Vec3::splat(0.78), ..Placement::default() };
    ModelDescription {
        bindings: bindings.map(|(face, node)| binding(face, node, "Blink")).into(),
        anchors: vec![
            anchor("head", "Head", Vec3::new(0.0, 449.4311, 9.3837)),
            anchor("face", "Head", Vec3::new(0.0, -175.9449, 487.4598)),
            anchor("neck", "Head", Vec3::new(0.0, -481.5333, 88.8985)),
        ],
        fit: CharacterFit {
            measurements: vec![("eyeDistance".into(), 0.372725), ("headWidth".into(), 1.175094)],
            overrides: vec![("hat".into(), hat)],
            ..CharacterFit::default()
        },
        ..ModelDescription::default()
    }
}

/** Four expressions, but no neck and no measurements. */
pub fn ball_description() -> ModelDescription {
    let targets = ["Blink.L", "Blink.R", "BrowUp.L", "BrowUp.R"];
    ModelDescription {
        bindings: targets.iter().enumerate().map(|(face, target)| binding(face, "Ball", target)).collect(),
        anchors: vec![anchor("head", "", Vec3::Y), anchor("face", "", Vec3::new(0.0, 0.6, 0.45))],
        config: MotionConfig { jump_height: 0.25, tilt_degrees: 10.0 },
        ..ModelDescription::default()
    }
}

fn load(session: &mut Session, bytes: &[u8], description: ModelDescription) {
    let asset = ModelAsset::parse(bytes.to_vec());
    let data = asset.and_then(|a| a.bind(&description.bindings, &description.anchors, &Vec::new(), &mut Vec::new()));
    if let Ok(data) = data {
        session.set_model(&data, description);
    }
}

fn add(session: &mut Session, name: &str, anchor: &str, position: Vec3, fit: Option<(&str, f32)>) -> i32 {
    let (_, data) = load_accessory(read(&format!("3Dmodels/accessories/{name}/model.glb"))).unwrap();
    let fit = fit.map(|(measurement, reference)| Fit {
        measurement: measurement.into(),
        reference,
        reference_height: 968.946,
        min_scale: 0.5,
        max_scale: 2.0,
    });
    let transform = Placement { position, ..Placement::default() };
    let defaults = AssetDefaults { anchor: anchor.into(), transform, key: name.into(), fit, ..AssetDefaults::default() };
    session.add_asset(defaults, &data, true).unwrap()
}

fn spec(asset: i32, anchor: &str, slot: &str, transition: Transition) -> AttachSpec {
    AttachSpec { asset, anchor: anchor.into(), slot: slot.into(), transition, ..AttachSpec::default() }
}

/** What can be seen from outside, a line for each kind of thing: values, assets, events and released handles. */
pub fn trace(seed: u64) -> Vec<String> {
    let mut lines = Vec::new();
    let mut s = Session::new(seed);
    let boy = read("3Dmodels/boy/model.glb");
    let ball = read("runtime/test/fixtures/face-sphere.glb");
    load(&mut s, &boy, boy_description());
    let hat = add(&mut s, "hat", "head", Vec3::ZERO, Some(("headWidth", 800.0)));
    let glasses = add(&mut s, "glasses", "face", Vec3::new(0.0, 0.0, 10.0), Some(("eyeDistance", 342.0)));
    let headphones = add(&mut s, "headphones", "head", Vec3::ZERO, None);

    for i in 0..3600usize {
        if i % 300 == 0 {
            s.set_activity(Activity::ALL[(i / 300 + 1) % Activity::ALL.len()]);
        }
        if i % 60 == 30 {
            let k = i / 60;
            s.play(Motion::ALL[k % Motion::ALL.len()], 0.5 + 0.25 * (k % 7) as f32, 0.4 + 0.2 * (k % 4) as f32);
        }
        match i {
            120 => {
                let dynamics =
                    Dynamics { frequency: 2.0, damping_ratio: 0.3, max_offset: 0.2, max_angle: 45.0, ..Dynamics::default() };
                let hat = spec(hat, "head", "headwear", Transition::Pop);
                s.attach(1, AttachSpec { dynamics: Some(dynamics), ..hat }).unwrap();
            }
            400 => {
                let green = MaterialOverride { material: 0, color: Some(Vec3::Y), opacity: Some(0.5) };
                let glasses = spec(glasses, "face", "eyewear", Transition::Scale);
                s.attach(2, AttachSpec { follow: FollowMode::Deform, materials: vec![green], ..glasses }).unwrap();
            }
            620 => {
                s.set_transform(2, Some(Vec3::new(0.0, 20.0, 0.0)), Some(Quat::from_axis_angle(Vec3::Z, 0.2)), None);
            }
            700 => _ = s.set_visible(1, false),
            760 => _ = s.set_visible(1, true),
            800 => {
                let mut d = default_behavior(Activity::Payment);
                d.accessories.push(SlotAsset {
                    slot: "headwear".into(),
                    asset: headphones,
                    anchor: "head".into(),
                    ..SlotAsset::default()
                });
                assert!(s.set_behavior(Activity::Payment, d));
            }
            1000 => s.set_pointer(25.0, -10.0),
            1100 => {
                let hop = Action { speed: 1.5, intensity: 0.8, ..Motion::LittleHop.into() };
                let group = Group::sequence([Motion::CuriousTilt.into(), hop]);
                s.interact(Some(Group { mirror: true, ..group }));
            }
            1250 => s.set_profile(Profile { speed: 1.4, intensity: 0.7, idle_frequency: 2.0, blink_frequency: 1.5 }),
            1400 => s.set_halted(true),
            1410 => _ = s.detach(2),
            1430 => s.set_halted(false),
            1500 => s.attach(3, spec(glasses, "face", "eyewear", Transition::Pop)).unwrap(),
            1700 => s.set_reduced_motion(true),
            1900 => s.set_reduced_motion(false),
            2000 => _ = s.set_expression(0, Some(0.75)),
            2100 => _ = s.set_expression(0, None),
            2200 => load(&mut s, &boy[..boy.len() / 2], boy_description()),
            2300 => load(&mut s, &ball, ball_description()),
            2700 => load(&mut s, &boy, boy_description()),
            2900 => s.stop(),
            3000 => {
                s.hold_asset(glasses, false);
                s.attach(4, spec(headphones, "neck", "", Transition::Instant)).unwrap();
            }
            3010 => _ = s.detach(3),
            3100 => s.reset_behavior(Activity::Payment),
            3150 => {
                s.hold_asset(headphones, false);
                s.detach(4);
            }
            3300 => {
                s.hold_asset(hat, false);
                s.detach(1);
                s.drop_leaving(hat);
            }
            _ => {}
        }
        s.tick(if i % 97 == 0 {
            0.1
        } else if i % 13 == 0 {
            1.0 / 30.0
        } else {
            1.0 / 60.0
        });

        let state = s.state();
        let mut values: Vec<f32> = state.root.to_cols_array().to_vec();
        values.extend(&state.face[..FACE_COUNT]);
        values.extend([state.extent.radius, state.extent.top, state.jump_height]);
        values.extend(state.items.iter().flat_map(|i: &_| Mat4::to_cols_array(&i.matrix)));
        lines.push(line('v', &values));
        let events = s.take_events().into_iter().flat_map(|e| match e {
            Event::Start(m) => [0, m as i32, 0],
            Event::Finished(m) => [1, m as i32, 0],
            Event::Cancelled(m) => [1, m as i32, 1],
        });
        let others = [
            ('a', state.items.iter().map(|i| i.asset).collect::<Vec<_>>()),
            ('e', events.collect()),
            ('r', s.take_released()),
        ];
        lines.extend(others.iter().filter(|(_, v)| !v.is_empty()).map(|(kind, v)| line(*kind, v)));
    }
    lines
}

fn line<T: std::fmt::Display>(kind: char, values: &[T]) -> String {
    values.iter().fold(kind.to_string(), |mut out, v| {
        write!(out, " {v}").unwrap();
        out
    })
}
