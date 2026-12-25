//! What a character looks like apart from its model: parts, colors, and where accessories go.

use glam::{Mat4, Quat, Vec3};

use crate::frame::{Extent, Frame};
use crate::model::{Binding, ModelData};
use crate::player::Capabilities;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum FollowMode {
    /** Keeps the shape of the accessory. */
    #[default]
    Rigid,
    /** Stretches along with the body. */
    Deform,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Transition {
    #[default]
    Instant,
    Pop,
    Scale,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placement {
    pub position: Vec3,
    pub rotation: Quat,
    pub scale: Vec3,
}

impl Default for Placement {
    fn default() -> Self {
        Self { position: Vec3::ZERO, rotation: Quat::IDENTITY, scale: Vec3::ONE }
    }
}

impl Placement {
    pub fn matrix(&self) -> Mat4 {
        Mat4::from_translation(self.position) * Mat4::from_quat(self.rotation) * Mat4::from_scale(self.scale)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MaterialOverride {
    /** The index in the model. */
    pub material: usize,
    pub color: Option<Vec3>,
    pub opacity: Option<f32>,
}

/** A color for every material with this name, on the character and on all its parts. */
#[derive(Clone, Debug, PartialEq)]
pub struct NamedColor {
    pub material: String,
    pub color: Option<Vec3>,
    pub opacity: Option<f32>,
}

pub fn resolve_colors(colors: &[NamedColor], materials: &[String]) -> Vec<MaterialOverride> {
    let of = |c: &NamedColor| {
        let NamedColor { color, opacity, .. } = *c;
        let name = c.material.clone();
        materials.iter().enumerate().filter(move |(_, m)| **m == name).map(move |(material, _)| MaterialOverride {
            material,
            color,
            opacity,
        })
    };
    colors.iter().flat_map(of).collect()
}

/** What changes on a part while an accessory covers a place, such as the hair under a hat. The names are those of nodes. */
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cover {
    /** One of the names in `AssetDefaults::covers`. */
    pub place: String,
    pub hide: Vec<String>,
    /** Only drawn while the place is covered. */
    pub show: Vec<String>,
}

/** What a host says about a part, next to the bytes of its GLB. */
#[derive(Clone, Debug, Default)]
pub struct PartDescription {
    pub bindings: Vec<Binding>,
    pub under: Vec<Cover>,
    /**
     * How much higher an anchor is with this part, in the units of the model. A crown lies on the hair and not on the skull.
     */
    pub raise: Vec<(String, f32)>,
}

/** What a session keeps of a part. The meshes stay with the host. */
#[derive(Clone, Debug)]
pub struct Part {
    /** A number the host picks. */
    pub id: i32,
    pub caps: Capabilities,
    /** As `ModelData::expressions`. */
    pub expressions: u32,
    /** In the frame of the character that wears it. */
    pub extent: Extent,
    pub materials: Vec<String>,
    /** The name of the node of each primitive. */
    pub nodes: Vec<String>,
    pub under: Vec<Cover>,
    pub raise: Vec<(String, f32)>,
}

impl Part {
    /** A part has the coordinates of the character, so its size is measured in the frame of that character. */
    pub fn new(id: i32, data: &ModelData, description: &PartDescription, character: &Frame) -> Self {
        Self {
            id,
            caps: data.caps,
            expressions: data.expressions,
            extent: extent_in(data, character),
            materials: data.materials.clone(),
            nodes: data.primitives.iter().map(|p| p.node.clone()).collect(),
            under: description.under.clone(),
            raise: description.raise.clone(),
        }
    }

    /** One flag for each primitive. `covered` tells whether a place is. */
    pub fn hidden(&self, covered: impl Fn(&str) -> bool) -> Vec<bool> {
        let mut hidden = vec![false; self.nodes.len()];
        for c in &self.under {
            let names = if covered(&c.place) { &c.hide } else { &c.show };
            for (h, node) in hidden.iter_mut().zip(&self.nodes) {
                *h |= names.contains(node);
            }
        }
        hidden
    }
}

/** How far a model reaches in the frame of the character. */
pub fn extent_in(data: &ModelData, character: &Frame) -> Extent {
    let (mut r2, mut top) = (0f32, character.lo.y);
    for p in &data.primitives {
        for v in &p.position {
            let v = p.world.transform_point3(*v);
            r2 = r2.max((v - character.center).length_squared());
            top = top.max(v.y);
        }
    }
    Extent { radius: r2.sqrt() / character.height, top: (top - character.center.y) / character.height }
}
