//! Takes a GLB apart, and refuses what is broken or what Ambit does not draw.

use glam::{Mat4, Vec3};

use super::{MAX_MODEL_BYTES, ModelError, gltf, invalid, unsupported};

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

pub struct Document {
    pub root: gltf::Root,
    bytes: Vec<u8>,
    /** Where the binary chunk starts. */
    binary: usize,
    /** Of the scene that is shown, a parent before its children, with where they are in the scene. */
    pub nodes: Vec<(usize, Mat4)>,
}

pub fn name_of(name: &Option<String>) -> &str {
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
    pub fn parse(bytes: Vec<u8>) -> Result<Self, ModelError> {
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
                check(stride >= size && a.byte_offset.checked_add(span)? <= v.byte_length)?;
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

    pub fn indices(&self, accessor: usize) -> Vec<u32> {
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
    pub fn floats<const N: usize>(&self, accessor: usize, rest: f32) -> Vec<[f32; N]> {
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

    pub fn vectors(&self, accessor: usize) -> Vec<Vec3> {
        self.floats::<3>(accessor, 0.0).into_iter().map(Vec3::from).collect()
    }

    /** The only node with this name, or what is wrong. */
    pub fn node_named(&self, name: &str) -> Result<usize, &'static str> {
        let mut found = self.root.nodes.iter().enumerate().filter(|(_, n)| n.name.as_deref() == Some(name));
        match (found.next(), found.next()) {
            (Some((i, _)), None) => Ok(i),
            (None, _) => Err(" was not found"),
            _ => Err(" is not unique"),
        }
    }
    pub fn world_of(&self, node: usize) -> Option<Mat4> {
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
