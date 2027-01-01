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
    pub morph_face: Vec<usize>,
}

impl From<&Primitive> for PrimitiveLook {
    fn from(p: &Primitive) -> Self {
        Self {
            world: p.world,
            base_color: p.base_color,
            roughness: p.roughness,
            blend: p.blend,
            material: p.material,
            morph_face: p.morphs.iter().map(|m| m.face).collect(),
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
    /** The morph targets of the primitive that count in this picture. */
    pub morphs: [usize; MAX_MORPHS],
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

/** What a character casts on what is behind it and under it, in pixels. With an opacity of 0 there is none. */
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Shadow {
    /** Its outline, moved to the right and down, and the standard deviation of its blur. */
    pub x: f32,
    pub y: f32,
    pub blur: f32,
    pub opacity: f32,
    pub ground: Ground,
}

/** An ellipse that fades to its edge, where the character stands. */
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Ground {
    /** The middle, from the top left of the picture, and half of the size. */
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub opacity: f32,
}

/** How high a character has to be, with its height as the unit, for the ground to show the least of it. */
const FAR_UP: f32 = 0.35;

impl Ground {
    /** What is left of it while the character is off the ground, with its height as the unit. */
    pub fn under(self, lift: f32) -> Self {
        let far = (lift / FAR_UP).clamp(0.0, 1.0);
        let size = 1.0 - 0.35 * far;
        Self { w: self.w * size, h: self.h * size, opacity: self.opacity * (1.0 - 0.75 * far), ..self }
    }
}

/** One character with all it wears, in its own part of the target. */
pub struct View<M> {
    pub rect: PixelRect,
    /** Drawn behind the characters of all views. */
    pub shadow: Shadow,
    pub projection: Mat4,
    pub opaque: Vec<DrawCall<M>>,
    /** Drawn after `opaque`, in this order, without writing depth. */
    pub blended: Vec<DrawCall<M>>,
}

/**
 * The morph targets with the most weight, in their order. A picture takes `MAX_MORPHS` of them, and faces rarely mix more: a
 * character may have as many expressions as it likes. Each number below that of the targets is there once.
 */
fn heaviest(weights: impl Iterator<Item = f32>) -> ([usize; MAX_MORPHS], [f32; MAX_MORPHS]) {
    let mut all: Vec<_> = weights.enumerate().collect();
    all.sort_by(|(_, a), (_, b)| b.abs().total_cmp(&a.abs()));
    all.truncate(MAX_MORPHS);
    all.sort_by_key(|(m, _)| *m);
    let at = |i: usize| all.get(i).copied().unwrap_or_default();
    (std::array::from_fn(|i| at(i).0), std::array::from_fn(|i| at(i).1))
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
        let mut view = Self { rect, shadow: Shadow::default(), projection, opaque: Vec::new(), blended: Vec::new() };
        let mut depths = Vec::new();
        for item in items {
            for (primitive, look) in item.mesh.looks().iter().enumerate() {
                if item.hidden.get(primitive) == Some(&true) {
                    continue;
                }
                let (morphs, weights) = heaviest(look.morph_face.iter().map(|&f| item.face.map_or(0.0, |weights| weights[f])));
                let call = DrawCall {
                    mesh: item.mesh,
                    primitive,
                    matrix: item.matrix * look.world,
                    base: effective_color(look, item.materials),
                    morphs,
                    weights,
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

/** How far a body can stretch and stay in its part of the picture with all that it may wear. */
const FITS: f32 = 1.22;

/** The same picture with more around it, for one that is stretched so much that it does not fit any more. */
fn reaching_over(rect: PixelRect, o: &Ortho) -> (PixelRect, Ortho) {
    let (x, y) = (rect.w / 4, rect.h / 4);
    let (dx, dy) = ((o.right - o.left) * x as f32 / rect.w as f32, (o.top - o.bottom) * y as f32 / rect.h as f32);
    let rect = PixelRect { x: rect.x - x, y: rect.y - y, w: rect.w + 2 * x, h: rect.h + 2 * y };
    (rect, Ortho { left: o.left - dx, right: o.right + dx, bottom: o.bottom - dy, top: o.top + dy, ..*o })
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
    let (rect, o) = if state.stretched > FITS { reaching_over(rect, &o) } else { (rect, o) };
    View::new(rect, view_projection(&o, index, count), &items)
}
