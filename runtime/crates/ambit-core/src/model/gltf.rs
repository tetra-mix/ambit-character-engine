//! The part of glTF 2.0 that Ambit draws or has to refuse.

use std::collections::BTreeMap;

use glam::{Mat4, Quat, Vec3};
use serde::Deserialize;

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
        Self { base_color_factor: [1.0; 4], roughness_factor: 1.0, base_color_texture: None, metallic_roughness_texture: None }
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
