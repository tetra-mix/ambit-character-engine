"""The neutral human-v1 head, the face-shape fields, and helpers that lay flat parts on it.

Units: the head is about 2 wide. +Y is up, +Z is the front, +X is the character's left.
"""

import numpy as np
from scipy.interpolate import RectBivariateSpline, griddata

EYE = np.array([0.37, -0.24])
MOUTH_Y = -0.575
NOSE_Y = -0.415
HAT_Y = 0.52


def smooth(a, b, x):
    t = np.clip((np.asarray(x) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bell(x):
    return np.exp(-np.asarray(x) ** 2)


def head(d):
    """Map unit directions to the neutral head surface."""
    d = np.asarray(d, float)
    p = 2.12
    q = d / (np.abs(d) ** p).sum(-1, keepdims=True) ** (1 / p)
    x, y, z = np.moveaxis(q, -1, 0)
    # A soft egg: widest at the cheeks, a little narrower at the crown, a small round chin.
    x = x * (1 + 0.045 * bell((y + 0.42) / 0.42)) * (1 - 0.02 * smooth(-0.35, -1.0, y))
    z = np.where(z > 0, z * (0.95 + 0.03 * bell((y + 0.35) / 0.4)), z * 0.97 * (1 - 0.2 * smooth(-0.05, -0.95, y)))
    y = np.where(y > 0, y * 0.98, y * 0.93)
    return np.stack([x, y, z], -1)


def cube_sphere(n):
    """A sphere without poles: n x n quads on each side of a cube."""
    t = np.tan(np.linspace(-1, 1, n + 1) * np.pi / 4)
    verts, faces = [], []
    a, b = np.meshgrid(t, t, indexing="ij")
    one = np.ones_like(a)
    for axis in range(3):
        for sign in (1, -1):
            c = [None] * 3
            c[axis], c[(axis + 1) % 3], c[(axis + 2) % 3] = sign * one, a, b * sign
            base = sum(map(len, verts))
            verts.append(np.stack(c, -1).reshape(-1, 3))
            i = (np.arange(n)[:, None] * (n + 1) + np.arange(n)).ravel() + base
            quads = np.stack([i, i + n + 1, i + n + 2, i, i + n + 2, i + 1], -1)
            faces.append(quads.reshape(-1, 3))
    v = np.concatenate(verts)
    v /= np.linalg.norm(v, axis=1, keepdims=True)
    key, index = np.unique(v.round(6), axis=0, return_inverse=True)
    f = index.reshape(-1)[np.concatenate(faces)]
    return key / np.linalg.norm(key, axis=1, keepdims=True), f


def direction(az, el):
    """az: 0 is the front, 90 the character's left, 180 the back. el: 90 is the top."""
    a, e = np.radians(az), np.radians(el)
    return np.stack([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)], -1)


def on_head(az, el, lift=0.0):
    return head(direction(az, el)) * (1 + np.asarray(lift))[..., None]


def _radius_table():
    # The head map changes directions a little, so tabulate radius by true direction.
    d, _ = cube_sphere(90)
    p = head(d)
    r = np.linalg.norm(p, axis=1)
    from scipy.spatial import cKDTree

    return cKDTree(p / r[:, None]), r


_tree, _radii = _radius_table()


def head_radius(p):
    """Distance from the origin to the head surface in the direction of p."""
    u = p / np.maximum(np.linalg.norm(p, axis=-1, keepdims=True), 1e-9)
    dist, i = _tree.query(u, k=4)
    w = 1 / (dist + 1e-6)
    return (w * _radii[i]).sum(-1) / w.sum(-1)


def _front():
    d, _ = cube_sphere(80)
    p = head(d[d[:, 2] > 0.05])
    g = np.linspace(-0.98, 0.98, 141)
    x, y = np.meshgrid(g, g, indexing="ij")
    z = griddata(p[:, :2], p[:, 2], (x, y), "cubic")
    near = griddata(p[:, :2], p[:, 2], (x, y), "nearest")
    return RectBivariateSpline(g, g, np.where(np.isnan(z), near, z))


_depth = _front()


def lay(x, y, lift=0.0):
    """Points at (x, y) on the front of the head, raised along the surface normal."""
    x, y = np.broadcast_arrays(np.asarray(x, float), np.asarray(y, float))
    gx, gy = _depth.ev(x, y, dx=1), _depth.ev(x, y, dy=1)
    n = np.stack([-gx, -gy, np.ones_like(gx)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return np.stack([x, y, _depth.ev(x, y)], -1) + n * np.broadcast_to(lift, x.shape)[..., None]


# Face-shape fields -------------------------------------------------------------------
# Each field maps rest positions to displacements at weight 1. Every mesh of the family
# samples the same fields, so hair, eyes and head keep touching at any weight.


def _face_width(p):
    x, y, z = p.T
    return np.stack([0.13 * x * (1 - 0.6 * smooth(0.35, 1.0, y)), 0 * x, 0 * x], 1)


def _face_length(p):
    x, y, z = p.T
    return np.stack([0 * x, -0.17 * smooth(0.05, -0.95, y), 0 * x], 1)


def _jaw_width(p):
    x, y, z = p.T
    k = smooth(-0.15, -0.65, y) * (1 - smooth(-1.0, -1.5, y))
    return np.stack([0.16 * x * k, 0 * x, 0.05 * z * k * (z > 0)], 1)


def _chin_point(p):
    x, y, z = p.T
    k = smooth(-0.3, -0.92, y) * smooth(-0.5, 0.35, z) * (1 - smooth(1.05, 1.4, np.abs(y)))
    c = bell(x / 0.55)
    return np.stack([-0.2 * x * k, -0.1 * k * c, 0.03 * k * c], 1)


def _cheek_full(p):
    x, y, z = p.T
    k = bell((np.abs(x) - 0.72) / 0.3) * bell((y + 0.52) / 0.36) * smooth(-0.2, 0.4, z)
    return np.stack([0.085 * np.sign(x) * k, -0.02 * k, 0.05 * k], 1)


def _crown_height(p):
    x, y, z = p.T
    return np.stack([0 * x, 0.16 * smooth(0.1, 0.95, y), 0 * x], 1)


FIELDS = {
    "FaceWidth": _face_width,
    "FaceLength": _face_length,
    "JawWidth": _jaw_width,
    "ChinPoint": _chin_point,
    "CheekFull": _cheek_full,
    "CrownHeight": _crown_height,
}


def field_targets(p, threshold=0.004):
    out = {}
    for name, field in FIELDS.items():
        d = field(p)
        if np.abs(d).max() > threshold:
            out[name] = d
    return out


# Flat parts --------------------------------------------------------------------------


def fan(rings, count, base=0):
    """Faces of a disc: one centre vertex, then `rings` loops of `count` vertices."""
    i = np.arange(count)
    j = (i + 1) % count
    f = [np.stack([0 * i, 1 + i, 1 + j], 1)]
    for r in range(rings - 1):
        a, b = 1 + r * count, 1 + (r + 1) * count
        f.append(np.stack([a + i, b + i, b + j], 1))
        f.append(np.stack([a + i, b + j, a + j], 1))
    return np.concatenate(f) + base


def resample(outline, count):
    """Spread points evenly along a closed outline, counter-clockwise."""
    o = np.asarray(outline, float)
    area = np.sum(o[:, 0] * np.roll(o[:, 1], -1) - np.roll(o[:, 0], -1) * o[:, 1])
    if area < 0:
        o = o[::-1]
    c = np.vstack([o, o[:1]])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
    t = np.linspace(0, s[-1], count, endpoint=False)
    return np.stack([np.interp(t, s, c[:, k]) for k in range(2)], 1)


def patch(outline, lift, centre=None, puff=0.0, count=48, rings=7):
    """A filled outline as (xy, lift, faces). The outline must be visible from its centre."""
    o = resample(outline, count)
    c = o.mean(0) if centre is None else np.asarray(centre, float)
    t = np.linspace(0, 1, rings + 1)[1:]
    xy = np.concatenate([[c], *(c + (o - c) * k for k in t), o])
    h = np.concatenate([[lift + puff], *(np.full(count, lift + puff * np.sqrt(max(0, 1 - k**2.5))) for k in t),
                        np.full(count, -0.012)])
    return xy, h, fan(rings + 1, count)


def curve(points, count):
    """A Catmull-Rom curve through the points, evenly spaced."""
    p = np.asarray(points, float)
    if len(p) == 2:
        p = np.linspace(p[0], p[1], 4)
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for i in range(1, len(q) - 2):
        t = np.linspace(0, 1, 24, endpoint=False)[:, None]
        a, b, c, d = q[i - 1], q[i], q[i + 1], q[i + 2]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3))
    out = np.vstack([*out, p[-1:]])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))]
    t = np.linspace(0, s[-1], count)
    return np.stack([np.interp(t, s, out[:, k]) for k in range(p.shape[1])], 1)


def stroke(points, width, lift, count=28, puff=0.012, taper=(0.35, 0.35), round_ends=True):
    """A line with thickness as (xy, lift, faces). width: number or function of 0..1."""
    c = curve(points, count)
    s = np.linspace(0, 1, count)
    w = np.broadcast_to(width(s) if callable(width) else width, s.shape) / 2
    if not callable(width):
        w = w * (taper[0] + (1 - taper[0]) * smooth(0, 0.35, s)) * (taper[1] + (1 - taper[1]) * smooth(1, 0.65, s))
    tan = np.gradient(c, axis=0)
    tan /= np.maximum(np.linalg.norm(tan, axis=1, keepdims=True), 1e-9)
    if round_ends:
        a = np.linspace(0, 1, 5)[:-1]
        head_c, tail_c = c[0] - tan[0] * w[0] * np.sqrt(1 - a[:, None] ** 2), c[-1] + tan[-1] * w[-1] * np.sqrt(1 - a[::-1, None] ** 2)
        c = np.vstack([head_c, c, tail_c])
        w = np.r_[w[0] * np.maximum(a, 0.05), w, w[-1] * np.maximum(a[::-1], 0.05)]
        tan = np.vstack([np.repeat(tan[:1], 4, 0), tan, np.repeat(tan[-1:], 4, 0)])
    nrm = np.stack([-tan[:, 1], tan[:, 0]], 1)
    across = np.array([-1, -1, -0.6, 0, 0.6, 1, 1])
    height = np.array([-0.012, lift, lift + puff * 0.8, lift + puff, lift + puff * 0.8, lift, -0.012])
    n, m = len(c), len(across)
    xy = (c[:, None] + nrm[:, None] * (w[:, None] * across)[..., None]).reshape(-1, 2)
    h = np.tile(height, n)
    i = (np.arange(n - 1)[:, None] * m + np.arange(m - 1)).ravel()
    f = np.concatenate([np.stack([i, i + m, i + m + 1], 1), np.stack([i, i + m + 1, i + 1], 1)])
    return xy, h, f


def ellipse(cx, cy, rx, ry, n=48, power=2.0, turn=0.0):
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    c, s = np.cos(t), np.sin(t)
    x, y = rx * np.sign(c) * np.abs(c) ** (2 / power), ry * np.sign(s) * np.abs(s) ** (2 / power)
    a = np.radians(turn)
    return np.stack([cx + x * np.cos(a) - y * np.sin(a), cy + x * np.sin(a) + y * np.cos(a)], 1)


def star(cx, cy, r, inner=0.5, points=5, turn=90.0, n=80):
    t = np.radians(turn) + np.arange(points * 2) * np.pi / points
    k = np.where(np.arange(points * 2) % 2, r * inner, r)
    return np.stack([cx + k * np.cos(t), cy + k * np.sin(t)], 1)


def heart(cx, cy, r, n=80):
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    x = 16 * np.sin(t) ** 3
    y = 13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)
    return np.stack([cx + x * r / 16, cy + (y + 2) * r / 16], 1)
