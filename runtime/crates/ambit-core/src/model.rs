//! Reads a GLB and gives the meshes to upload.

use std::collections::BTreeMap;
use std::sync::Arc;

use glam::{Mat3, Mat4, Quat, Vec3, Vec4};

use crate::frame::Frame;
use crate::motion::FACE_COUNT;
use crate::player::Capabilities;

mod document;
mod gltf;
mod normals;

use document::{Document, name_of};
pub(crate) use normals::normal_matrix;
use normals::smooth_normals;

pub const MAX_MODEL_BYTES: usize = 256 << 20;
/** How many morph targets of a primitive count in one picture. It may have more. */
pub const MAX_MORPHS: usize = 4;
/** The standard expressions and those a character adds. Motions only know the first `FACE_COUNT`. */
pub const MAX_EXPRESSIONS: usize = 32;

#[derive(Clone, Debug, PartialEq)]
pub struct Binding {
    /** The number of an expression: below `FACE_COUNT` a standard one, from there on one of the character's own. */
    pub face: usize,
    pub node: String,
    pub target: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AnchorSpec {
    pub name: String,
    /** Empty for the origin of the model. */
    pub node: String,
    pub position: Vec3,
    pub rotation: Quat,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Anchor {
    pub name: String,
    pub matrix: Mat4,
}

#[derive(Clone, Debug)]
pub struct Morph {
    /** As in `Binding`. */
    pub face: usize,
    pub position: Vec<Vec3>,
    pub normal: Vec<Vec3>,
}

#[derive(Clone, Debug)]
pub struct Primitive {
    pub world: Mat4,
    pub position: Vec<Vec3>,
    pub normal: Vec<Vec3>,
    /** Empty for white. */
    pub color: Vec<[f32; 4]>,
    pub index: Vec<u32>,
    pub base_color: Vec4,
    pub roughness: f32,
    pub blend: bool,
    pub material: Option<usize>,
    pub morphs: Vec<Morph>,
    /** The name of the node, or empty. */
    pub node: String,
}

/**
 * Weights for the morph targets that give a model its shape, by the name of the target. They are worked into the vertices,
 * on every node that has a target with that name. A target that an expression drives is left to the expression.
 */
pub type Shape = Vec<(String, f32)>;

#[derive(Clone, Debug, Default)]
pub struct ModelData {
    pub primitives: Vec<Primitive>,
    /** Of the model before any `Shape`, so that a character does not move or scale when its shape changes. */
    pub frame: Frame,
    pub caps: Capabilities,
    /** A bit for every expression that drives something, the standard ones included. */
    pub expressions: u32,
    pub anchors: Vec<Anchor>,
    pub materials: Vec<String>,
    /** The names of the morph targets that a `Shape` can set, each once. */
    pub targets: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ErrorKind {
    Invalid,
    Unsupported,
    Config,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ModelError {
    pub kind: ErrorKind,
    pub message: String,
}

impl std::fmt::Display for ModelError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for ModelError {}

fn invalid(message: impl Into<String>) -> ModelError {
    ModelError { kind: ErrorKind::Invalid, message: message.into() }
}
pub(crate) fn unsupported(message: impl Into<String>) -> ModelError {
    ModelError { kind: ErrorKind::Unsupported, message: message.into() }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum WarningCode {
    BindingMissing,
    AnchorMissing,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Warning {
    pub code: WarningCode,
    pub message: String,
}

/**
 * A parsed GLB. It never changes, and copies share it. One asset can be bound as often as needed, for another shape or for
 * other expressions, and each time the result is worked out from the vertices of the file.
 */
#[derive(Clone)]
pub struct ModelAsset(Arc<Document>);

/** For each node, the expression that drives each of its morph targets. */
type BoundTargets = BTreeMap<usize, BTreeMap<usize, usize>>;

fn resolve_bindings(d: &Document, bindings: &[Binding], warnings: &mut Vec<Warning>, expressions: &mut u32) -> BoundTargets {
    let mut bound = BoundTargets::new();
    for face in 0..MAX_EXPRESSIONS {
        let mut side = BoundTargets::new();
        let (mut any, mut ok) = (false, true);
        for b in bindings.iter().filter(|b| b.face == face) {
            any = true;
            let found = d.node_named(&b.node).map_err(|why| format!("node {}{why}", b.node)).and_then(|node| {
                let mesh = d.root.nodes[node].mesh.map(|m| &d.root.meshes[m]);
                let target = mesh.and_then(|m| m.target_names().iter().rposition(|n| *n == b.target));
                let target = target.ok_or_else(|| format!("morph target {} was not found on node {}", b.target, b.node))?;
                if bound.get(&node).is_some_and(|t| t.contains_key(&target)) {
                    return Err(format!("node {} is already bound to another expression", b.node));
                }
                Ok((node, target))
            });
            match found {
                Ok((node, target)) => {
                    side.entry(node).or_default().insert(target, face);
                }
                Err(message) => {
                    warnings.push(Warning { code: WarningCode::BindingMissing, message });
                    ok = false;
                }
            }
        }
        if any && ok {
            *expressions |= 1 << face;
            for (node, targets) in side {
                bound.entry(node).or_default().extend(targets);
            }
        }
    }
    bound
}

/** A primitive and how far the shape has moved each vertex, or nothing when the shape does not touch it. */
struct Shaped {
    primitive: Primitive,
    moved: Vec<Vec3>,
}

impl Shaped {
    /** Where a vertex is in the scene without the shape. */
    fn rest(&self, i: usize) -> Vec3 {
        let moved = self.moved.get(i).copied().unwrap_or(Vec3::ZERO);
        self.primitive.world.transform_point3(self.primitive.position[i] - moved)
    }
}

fn build_primitive(
    d: &Document,
    (node, world): (usize, Mat4),
    p: &gltf::Primitive,
    driven: Option<&BTreeMap<usize, usize>>,
    shape: &Shape,
    names: &mut Vec<String>,
) -> Result<Shaped, ModelError> {
    let node = &d.root.nodes[node];
    let mesh = &d.root.meshes[node.mesh.unwrap_or_default()];
    let mut position = d.vectors(p.attributes["POSITION"]);
    let mut normal = d.vectors(p.attributes["NORMAL"]);
    let count = position.len();
    let mut index = p.indices.map_or_else(|| (0..count as u32).collect(), |i| d.indices(i));
    if !index.len().is_multiple_of(3) {
        return Err(invalid(format!("mesh {} has a partial triangle", name_of(&mesh.name))));
    }

    let weights = if node.weights.is_empty() { &mesh.weights } else { &node.weights };
    let target_names = mesh.target_names();
    let mut morphs = Vec::new();
    let mut moved = Vec::new();
    for (t, target) in p.targets.iter().enumerate() {
        let (dp, dn) = (target.get("POSITION"), target.get("NORMAL"));
        if let Some(&face) = driven.and_then(|d| d.get(&t)) {
            let read = |a: Option<&usize>| a.map_or_else(|| vec![Vec3::ZERO; count], |&a| d.vectors(a));
            morphs.push(Morph { face, position: read(dp), normal: read(dn) });
            continue;
        }
        let name = target_names.get(t).copied();
        if let Some(name) = name
            && !names.iter().any(|n| n == name)
        {
            names.push(name.into());
        }
        let rest = weights.get(t).copied().unwrap_or(0.0);
        let w = shape.iter().find(|(n, _)| Some(n.as_str()) == name).map_or(rest, |(_, w)| *w);
        if w == 0.0 && rest == 0.0 {
            continue;
        }
        if let Some(&dp) = dp {
            moved.resize(if w != rest { count } else { moved.len() }, Vec3::ZERO);
            for (i, d) in d.vectors(dp).into_iter().enumerate() {
                position[i] += w * d;
                if w != rest {
                    moved[i] += (w - rest) * d;
                }
            }
        }
        if let Some(&dn) = dn {
            for (n, d) in normal.iter_mut().zip(d.vectors(dn)) {
                *n += w * d;
            }
        }
    }
    let finite = |list: &[Vec3]| list.iter().all(|v| v.is_finite());
    if !world.is_finite()
        || !finite(&position)
        || !finite(&normal)
        || !morphs.iter().all(|m| finite(&m.position) && finite(&m.normal))
    {
        return Err(invalid(format!("mesh {} has a number that is not finite", name_of(&mesh.name))));
    }
    // A mirrored node turns the front of its triangles to the back.
    if Mat3::from_mat4(world).determinant() < 0.0 {
        index.as_chunks_mut().0.iter_mut().for_each(|[_, b, c]| std::mem::swap(b, c));
    }

    let material = p.material.map(|m| &d.root.materials[m]);
    let pbr = material.map(|m| &m.pbr_metallic_roughness);
    let blend = material.is_some_and(|m| m.alpha_mode.as_deref() == Some("BLEND"));
    let mut color = p.attributes.get("COLOR_0").map_or_else(Vec::new, |&c| d.floats::<4>(c, 1.0));
    let mut base_color = pbr.map_or(Vec4::ONE, |p| p.base_color_factor.into());
    if !blend {
        // glTF ignores the alpha of an opaque material.
        base_color.w = 1.0;
        color.iter_mut().for_each(|c| c[3] = 1.0);
    }
    let primitive = Primitive {
        world,
        position,
        normal,
        color,
        index,
        base_color,
        roughness: pbr.map_or(1.0, |p| p.roughness_factor),
        blend,
        material: p.material,
        morphs,
        node: node.name.clone().unwrap_or_default(),
    };
    Ok(Shaped { primitive, moved })
}

/** Works a node that flattens its mesh into the vertices, since its matrix has no inverse for the normals. */
fn flatten(s: &mut Shaped) {
    let p = &mut s.primitive;
    if normal_matrix(&p.world).is_finite() {
        return;
    }
    let world = std::mem::replace(&mut p.world, Mat4::IDENTITY);
    let m = Mat3::from_mat4(world);
    // The same as the inverse transposed but for the length.
    let turn = Mat3::from_cols(m.y_axis.cross(m.z_axis), m.z_axis.cross(m.x_axis), m.x_axis.cross(m.y_axis));
    p.position.iter_mut().for_each(|v| *v = world.transform_point3(*v));
    p.normal.iter_mut().for_each(|n| *n = turn * *n);
    for morph in &mut p.morphs {
        morph.position.iter_mut().for_each(|v| *v = m * *v);
        morph.normal.iter_mut().for_each(|n| *n = turn * *n);
    }
    s.moved.iter_mut().for_each(|v| *v = m * *v);
}

/** Moves each anchor by the mean of what the vertices nearest to it moved, the nearer the more. */
fn follow_shape(anchors: &mut [Anchor], prims: &[Shaped]) {
    const NEAREST: usize = 8;
    for a in anchors {
        let at = a.matrix.w_axis.truncate();
        let mut nearest: Vec<(f32, Vec3)> = Vec::new();
        for s in prims {
            for i in 0..s.primitive.position.len() {
                let d2 = (s.rest(i) - at).length_squared();
                if nearest.len() == NEAREST && d2 >= nearest[NEAREST - 1].0 {
                    continue;
                }
                let delta = s.moved.get(i).map_or(Vec3::ZERO, |m| s.primitive.world.transform_vector3(*m));
                let place = nearest.partition_point(|n| n.0 <= d2);
                nearest.insert(place, (d2, delta));
                nearest.truncate(NEAREST);
            }
        }
        // An anchor on a vertex would divide by zero.
        let soft = nearest.last().map_or(0.0, |n| n.0) * 1e-3 + 1e-12;
        let weight = |d2: f32| 1.0 / (d2 + soft);
        let sum: Vec3 = nearest.iter().map(|(d2, delta)| weight(*d2) * *delta).sum();
        let total: f32 = nearest.iter().map(|(d2, _)| weight(*d2)).sum();
        a.matrix.w_axis += (sum / total).extend(0.0);
    }
}

fn compute_frame(prims: &[Shaped]) -> Frame {
    let (mut lo, mut hi) = (Vec3::MAX, Vec3::MIN);
    for s in prims {
        for &i in &s.primitive.index {
            let v = s.rest(i as usize);
            lo = lo.min(v);
            hi = hi.max(v);
        }
    }
    let center = (lo + hi) * 0.5;
    let mut r2 = 0f32;
    for s in prims {
        for i in 0..s.primitive.position.len() {
            r2 = r2.max((s.rest(i) - center).length_squared());
        }
    }
    Frame { lo, hi, center, min_y: lo.y, height: (hi.y - lo.y).max(1e-6), radius: r2.sqrt() }
}

fn resolve_anchors(d: &Document, specs: &[AnchorSpec], warnings: &mut Vec<Warning>) -> Vec<Anchor> {
    let mut out = Vec::new();
    for a in specs {
        let base = if a.node.is_empty() {
            Ok(Mat4::IDENTITY)
        } else {
            d.node_named(&a.node).and_then(|n| d.world_of(n).ok_or(" is not in the scene"))
        };
        match base {
            Ok(base) => {
                let local = Mat4::from_translation(a.position) * Mat4::from_quat(a.rotation.normalize());
                out.push(Anchor { name: a.name.clone(), matrix: base * local });
            }
            Err(why) => {
                let message = format!("anchor {}: node {}{why}", a.name, a.node);
                warnings.push(Warning { code: WarningCode::AnchorMissing, message });
            }
        }
    }
    out
}

impl ModelAsset {
    pub fn parse(bytes: Vec<u8>) -> Result<Self, ModelError> {
        Document::parse(bytes).map(|d| Self(Arc::new(d)))
    }

    /** Gives the meshes to upload. With a shape, the anchors move along with the surface near them. */
    pub fn bind(
        &self,
        bindings: &[Binding],
        anchors: &[AnchorSpec],
        shape: &Shape,
        warnings: &mut Vec<Warning>,
    ) -> Result<ModelData, ModelError> {
        let d = &*self.0;
        let mut expressions = 0;
        let mut targets = Vec::new();
        let bound = resolve_bindings(d, bindings, warnings, &mut expressions);
        let mut prims = Vec::new();
        for &(node, world) in &d.nodes {
            let Some(mesh) = d.root.nodes[node].mesh else { continue };
            for p in &d.root.meshes[mesh].primitives {
                let mut shaped = build_primitive(d, (node, world), p, bound.get(&node), shape, &mut targets)?;
                flatten(&mut shaped);
                if !shaped.primitive.index.is_empty() {
                    prims.push(shaped);
                }
            }
        }
        if prims.is_empty() {
            return Err(invalid("scene has no triangles"));
        }
        for (&node, faces) in &bound {
            if d.world_of(node).is_some() {
                continue;
            }
            for face in faces.values() {
                if expressions & (1 << face) != 0 {
                    let message = format!("node {} is not in the scene", name_of(&d.root.nodes[node].name));
                    warnings.push(Warning { code: WarningCode::BindingMissing, message });
                }
                expressions &= !(1 << face);
            }
        }
        let frame = compute_frame(&prims);
        if !frame.center.is_finite() || !frame.radius.is_finite() {
            return Err(invalid("the model is too large"));
        }
        smooth_normals(&mut prims);
        let mut anchors = resolve_anchors(d, anchors, warnings);
        if prims.iter().any(|s| !s.moved.is_empty()) {
            follow_shape(&mut anchors, &prims);
        }
        Ok(ModelData {
            primitives: prims.into_iter().map(|s| s.primitive).collect(),
            frame,
            caps: std::array::from_fn::<_, FACE_COUNT, _>(|f| expressions & (1 << f) != 0),
            expressions,
            anchors,
            materials: d.root.materials.iter().map(|m| m.name.clone().unwrap_or_default()).collect(),
            targets,
        })
    }
}
