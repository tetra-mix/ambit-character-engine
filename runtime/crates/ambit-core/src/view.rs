//! From the state of characters to a list of primitives to draw, in order. Nothing here talks to a GPU.

use glam::camera::rh::proj::directx::orthographic;
use glam::{Mat4, Vec3, Vec4};

use crate::appearance::MaterialOverride;
use crate::frame::{Ortho, framing};
use crate::model::{MAX_EXPRESSIONS, MAX_MORPHS, Primitive};
use crate::session::CharacterState;

/** What a primitive looks like, without its vertices. */
#[derive(Clone, Debug, PartialEq)]
pub struct PrimitiveLook {
    pub world: Mat4,
    pub base_color: Vec4,
    pub roughness: f32,
    pub blend: bool,
    pub material: Option<usize>,
    /** The expression that drives each morph target. */
    pub morph_face: [Option<usize>; MAX_MORPHS],
}

impl From<&Primitive> for PrimitiveLook {
    fn from(p: &Primitive) -> Self {
        Self {
            world: p.world,
            base_color: p.base_color,
            roughness: p.roughness,
            blend: p.blend,
            material: p.material,
            morph_face: std::array::from_fn(|m| p.morphs.get(m).map(|m| m.face)),
        }
    }
}

/** A mesh that a renderer has. */
pub trait MeshRef: Copy {
    fn looks(&self) -> &[PrimitiveLook];
}

/** One mesh to draw. */
pub struct DrawItem<'a, M> {
    pub mesh: M,
    pub matrix: Mat4,
    pub face: Option<&'a [f32; MAX_EXPRESSIONS]>,
    pub materials: &'a [MaterialOverride],
    /** A flag for each primitive that is left out, or nothing to draw them all. */
    pub hidden: &'a [bool],
}

pub struct DrawCall<M> {
    pub mesh: M,
    pub primitive: usize,
    pub matrix: Mat4,
    pub base: Vec4,
    pub weights: [f32; MAX_MORPHS],
    pub roughness: f32,
}

/** In pixels from the top left. */
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PixelRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/** One character with all it wears, in its own part of the target. */
pub struct View<M> {
    pub rect: PixelRect,
    pub projection: Mat4,
    pub opaque: Vec<DrawCall<M>>,
    /** Drawn after `opaque`, in this order, without writing depth. */
    pub blended: Vec<DrawCall<M>>,
}

fn effective_color(look: &PrimitiveLook, materials: &[MaterialOverride]) -> Vec4 {
    let mut c = look.base_color;
    for o in materials.iter().filter(|o| Some(o.material) == look.material) {
        if let Some(color) = o.color {
            c = color.extend(c.w);
        }
        c.w = o.opacity.unwrap_or(c.w);
    }
    c
}

/**
 * The projection of the view `index` of `count`, to a depth from 0 to 1. Each view gets a part of the depth range of its
 * own, and a later one is in front, so that characters that overlap do not cut into each other.
 */
pub fn view_projection(o: &Ortho, index: usize, count: usize) -> Mat4 {
    let scale = 1.0 / count as f32;
    let offset = (count - 1 - index) as f32 * scale;
    let depth = Mat4::from_translation(Vec3::new(0.0, 0.0, offset)) * Mat4::from_scale(Vec3::new(1.0, 1.0, scale));
    depth * orthographic(o.left, o.right, o.bottom, o.top, o.near, o.far)
}

impl<M: MeshRef> View<M> {
    pub fn new(rect: PixelRect, projection: Mat4, items: &[DrawItem<M>]) -> Self {
        let mut view = Self { rect, projection, opaque: Vec::new(), blended: Vec::new() };
        let mut depths = Vec::new();
        for item in items {
            for (primitive, look) in item.mesh.looks().iter().enumerate() {
                if item.hidden.get(primitive) == Some(&true) {
                    continue;
                }
                let weight = |face: Option<usize>| item.face.zip(face).map_or(0.0, |(weights, f)| weights[f]);
                let call = DrawCall {
                    mesh: item.mesh,
                    primitive,
                    matrix: item.matrix * look.world,
                    base: effective_color(look, item.materials),
                    weights: look.morph_face.map(weight),
                    roughness: look.roughness,
                };
                if look.blend || call.base.w < 1.0 {
                    depths.push((item.matrix.w_axis.z, call));
                } else {
                    view.opaque.push(call);
                }
            }
        }
        depths.sort_by(|a, b| a.0.total_cmp(&b.0));
        view.blended = depths.into_iter().map(|(_, call)| call).collect();
        view
    }
}

/** How the host looks at a character. It is not part of the pose: the character turns and the light stays. */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    pub orbit: Mat4,
    pub zoom: f32,
}

impl Default for Camera {
    fn default() -> Self {
        Self { orbit: Mat4::IDENTITY, zoom: 1.0 }
    }
}

/**
 * One character in its part of the picture, the `index`th of `count`. `part` and `item` find the meshes. What has none is
 * left out.
 */
pub fn character_view<M: MeshRef>(
    state: &CharacterState,
    rect: PixelRect,
    (index, count): (usize, usize),
    camera: &Camera,
    body: M,
    part: impl Fn(i32) -> Option<M>,
    item: impl Fn(i32) -> Option<M>,
) -> View<M> {
    let root = camera.orbit * state.root;
    let face = Some(&state.face);
    let mut items = vec![DrawItem { mesh: body, matrix: root, face, materials: &state.materials, hidden: &[] }];
    items.extend(
        state.parts.iter().filter_map(|p| {
            Some(DrawItem { mesh: part(p.part)?, matrix: root, face, materials: &p.materials, hidden: &p.hidden })
        }),
    );
    items.extend(state.items.iter().filter_map(|i| {
        let matrix = camera.orbit * i.matrix;
        Some(DrawItem { mesh: item(i.asset)?, matrix, face: None, materials: &i.materials, hidden: &[] })
    }));
    let mut o = framing(&state.extent, state.jump_height, rect.w as f32 / rect.h as f32);
    for edge in [&mut o.left, &mut o.right, &mut o.bottom, &mut o.top] {
        *edge /= camera.zoom;
    }
    View::new(rect, view_projection(&o, index, count), &items)
}
