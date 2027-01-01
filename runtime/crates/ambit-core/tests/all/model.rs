use ambit_core::glam::{Quat, Vec3};
use ambit_core::model::{AnchorSpec, Binding, ErrorKind, ModelAsset, ModelData, WarningCode};

use super::scenario::{anchor, binding, boy_description, read};
use super::{at, bind, fixture};

fn boy() -> Vec<u8> {
    read("3Dmodels/boy/model.glb")
}
fn ball(bindings: &[Binding], anchors: &[AnchorSpec], shape: &[(&str, f32)]) -> ModelData {
    bind(fixture("face-sphere.glb"), bindings, anchors, shape).0
}
fn morphs(m: &ModelData) -> usize {
    m.primitives.iter().map(|p| p.morphs.len()).sum()
}

#[test]
fn the_boy_loads_with_both_eyes_bound() {
    let (m, warnings) = bind(boy(), &boy_description().bindings, &[], &[]);
    assert!(warnings.is_empty());
    assert_eq!(m.caps, [true, true, false, false]);
    assert_eq!((m.primitives.len(), morphs(&m)), (12, 4));
    assert!(m.frame.height > 0.0 && m.frame.radius >= m.frame.height * 0.5);
}

#[test]
fn a_missing_binding_disables_only_that_side_and_warns() {
    let mut bindings = boy_description().bindings;
    bindings[1].node = "Glint.X".into();
    let (m, warnings) = bind(boy(), &bindings, &[], &[]);
    assert_eq!((warnings.len(), warnings[0].code), (1, WarningCode::BindingMissing));
    assert_eq!(m.caps, [false, true, false, false]);
    assert_eq!(morphs(&m), 2);
}

#[test]
fn the_sphere_loads_without_expressions() {
    let (m, warnings) = bind(fixture("sphere.glb"), &boy_description().bindings, &[], &[]);
    assert_eq!((warnings.len(), m.caps), (4, [false; 4]));
    near!(m.frame.height, 1.0, 1e-5);
    near!(m.frame.radius, 0.5, 1e-5);
}

#[test]
fn broken_input_is_an_invalid_model_wherever_it_is_cut() {
    let whole = fixture("sphere.glb");
    let kind = |bytes: &[u8]| ModelAsset::parse(bytes.to_vec()).err().map(|e| e.kind);
    assert_eq!(kind(b"nope\0\0\0\0\0\0\0\0\0\0\0\0"), Some(ErrorKind::Invalid));
    assert_eq!(kind(&[]), Some(ErrorKind::Invalid));
    for end in (0..whole.len()).step_by(whole.len() / 200 + 1) {
        assert_eq!(kind(&whole[..end]), Some(ErrorKind::Invalid), "cut at {end}");
    }
}

#[test]
fn damaged_bytes_never_panic() {
    let whole = fixture("face-sphere.glb");
    let json = u32::from_le_bytes(whole[12..16].try_into().unwrap()) as usize;
    for at in 20..20 + json {
        for byte in *b"09-\"}" {
            let mut bytes = whole.clone();
            bytes[at] = byte;
            if let Ok(asset) = ModelAsset::parse(bytes) {
                let _ = asset.bind(&[binding(0, "Ball", "Blink.L")], &[], &Vec::new(), &mut Vec::new());
            }
        }
    }
}

#[test]
fn one_target_for_both_eyes_keeps_the_first_eye_and_warns() {
    let (m, warnings) = bind(boy(), &[binding(0, "Eye.L", "Blink"), binding(1, "Eye.L", "Blink")], &[], &[]);
    assert_eq!((warnings.len(), m.caps), (1, [true, false, false, false]));
}

#[test]
fn anchors_come_from_a_node_or_from_the_scene_and_warn_when_the_node_is_missing() {
    let rotation = Quat::from_rotation_y(90f32.to_radians());
    let anchors = [
        anchor("face", "Head", Vec3::new(0.0, 12.0, 420.0)),
        AnchorSpec { rotation, ..anchor("side", "", Vec3::new(5.0, 6.0, 7.0)) },
        anchor("tail", "Tail", Vec3::ZERO),
    ];
    let (m, warnings) = bind(boy(), &[], &anchors, &[]);
    assert_eq!((warnings.len(), warnings[0].code), (1, WarningCode::AnchorMissing));
    assert_eq!(m.anchors.iter().map(|a| &a.name[..]).collect::<Vec<_>>(), ["face", "side"]);
    let unit = m.frame.height / 968.946;
    near!(m.anchors[0].matrix.w_axis.z, 420.0 * unit, 1e-4);
    near!(m.anchors[0].matrix.x_axis.x, unit, 1e-6);
    near!(m.anchors[1].matrix.w_axis.x, 5.0, 1e-5);
    near!(m.anchors[1].matrix.z_axis.x, 1.0, 1e-5);
}

#[test]
fn blend_materials_are_marked_for_the_second_pass() {
    let (m, _) = bind(read("3Dmodels/accessories/glasses/model.glb"), &[], &[], &[]);
    assert_eq!((m.primitives.len(), m.primitives.iter().filter(|p| p.blend).count()), (5, 2));
    near!(m.frame.hi.x, 285.0, 1.0);
}

#[test]
fn brow_targets_bind_to_their_own_expressions_next_to_the_eyes() {
    let names = ["Blink.L", "Blink.R", "BrowUp.L", "BrowUp.R"];
    let all: Vec<Binding> = names.iter().enumerate().map(|(face, name)| binding(face, "Ball", name)).collect();
    let m = ball(&all, &[], &[]);
    assert_eq!((m.caps, morphs(&m)), ([true; 4], 4));
    assert_eq!(ball(&all[2..3], &[], &[]).caps, [false, false, true, false]);
}

#[test]
fn an_asset_can_be_bound_again_and_always_from_the_vertices_of_the_file() {
    let asset = ModelAsset::parse(fixture("face-sphere.glb")).unwrap();
    let bind = |shape: &[(&str, f32)]| {
        let shape = shape.iter().map(|&(name, w)| (name.to_string(), w)).collect();
        asset.bind(&[binding(0, "Ball", "Blink.L")], &[], &shape, &mut Vec::new()).unwrap()
    };
    let (rest, shaped, again) = (bind(&[]), bind(&[("BrowUp.L", 1.0)]), bind(&[]));
    assert_ne!(rest.primitives[0].position, shaped.primitives[0].position);
    assert_eq!(rest.primitives[0].position, again.primitives[0].position);
    assert_eq!(rest.primitives[0].normal, again.primitives[0].normal);
    assert_eq!((morphs(&shaped), &shaped.primitives[0].node[..]), (1, "Ball"));
    near!(shaped.frame.height, rest.frame.height, 1e-6);
}

#[test]
fn a_shape_names_the_targets_that_no_expression_drives_and_moves_the_anchors_near_them() {
    let brow = [binding(2, "Ball", "BrowUp.L")];
    let rest = ball(&brow, &[], &[]);
    let has = |name: &str| rest.targets.iter().any(|t| t == name);
    assert!(!has("BrowUp.L") && has("BrowUp.R"));
    let same = ball(&brow, &[], &[("BrowUp.L", 1.0), ("Nothing", 1.0)]);
    assert_eq!(same.primitives[0].position, rest.primitives[0].position);

    // An anchor on the vertex that moves the most goes along with it.
    let up = ball(&brow, &[], &[("BrowUp.R", 1.0)]);
    let pairs = rest.primitives[0].position.iter().zip(&up.primitives[0].position);
    let (distance, most) = pairs.map(|(a, b)| (a.distance(*b), *a)).max_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
    let spec = [anchor("brow", "Ball", most)];
    let before = at(&ball(&brow, &spec, &[]).anchors[0].matrix);
    let after = at(&ball(&brow, &spec, &[("BrowUp.R", 1.0)]).anchors[0].matrix);
    assert!(distance > 0.0 && before.distance(after) > 0.5 * distance);
}

/** Changes the JSON of a GLB. */
fn edited(whole: &[u8], change: impl FnOnce(&mut serde_json::Value)) -> Vec<u8> {
    let end = 20 + u32::from_le_bytes(whole[12..16].try_into().unwrap()) as usize;
    let mut json = serde_json::from_slice(&whole[20..end]).unwrap();
    change(&mut json);
    let mut json = json.to_string().into_bytes();
    json.resize(json.len().next_multiple_of(4), b' ');
    let size = (20 + json.len() + whole.len() - end) as u32;
    let mut out = [&whole[..8], &size.to_le_bytes(), &(json.len() as u32).to_le_bytes(), &whole[16..20], &json].concat();
    out.extend(&whole[end..]);
    out
}

#[test]
fn a_mirrored_node_keeps_the_front_of_its_triangles_in_front() {
    let outward = |m: &ModelData| {
        let p = &m.primitives[0];
        let v = |i: u32| p.world.transform_point3(p.position[i as usize]);
        let good = |&&[a, b, c]: &&[u32; 3]| (v(b) - v(a)).cross(v(c) - v(a)).dot(v(a) - m.frame.center) > 0.0;
        (p.index.as_chunks().0.iter().filter(good).count(), p.index.len() / 3)
    };
    let plain = outward(&bind(fixture("sphere.glb"), &[], &[], &[]).0);
    assert!(plain.0 * 10 > plain.1 * 9, "{plain:?}");
    let mirrored = edited(&fixture("sphere.glb"), |json| {
        let node = json["nodes"].as_array_mut().unwrap().iter_mut().find(|n| !n["mesh"].is_null()).unwrap();
        node["scale"] = serde_json::json!([-1.0, 1.0, 1.0]);
    });
    assert_eq!(outward(&bind(mirrored, &[], &[], &[]).0), plain);
}

#[test]
fn only_a_blended_material_is_seen_through() {
    let see_through = |mode: &str| {
        let bytes = edited(&fixture("sphere.glb"), |json| {
            json["materials"][0]["alphaMode"] = mode.into();
            json["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"] = serde_json::json!([1.0, 0.5, 0.5, 0.25]);
            json["meshes"][0]["primitives"][0]["material"] = 0.into();
        });
        bind(bytes, &[], &[], &[]).0.primitives[0].base_color.w
    };
    assert_eq!((see_through("OPAQUE"), see_through("BLEND")), (1.0, 0.25));
}

#[test]
fn a_node_that_flattens_its_mesh_has_normals_and_spoils_none_nearby() {
    let bytes = edited(&boy(), |json| {
        let nodes = json["nodes"].as_array_mut().unwrap();
        nodes.iter_mut().find(|n| n["name"] == "Eye.L").unwrap()["scale"] = serde_json::json!([1.0, 1.0, 0.0]);
    });
    let (m, _) = bind(bytes, &boy_description().bindings, &[], &[]);
    assert_eq!(m.primitives.len(), 12);
    for p in &m.primitives {
        assert!(p.normal.iter().all(|n| n.is_finite()), "{}", p.node);
        assert!(p.world.inverse().is_finite(), "{}", p.node);
    }
}

#[test]
fn a_number_that_is_not_finite_makes_the_model_invalid() {
    let mut bytes = fixture("sphere.glb");
    let json = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    // Some corner or normal, whichever comes first.
    bytes[28 + json..32 + json].copy_from_slice(&f32::NAN.to_le_bytes());
    let error = ModelAsset::parse(bytes).and_then(|a| a.bind(&[], &[], &Vec::new(), &mut Vec::new())).err();
    assert_eq!(error.map(|e| e.kind), Some(ErrorKind::Invalid));
}

#[test]
fn a_model_whose_size_cannot_be_counted_is_invalid() {
    let scaled = |by: f32| {
        let bytes = edited(&fixture("sphere.glb"), |json| {
            for node in json["nodes"].as_array_mut().unwrap() {
                node["scale"] = serde_json::json!([by, by, by]);
            }
        });
        ModelAsset::parse(bytes).unwrap().bind(&[], &[], &Vec::new(), &mut Vec::new()).err().map(|e| e.kind)
    };
    assert_eq!((scaled(1e3), scaled(1e25), scaled(f32::MAX)), (None, Some(ErrorKind::Invalid), Some(ErrorKind::Invalid)));
}

#[test]
fn elements_that_lie_over_each_other_are_refused() {
    let bytes = edited(&fixture("sphere.glb"), |json| {
        for view in json["bufferViews"].as_array_mut().unwrap() {
            view["byteStride"] = 1.into();
        }
    });
    assert_eq!(ModelAsset::parse(bytes).err().map(|e| e.kind), Some(ErrorKind::Invalid));
}
