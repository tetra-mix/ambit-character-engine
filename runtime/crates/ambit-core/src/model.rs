//! Reads a GLB and gives the meshes to upload.

use std::collections::BTreeMap;
use std::sync::Arc;

use glam::{IVec3, Mat3, Mat4, Quat, Vec3, Vec4};
use serde::Deserialize;

use crate::frame::Frame;
use crate::motion::FACE_COUNT;
use crate::player::Capabilities;

pub const MAX_MODEL_BYTES: usize = 256 << 20;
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

/** The part of glTF 2.0 that Ambit draws or has to refuse. */
mod gltf {
    use super::*;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Root {
        #[serde(default)]
        pub extensions_required: Vec<String>,
        #[serde(default)]
        pub buffers: Vec<Buffer>,
        #[serde(default)]
        pub buffer_views: Vec<BufferView>,
        #[serde(default)]
        pub accessors: Vec<Accessor>,
        #[serde(default)]
        pub materials: Vec<Material>,
        #[serde(default)]
        pub meshes: Vec<Mesh>,
        #[serde(default)]
        pub nodes: Vec<Node>,
        #[serde(default)]
        pub scenes: Vec<Scene>,
        #[serde(default)]
        pub skins: Vec<serde::de::IgnoredAny>,
        #[serde(default)]
        pub scene: usize,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Buffer {
        pub byte_length: usize,
        pub uri: Option<String>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct BufferView {
        pub buffer: usize,
        #[serde(default)]
        pub byte_offset: usize,
        pub byte_length: usize,
        #[serde(default)]
        pub byte_stride: usize,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Accessor {
        pub buffer_view: Option<usize>,
        #[serde(default)]
        pub byte_offset: usize,
        pub component_type: u32,
        #[serde(default)]
        pub normalized: bool,
        pub count: usize,
        #[serde(rename = "type")]
        pub kind: String,
        pub sparse: Option<serde::de::IgnoredAny>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Material {
        pub name: Option<String>,
        #[serde(default)]
        pub pbr_metallic_roughness: Pbr,
        pub normal_texture: Option<serde::de::IgnoredAny>,
        pub occlusion_texture: Option<serde::de::IgnoredAny>,
        pub emissive_texture: Option<serde::de::IgnoredAny>,
        pub alpha_mode: Option<String>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", default)]
    pub struct Pbr {
        pub base_color_factor: [f32; 4],
        pub roughness_factor: f32,
        pub base_color_texture: Option<serde::de::IgnoredAny>,
        pub metallic_roughness_texture: Option<serde::de::IgnoredAny>,
    }

    impl Default for Pbr {
        fn default() -> Self {
            Self {
                base_color_factor: [1.0; 4],
                roughness_factor: 1.0,
                base_color_texture: None,
                metallic_roughness_texture: None,
            }
        }
    }

    #[derive(Deserialize)]
    pub struct Mesh {
        pub name: Option<String>,
        pub primitives: Vec<Primitive>,
        #[serde(default)]
        pub weights: Vec<f32>,
        /** Anything may be in here, so only target names of the right form count. */
        extras: Option<serde_json::Value>,
    }

    impl Mesh {
        pub fn target_names(&self) -> Vec<&str> {
            let names = self.extras.as_ref().and_then(|e| e.get("targetNames")?.as_array());
            names.into_iter().flatten().map(|n| n.as_str().unwrap_or_default()).collect()
        }
    }

    type Attributes = BTreeMap<String, usize>;

    #[derive(Deserialize)]
    pub struct Primitive {
        pub attributes: Attributes,
        pub indices: Option<usize>,
        pub material: Option<usize>,
        #[serde(default = "triangles")]
        pub mode: u32,
        #[serde(default)]
        pub targets: Vec<Attributes>,
    }

    pub const TRIANGLES: u32 = 4;
    fn triangles() -> u32 {
        TRIANGLES
    }

    #[derive(Deserialize)]
    pub struct Node {
        pub name: Option<String>,
        pub mesh: Option<usize>,
        pub skin: Option<usize>,
        #[serde(default)]
        pub children: Vec<usize>,
        #[serde(default)]
        pub weights: Vec<f32>,
        matrix: Option<[f32; 16]>,
        #[serde(default)]
        translation: [f32; 3],
        rotation: Option<[f32; 4]>,
        scale: Option<[f32; 3]>,
    }

    impl Node {
        pub fn local(&self) -> Mat4 {
            match &self.matrix {
                Some(m) => Mat4::from_cols_array(m),
                None => {
                    Mat4::from_translation(self.translation.into())
                        * Mat4::from_quat(self.rotation.map_or(Quat::IDENTITY, Quat::from_array))
                        * Mat4::from_scale(self.scale.map_or(Vec3::ONE, Vec3::from))
                }
            }
        }
    }

    #[derive(Deserialize)]
    pub struct Scene {
        #[serde(default)]
        pub nodes: Vec<usize>,
    }

    impl Accessor {
        pub fn component_size(&self) -> usize {
            match self.component_type {
                5120 | 5121 => 1,
                5122 | 5123 => 2,
                5125 | 5126 => 4,
                _ => 0,
            }
        }
        pub fn components(&self) -> usize {
            match self.kind.as_str() {
                "SCALAR" => 1,
                "VEC2" => 2,
                "VEC3" => 3,
                "VEC4" | "MAT2" => 4,
                "MAT3" => 9,
                "MAT4" => 16,
                _ => 0,
            }
        }
        pub fn is_float_vec3(&self) -> bool {
            self.component_type == 5126 && self.kind == "VEC3" && !self.normalized
        }
    }
}

/** Every index of the file points to something, and the nodes form trees. */
fn references_are_good(root: &gltf::Root) -> bool {
    let accessor = |i: &usize| *i < root.accessors.len();
    let mut parents = vec![0; root.nodes.len()];
    let meshes = root.meshes.iter().flat_map(|m| &m.primitives).all(|p| {
        p.attributes.values().all(accessor)
            && p.targets.iter().flat_map(|t| t.values()).all(accessor)
            && p.indices.iter().all(accessor)
            && p.material.is_none_or(|m| m < root.materials.len())
    });
    let nodes = root.nodes.iter().all(|n| {
        n.mesh.is_none_or(|m| m < root.meshes.len())
            && n.skin.is_none_or(|s| s < root.skins.len())
            && n.children.iter().all(|&c| {
                let ok = c < parents.len();
                if ok {
                    parents[c] += 1;
                }
                ok
            })
    });
    let one_parent = parents.iter().all(|&n| n < 2);
    let scenes = root.scenes.iter().flat_map(|s| &s.nodes).all(|&n| parents.get(n) == Some(&0));
    meshes
        && nodes
        && one_parent
        && scenes
        && root.accessors.iter().all(|a| a.buffer_view.is_none_or(|v| v < root.buffer_views.len()))
        && root.buffer_views.iter().all(|v| v.buffer < root.buffers.len())
        && (root.scenes.is_empty() || root.scene < root.scenes.len())
}

struct Document {
    root: gltf::Root,
    bytes: Vec<u8>,
    /** Where the binary chunk starts. */
    binary: usize,
    /** Of the scene that is shown, a parent before its children, with where they are in the scene. */
    nodes: Vec<(usize, Mat4)>,
}

/**
 * A parsed GLB. It never changes, and copies share it. One asset can be bound as often as needed, for another shape or for
 * other expressions, and each time the result is worked out from the vertices of the file.
 */
#[derive(Clone)]
pub struct ModelAsset(Arc<Document>);

fn name_of(name: &Option<String>) -> &str {
    name.as_deref().unwrap_or("(unnamed)")
}

/** Where a chunk starts, and its size. */
type Chunk = (usize, usize);

/** The JSON of a GLB, and its binary chunk. */
fn chunks(bytes: &[u8]) -> Option<(&[u8], Option<Chunk>)> {
    let word = |at: usize| Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?) as usize);
    if word(4)? != 2 || word(8)? > bytes.len() || word(16)? != 0x4E4F534A {
        return None;
    }
    let end = 20usize.checked_add(word(12)?)?;
    let json = bytes.get(20..end)?;
    if end == bytes.len() {
        return Some((json, None));
    }
    let (size, kind) = (word(end)?, word(end + 4)?);
    let binary = end + 8;
    if kind != 0x004E4942 || binary.checked_add(size)? > bytes.len() {
        return None;
    }
    Some((json, Some((binary, size))))
}

impl Document {
    fn parse(bytes: Vec<u8>) -> Result<Self, ModelError> {
        if bytes.len() > MAX_MODEL_BYTES {
            return Err(unsupported("model is larger than 256 MB"));
        }
        if bytes.len() < 12 || !bytes.starts_with(b"glTF") {
            return Err(invalid("not a GLB file"));
        }
        let unreadable = || invalid("GLB could not be parsed");
        let (json, binary) = chunks(&bytes).ok_or_else(unreadable)?;
        let root: gltf::Root = serde_json::from_slice(json).map_err(|_| unreadable())?;
        if !references_are_good(&root) {
            return Err(unreadable());
        }
        check_contents(&root)?;
        let (binary, size) = match (root.buffers.first(), binary) {
            (None, _) => (0, 0),
            (Some(b), Some((at, size))) if b.byte_length <= size => (at, b.byte_length),
            _ => return Err(invalid("GLB buffer is missing")),
        };
        let mut document = Self { root, bytes, binary, nodes: Vec::new() };
        document.check_sizes(size).ok_or_else(|| invalid("GLB failed validation"))?;
        document.collect_nodes();
        document.check_scene()?;
        Ok(document)
    }

    fn collect_nodes(&mut self) {
        let mut todo: Vec<(usize, Mat4)> =
            self.root.scenes[self.root.scene].nodes.iter().rev().map(|&n| (n, Mat4::IDENTITY)).collect();
        let mut seen = vec![false; self.root.nodes.len()];
        while let Some((n, parent)) = todo.pop() {
            if std::mem::replace(&mut seen[n], true) {
                continue;
            }
            let node = &self.root.nodes[n];
            let world = parent * node.local();
            self.nodes.push((n, world));
            todo.extend(node.children.iter().rev().map(|&c| (c, world)));
        }
    }

    /** None when something reaches past its end or does not fit together. */
    fn check_sizes(&self, buffer: usize) -> Option<()> {
        let root = &self.root;
        let check = |ok: bool| ok.then_some(());
        for v in &root.buffer_views {
            check(v.byte_offset.checked_add(v.byte_length)? <= buffer)?;
        }
        for a in &root.accessors {
            let size = a.components() * a.component_size();
            check(size > 0)?;
            if let Some(v) = a.buffer_view {
                let v = &root.buffer_views[v];
                let stride = if v.byte_stride > 0 { v.byte_stride } else { size };
                let span = a.count.checked_sub(1)?.checked_mul(stride)?.checked_add(size)?;
                check(a.byte_offset.checked_add(span)? <= v.byte_length)?;
            } else {
                // All zeros, and as large as the file likes to say.
                check(a.count <= buffer)?;
            }
        }
        for m in &root.meshes {
            let Some(first) = m.primitives.first() else { continue };
            let names = m.target_names().len();
            check(m.weights.is_empty() || m.weights.len() == first.targets.len())?;
            check(names == 0 || names == first.targets.len())?;
            for p in &m.primitives {
                check(p.targets.len() == first.targets.len())?;
                let Some(count) = p.attributes.values().next().map(|&a| root.accessors[a].count) else { continue };
                let all = p.attributes.values().chain(p.targets.iter().flat_map(|t| t.values()));
                check(all.into_iter().all(|&a| root.accessors[a].count == count))?;
                if let Some(i) = p.indices {
                    let a = &root.accessors[i];
                    check(a.kind == "SCALAR" && matches!(a.component_type, 5121 | 5123 | 5125))?;
                    check(self.indices(i).iter().all(|&i| (i as usize) < count))?;
                }
            }
        }
        for n in &root.nodes {
            let targets = n.mesh.and_then(|m| root.meshes[m].primitives.first()).map(|p| p.targets.len());
            check(n.weights.is_empty() || targets.is_none_or(|t| t == n.weights.len()))?;
        }
        Some(())
    }

    fn check_scene(&self) -> Result<(), ModelError> {
        for (n, _) in &self.nodes {
            let node = &self.root.nodes[*n];
            if node.skin.is_some() {
                return Err(unsupported("skins are not supported"));
            }
            let Some(mesh) = node.mesh.map(|m| &self.root.meshes[m]) else { continue };
            for p in &mesh.primitives {
                self.check_primitive(p, name_of(&mesh.name))?;
            }
        }
        Ok(())
    }

    fn check_primitive(&self, p: &gltf::Primitive, mesh: &str) -> Result<(), ModelError> {
        if p.mode != gltf::TRIANGLES {
            return Err(unsupported(format!("mesh {mesh} has non-triangle primitives")));
        }
        let accessor = |i: &usize| &self.root.accessors[*i];
        if let Some(c) = p.attributes.get("COLOR_0").map(accessor) {
            let known = matches!((c.component_type, c.normalized), (5126, _) | (5121 | 5123, true));
            if !known || !matches!(c.kind.as_str(), "VEC3" | "VEC4") {
                return Err(unsupported(format!("mesh {mesh} has an unsupported COLOR_0 format")));
            }
        }
        for name in ["POSITION", "NORMAL"] {
            if !p.attributes.get(name).is_some_and(|i| accessor(i).is_float_vec3()) {
                return Err(unsupported(format!("mesh {mesh} needs float VEC3 POSITION and NORMAL")));
            }
        }
        let morphs = p.targets.iter().flat_map(|t| t.iter());
        let read = p.attributes.iter().chain(morphs).filter(|(k, _)| ["POSITION", "NORMAL", "COLOR_0"].contains(&k.as_str()));
        if read.map(|(_, i)| i).chain(&p.indices).any(|i| accessor(i).sparse.is_some()) {
            return Err(unsupported("sparse accessors are not supported"));
        }
        if p.targets
            .iter()
            .flat_map(|t| t.iter())
            .any(|(k, i)| (k == "POSITION" || k == "NORMAL") && accessor(i).components() != 3)
        {
            return Err(unsupported(format!("mesh {mesh} has a morph target that is not VEC3")));
        }
        Ok(())
    }

    /** Calls `visit` with the bytes of each element, or gives false when the accessor is all zeros. */
    fn elements(&self, accessor: usize, mut visit: impl FnMut(&[u8])) -> bool {
        let a = &self.root.accessors[accessor];
        let Some(view) = a.buffer_view.map(|v| &self.root.buffer_views[v]) else { return false };
        let size = a.components() * a.component_size();
        let stride = if view.byte_stride > 0 { view.byte_stride } else { size };
        let start = self.binary + view.byte_offset + a.byte_offset;
        for i in 0..a.count {
            visit(&self.bytes[start + i * stride..][..size]);
        }
        true
    }

    fn indices(&self, accessor: usize) -> Vec<u32> {
        let a = &self.root.accessors[accessor];
        let mut out = Vec::with_capacity(a.count);
        let found = self.elements(accessor, |b| {
            out.push(match *b {
                [a] => u32::from(a),
                [a, b] => u32::from(u16::from_le_bytes([a, b])),
                [a, b, c, d] => u32::from_le_bytes([a, b, c, d]),
                _ => 0,
            });
        });
        if !found {
            out.resize(a.count, 0);
        }
        out
    }

    /** N components of each element. Those the file does not have are `rest`. */
    fn floats<const N: usize>(&self, accessor: usize, rest: f32) -> Vec<[f32; N]> {
        let a = &self.root.accessors[accessor];
        let (kind, normalized) = (a.component_type, a.normalized);
        let read = |b: &[u8]| {
            let (v, max) = match (kind, b) {
                (5120, &[a]) => (f32::from(a as i8), 127.0),
                (5121, &[a]) => (f32::from(a), 255.0),
                (5122, &[a, b]) => (f32::from(i16::from_le_bytes([a, b])), 32767.0),
                (5123, &[a, b]) => (f32::from(u16::from_le_bytes([a, b])), 65535.0),
                (5125, &[a, b, c, d]) => (u32::from_le_bytes([a, b, c, d]) as f32, u32::MAX as f32),
                (_, &[a, b, c, d]) => return f32::from_le_bytes([a, b, c, d]),
                _ => return 0.0,
            };
            if normalized { (v / max).max(-1.0) } else { v }
        };
        let mut out = Vec::with_capacity(a.count);
        let found = self.elements(accessor, |b| {
            let mut element = [rest; N];
            for (to, from) in element.iter_mut().zip(b.chunks_exact(a.component_size())) {
                *to = read(from);
            }
            out.push(element);
        });
        if !found {
            out.resize(a.count, [0.0; N]);
        }
        out
    }

    fn vectors(&self, accessor: usize) -> Vec<Vec3> {
        self.floats::<3>(accessor, 0.0).into_iter().map(Vec3::from).collect()
    }

    /** The only node with this name, or what is wrong. */
    fn node_named(&self, name: &str) -> Result<usize, &'static str> {
        let mut found = self.root.nodes.iter().enumerate().filter(|(_, n)| n.name.as_deref() == Some(name));
        match (found.next(), found.next()) {
            (Some((i, _)), None) => Ok(i),
            (None, _) => Err(" was not found"),
            _ => Err(" is not unique"),
        }
    }
    fn world_of(&self, node: usize) -> Option<Mat4> {
        self.nodes.iter().find(|(n, _)| *n == node).map(|(_, world)| *world)
    }
}

fn check_contents(root: &gltf::Root) -> Result<(), ModelError> {
    if let Some(extension) = root.extensions_required.first() {
        return Err(unsupported(format!("required extension {extension}")));
    }
    if root.buffers.len() > 1 {
        return Err(unsupported("more than one buffer"));
    }
    if let Some(uri) = root.buffers.iter().find_map(|b| b.uri.as_ref()) {
        return Err(unsupported(format!("external buffer {uri}")));
    }
    if !root.skins.is_empty() {
        return Err(unsupported("skins are not supported"));
    }
    for m in &root.materials {
        let pbr = &m.pbr_metallic_roughness;
        let textures = [
            &pbr.base_color_texture,
            &pbr.metallic_roughness_texture,
            &m.normal_texture,
            &m.occlusion_texture,
            &m.emissive_texture,
        ];
        if textures.iter().any(|t| t.is_some()) {
            return Err(unsupported(format!("material {} uses a texture", name_of(&m.name))));
        }
    }
    if root.scenes.is_empty() {
        return Err(invalid("no scene"));
    }
    Ok(())
}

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
    if morphs.len() > MAX_MORPHS {
        let message = format!("more than 4 bound morph targets on node {}", name_of(&node.name));
        return Err(ModelError { kind: ErrorKind::Config, message });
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

pub(crate) fn normal_matrix(world: &Mat4) -> Mat3 {
    Mat3::from_mat4(*world).inverse().transpose()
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

/** A coarse grid of numbers in space, which are blurred and read between the cells. */
struct Grid {
    lo: Vec3,
    cell: f32,
    dim: IVec3,
}

impl Grid {
    fn at(&self, p: IVec3) -> usize {
        ((p.z * self.dim.y + p.y) * self.dim.x + p.x) as usize
    }
    /** The eight cells around a point and how much each of them counts. */
    fn corners(&self, point: Vec3) -> [(usize, f32); 8] {
        let g = (point - self.lo) / self.cell;
        let base = g.floor().as_ivec3().clamp(IVec3::ZERO, self.dim - 2);
        let f = (g - base.as_vec3()).clamp(Vec3::ZERO, Vec3::ONE);
        std::array::from_fn(|k| {
            let k = k as i32;
            let o = IVec3::new(k & 1, (k >> 1) & 1, k >> 2);
            let t = (1.0 - f) * (IVec3::ONE - o).as_vec3() + f * o.as_vec3();
            (self.at(base + o), t.x * t.y * t.z)
        })
    }
}

/** Models are made of pieces that touch. Their normals are drawn towards those nearby, so that no seams show. */
fn smooth_normals(prims: &mut [Shaped]) {
    const CELLS: i32 = 24;
    const PASSES: usize = 3;
    const MIX: f32 = 0.85;
    let points = |s: &Shaped| {
        let world = s.primitive.world;
        s.primitive.position.iter().map(move |p| world.transform_point3(*p)).collect::<Vec<_>>()
    };
    let normals = |s: &Shaped| {
        let m = normal_matrix(&s.primitive.world);
        s.primitive.normal.iter().map(move |n| (m * *n).normalize_or_zero()).collect::<Vec<_>>()
    };
    let (mut lo, mut hi) = (Vec3::MAX, Vec3::MIN);
    for v in prims.iter().flat_map(points) {
        lo = lo.min(v);
        hi = hi.max(v);
    }
    let cell = ((hi - lo).max_element() / (CELLS - 2) as f32).max(1e-6);
    lo -= cell;
    let dim = (((hi - lo) / cell).ceil().as_ivec3() + 2).max(IVec3::splat(2));
    let grid = Grid { lo, cell, dim };
    let mut sums = vec![Vec3::ZERO; (dim.x * dim.y * dim.z) as usize];
    let mut weights = vec![0f32; sums.len()];
    for s in prims.iter() {
        for (v, n) in points(s).into_iter().zip(normals(s)) {
            for (c, k) in grid.corners(v) {
                sums[c] += k * n;
                weights[c] += k;
            }
        }
    }
    for (s, w) in sums.iter_mut().zip(&weights) {
        *s = if *w > 0.0 { *s / *w } else { Vec3::ZERO };
    }
    let mut blurred = sums.clone();
    for step in [IVec3::X, IVec3::Y, IVec3::Z].iter().cycle().take(3 * PASSES) {
        for z in 0..dim.z {
            for y in 0..dim.y {
                for x in 0..dim.x {
                    let q = IVec3::new(x, y, z);
                    let (a, b) = ((q - step).max(IVec3::ZERO), (q + step).min(dim - 1));
                    blurred[grid.at(q)] = 0.25 * sums[grid.at(a)] + 0.5 * sums[grid.at(q)] + 0.25 * sums[grid.at(b)];
                }
            }
        }
        std::mem::swap(&mut sums, &mut blurred);
    }
    for s in prims {
        let back = normal_matrix(&s.primitive.world).inverse();
        let smooth: Vec<Vec3> = points(s)
            .into_iter()
            .zip(normals(s))
            .map(|(v, n)| {
                let around: Vec3 = grid.corners(v).iter().map(|&(c, k)| k * sums[c]).sum();
                back * (n.lerp(around, MIX) + 1e-6 * n).normalize_or(Vec3::Z)
            })
            .collect();
        s.primitive.normal = smooth;
    }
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
        smooth_normals(&mut prims);
        let frame = compute_frame(&prims);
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
