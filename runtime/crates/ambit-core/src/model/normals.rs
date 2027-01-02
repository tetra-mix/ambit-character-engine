//! Normals without seams.

use glam::{IVec3, Mat3, Mat4, Vec3};

use super::Shaped;

pub fn normal_matrix(world: &Mat4) -> Mat3 {
    Mat3::from_mat4(*world).inverse().transpose()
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
pub fn smooth_normals(prims: &mut [Shaped]) {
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
