"""Hair as clay: tapered locks blended over a scalp cap, meshed, simplified and shaded.

Every style is a list of locks. A lock is a path over the head with a width and a thickness.
"""

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes

import shape
from shape import smooth

CELL = 0.024
BLEND = 0.016


def union(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


class Hair:
    def __init__(self, lift=0.1, seed=1):
        self.lift, self.locks, self.cap_line, self.rng = lift, [], None, np.random.default_rng(seed)
        self.balls = []

    def cap(self, front=42, side=2, back=-38, temple=None):
        """Cover the scalp above a hairline given as elevations at the front, sides and back."""
        temple = (front + side) / 2 - 2 if temple is None else temple
        az = np.array([-180, -135, -90, -50, 0, 50, 90, 135, 180.0])
        el = np.array([back, (back + side) / 2 - 4, side, temple, front, temple, side, (back + side) / 2 - 4, back])
        self.cap_line = CubicSpline(az, np.r_[el[:-1], el[0]], bc_type="periodic")
        return self

    def lock(self, path, width, thick, root=0.55, tip=0.05, belly=0.42, power=2.6):
        """path: (n, 3) points. width and thick are the full size at the widest place."""
        n = 34
        c = shape.curve(path, n)
        # Neighbours sit at different heights, so that the edges between them stay visible.
        step = (0.022, -0.012, 0.008, -0.02)[len(self.locks) % 4]
        c = c * (1 + step * smooth(0, 0.3, np.linspace(0, 1, n)))[:, None]
        width, thick = width * 0.9, thick * 1.3
        t = np.linspace(0, 1, n)
        k = np.where(t < belly, root + (1 - root) * smooth(0, belly, t), tip + (1 - tip) * (1 - ((t - belly) / (1 - belly)).clip(0) ** power))
        self.locks.append((c, width / 2 * k, np.maximum(thick / 2 * (0.35 + 0.65 * k), 0.012)))
        return self

    def strand(self, az, el, width, thick, lift=(0.06, 0.12, 0.07), swing=0.0, **more):
        """A lock over the head from (az[0], el[0]) to (az[1], el[1]); swing bows it sideways."""
        t = np.linspace(0, 1, 7)
        a = az[0] + (az[1] - az[0]) * t + swing * np.sin(np.pi * t)
        e = el[0] + (el[1] - el[0]) * t
        up = np.interp(t, np.linspace(0, 1, len(lift)), lift) + 0.05 * smooth(45, 85, e)
        return self.lock(shape.on_head(a, e, up), width, thick, **more)

    def ball(self, centre, size):
        self.balls.append((np.asarray(centre, float), np.asarray(size, float)))
        return self

    def both(self, draw):
        """Draw twice, mirrored. draw(sign)."""
        draw(1)
        draw(-1)
        return self

    def jitter(self, amount):
        return self.rng.uniform(-amount, amount)

    # Reusable groups ---------------------------------------------------------------

    def ring(self, azs, crown, hem, width, thick, lift=(0.05, 0.14, 0.08), mess=3.0, sweep=0, turn=0):
        """Locks that fall from the crown to a hem. hem: elevation as a function of azimuth."""
        for az in azs:
            end = az + self.jitter(mess) + sweep
            self.strand((narrow(az, 0.1) + turn, end), (crown, hem(az) + self.jitter(mess)), width, thick,
                        lift, swing=self.jitter(mess * 1.5))
        return self

    def distance(self, p):
        d = np.full(len(p), 9.0)
        r = np.linalg.norm(p, axis=1)
        if self.cap_line is not None:
            near = r < 1.6
            q = p[near]
            u = q / np.maximum(r[near, None], 1e-6)
            el = np.degrees(np.arcsin(np.clip(u[:, 1], -1, 1)))
            shell = (r[near] - shape.head_radius(q) * (1 + self.lift * (1 + 0.45 * smooth(35, 90, el)))) * 0.85
            az = np.degrees(np.arctan2(u[:, 0], u[:, 2]))
            cut = np.radians(self.cap_line(az) - el) * r[near]
            d[near] = -union(-shell, -cut, 0.07)
        for c, s in self.balls:
            q = (p - c) / s
            k = np.linalg.norm(q, axis=1)
            d = union(d, (k - 1) * s.min(), BLEND)
        for c, w, h in self.locks:
            reach = max(w.max(), h.max()) + 0.12
            box = np.flatnonzero(np.all((p > c.min(0) - reach) & (p < c.max(0) + reach), axis=1))
            q = p[box]
            dist, i = cKDTree(c).query(q, distance_upper_bound=reach)
            ok = np.isfinite(dist)
            box, q, i = box[ok], q[ok], i[ok]
            tan = np.gradient(c, axis=0)
            tan /= np.linalg.norm(tan, axis=1, keepdims=True)
            out = c * [1, 0.75, 1]
            out = out - (out * tan).sum(1, keepdims=True) * tan
            out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)
            side = np.cross(tan, out)
            v = q - c[i]
            along = (v * tan[i]).sum(1)
            # Interpolate the size and the centre between samples to avoid steps.
            j = np.clip(i + np.sign(along).astype(int), 0, len(c) - 1)
            gap = np.maximum(np.linalg.norm(c[j] - c[i], axis=1), 1e-6)
            m = np.where(j == i, 0, np.clip(np.abs(along) / gap, 0, 1))
            v = v - (c[j] - c[i]) * m[:, None]
            ww, hh = w[i] * (1 - m) + w[j] * m, h[i] * (1 - m) + h[j] * m
            a, b, t = (v * side[i]).sum(1), (v * out[i]).sum(1), (v * tan[i]).sum(1)
            ww = np.maximum(ww, 0.012)
            k = np.sqrt((a / ww) ** 2 + (b / hh) ** 2 + (t / np.minimum(ww, hh)) ** 2)
            grad = np.sqrt((a / ww**2) ** 2 + (b / hh**2) ** 2 + (t / np.minimum(ww, hh) ** 2) ** 2)
            dd = k * (k - 1) / np.maximum(grad, 1e-6)
            d[box] = union(d[box], np.where(k < 1e-3, -hh, dd), BLEND)
        return d

    def mesh(self, triangles=15000):
        import fast_simplification
        import trimesh

        pts = [np.array([[-1.25, -1.0, -1.25], [1.25, 1.2, 1.25]])]
        pts += [np.array([c.min(0) - max(w.max(), h.max()), c.max(0) + max(w.max(), h.max())]) for c, w, h in self.locks]
        pts += [np.array([c - s, c + s]) for c, s in self.balls]
        lo, hi = np.min([p[0] for p in pts], 0) - 0.08, np.max([p[1] for p in pts], 0) + 0.08
        n = np.ceil((hi - lo) / CELL).astype(int) + 1
        axes = [lo[k] + np.arange(n[k]) * CELL for k in range(3)]
        g = np.stack(np.meshgrid(*axes, indexing="ij"), -1).reshape(-1, 3)
        r = np.linalg.norm(g, axis=1)
        d = np.full(len(g), 1.0)
        keep = r > 0.62
        d[keep] = self.distance(g[keep])
        d[~keep] = -0.3
        v, f, _, _ = marching_cubes(d.reshape(n), 0, spacing=(CELL,) * 3)
        m = trimesh.Trimesh(v + lo, f[:, ::-1] if _inward(v + lo, f) else f, process=True)
        parts = m.split(only_watertight=False)
        m = trimesh.util.concatenate([q for q in parts if len(q.faces) > 150])
        trimesh.smoothing.filter_taubin(m, iterations=4)
        # Nobody sees what is inside the head.
        depth = np.linalg.norm(m.vertices, axis=1) / shape.head_radius(m.vertices)
        m.update_faces((depth[m.faces] > 0.93).any(1))
        m.remove_unreferenced_vertices()
        v, f = fast_simplification.simplify(m.vertices.astype("f4"), m.faces.astype("i4"), target_count=min(triangles, len(m.faces) - 1), agg=4)
        return v.astype(float), f


def _inward(v, f):
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    return np.einsum("ij,ij->i", a, np.cross(b, c)).sum() < 0


def relief(v, n, f):
    """How much each point faces away from its surroundings, 0..1.

    The engine smooths normals strongly, so the edges between locks are painted in here.
    """
    broad = np.stack([blur(n[:, k], f, 26) for k in range(3)], 1)
    broad /= np.maximum(np.linalg.norm(broad, axis=1, keepdims=True), 1e-6)
    return np.clip(1 - (n * broad).sum(1), 0, 1)


def occlusion(v, n, f, samples=128, reach=0.9, floor=None):
    """Share of the sky blocked by the hair itself and the head, 0..1."""
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene

    scene = EmbreeScene()
    TriangleMesh(scene, v.astype("f4"), f.astype("i4"))
    if floor is not None:
        TriangleMesh(scene, floor[0].astype("f4"), floor[1].astype("i4"))
    start = (v + 0.01 * n).astype("f4")
    blocked = np.zeros(len(v))
    for i in range(samples):
        h = (i + 0.5) * 2 / samples - 1
        r = np.sqrt(1 - h * h)
        d = np.array([r * np.cos(2.399963 * i), h, r * np.sin(2.399963 * i)], "f4")
        w = n @ d
        on = np.flatnonzero(w > 0)
        hit = scene.run(start[on], np.tile(d, (len(on), 1)), query="DISTANCE")
        blocked[on] += w[on] * np.clip(1 - hit / reach, 0, 1)
    return np.clip(blocked * 4 / samples, 0, 1)


def blur(values, f, passes=2):
    a, b = f.ravel(), np.roll(f, 1, 1).ravel()
    count = np.maximum(np.bincount(a, minlength=len(values)), 1)
    for _ in range(passes):
        values = 0.45 * values + 0.55 * np.bincount(a, values[b], len(values)) / count
    return values


# Styles --------------------------------------------------------------------------------

FRONT = lambda n, half=62: np.linspace(-half, half, n)
AROUND = lambda n, start=72: np.linspace(start, 360 - start, n)
wrap = lambda az: (az + 180) % 360 - 180


def narrow(az, k):
    """Bring the root of a lock towards the parting, but not across the back."""
    return az * (1 - k * (1 - smooth(100, 175, abs(az))))


def back(h, hem, n=9, width=0.5, thick=0.2, start=70, mess=3, crown=82, lift=(0.05, 0.15, 0.08), layer=None):
    """Rows of locks around the sides and the back."""
    azs = [wrap(a) for a in AROUND(n, start)]
    if layer is not None:
        inner = [wrap(a) for a in AROUND(n + 1, start + 4)]
        h.ring(inner, crown, hem, width, thick * 0.8, tuple(x - 0.03 for x in lift), mess)
        h.ring(azs, crown + 6, lambda az: hem(az) + layer, width, thick, tuple(x + 0.02 for x in lift), mess)
    else:
        h.ring(azs, crown, hem, width, thick, lift, mess)
    return h


def hem(side, rear):
    """Elevation of the hem: side at the ears, rear at the nape."""
    return lambda az: side + (rear - side) * smooth(80, 150, abs(az))


def short():
    h = Hair(0.1, 3).cap(46, 6, -42)
    back(h, hem(-8, -46), 9, 0.46, layer=24, mess=5)
    for a0, a1, e, w, s in [(-8, -58, 8, 0.4, -6), (-4, -34, 12, 0.36, -4), (4, -10, 9, 0.36, -5), (10, 16, 11, 0.34, 4), (16, 40, 10, 0.38, 6), (20, 64, 4, 0.4, 8)]:
        h.strand((a0, a1), (84, e), w * 1.15, 0.2, (0.06, 0.18, 0.09), s)
    return h


def side_part():
    h = Hair(0.1, 5).cap(48, 4, -42)
    back(h, hem(-10, -44), 9, 0.5, layer=22, mess=2)
    for a1, e, s in [(-64, 0, -10), (-42, 10, -14), (-20, 16, -14), (2, 20, -10)]:
        h.strand((34, a1), (66, e), 0.4, 0.2, (0.07, 0.2, 0.1), s)
    for a1, e in [(48, 22), (68, 4)]:
        h.strand((36, a1), (66, e), 0.36, 0.17, (0.07, 0.15, 0.09), 6)
    return h


def center_part():
    h = Hair(0.1, 7).cap(56, 2, -40)
    back(h, hem(-12, -44), 9, 0.52, layer=20, mess=2)

    def half(s):
        for a1, e, sw in [(24, 24, 10), (40, 10, 12), (56, -2, 10), (72, -10, 6)]:
            h.strand((3 * s, a1 * s), (74, e), 0.36, 0.19, (0.06, 0.2, 0.1), sw * s)

    return h.both(half)


def mushroom():
    h = Hair(0.13, 9).cap(20, -2, -34, temple=8)
    h.ring(FRONT(9, 72), 80, lambda az: 12 - 6 * smooth(20, 70, abs(az)), 0.36, 0.2, (0.05, 0.17, 0.12), 1)
    return back(h, hem(-8, -34), 11, 0.46, 0.2, 78, 1, 80, (0.05, 0.19, 0.14))


def buzz():
    h = Hair(0.045, 1).cap(44, 4, -36)
    return h


def spiky():
    h = Hair(0.1, 11).cap(46, 6, -38)
    for az, el, out in [(0, 62, 0.34), (-40, 58, 0.36), (40, 58, 0.36), (-80, 42, 0.36), (80, 42, 0.36), (-120, 40, 0.38), (120, 40, 0.38), (180, 46, 0.4), (-150, 12, 0.3), (150, 12, 0.3), (180, 6, 0.3), (-100, 10, 0.26), (100, 10, 0.26), (-60, 80, 0.4), (120, 80, 0.4), (-125, -14, 0.2), (125, -14, 0.2), (165, -22, 0.2), (-165, -22, 0.2)]:
        a, e = az + h.jitter(6), el + h.jitter(4)
        base = shape.on_head(a, e + (14 if e < 70 else 0), 0.0)
        end = shape.on_head(a + h.jitter(8), e - 2, out + 0.14)
        middle = (base + end) / 2 + [0, 0.05, 0]
        h.lock([base, middle, end], 0.62, 0.36, root=1.0, tip=0.02, belly=0.05, power=1.15)
    for a0, a1, e, s in [(-14, -52, 12, -6), (-6, -24, 14, -4), (4, 4, 10, 3), (12, 32, 14, 4), (18, 58, 10, 6)]:
        h.strand((a0, a1), (66, e), 0.32, 0.18, (0.08, 0.2, 0.12), s)
    return h


def swept_back():
    h = Hair(0.085, 13).cap(42, 5, -44)
    for i, a in enumerate(np.linspace(-50, 50, 7)):
        start, over = shape.on_head(a, 38 - abs(a) * 0.2, -0.05), shape.on_head(a * 0.95, 62 - abs(a) * 0.2, 0.13)
        crown = shape.on_head(a * 0.9, 84, 0.11)
        rear = shape.on_head(180 - a * 0.7, 42, 0.13)
        h.lock([start, over, crown, rear], 0.36, 0.2, root=0.4)
    for s in (1, -1):
        for e0, e1 in [(34, 6), (20, -10), (6, -26)]:
            h.strand((74 * s, 158 * s), (e0, e1), 0.28, 0.09, (-0.06, 0.085, 0.08), root=0.2)
    return back(h, hem(-24, -48), 5, 0.46, 0.14, 138, 3, 40, (0.05, 0.1, 0.07))


def curly():
    h = Hair(0.12, 17).cap(40, 0, -40)
    k = 150
    for i in range(k):
        y = 1 - 2 * (i + 0.5) / k
        el, az = np.degrees(np.arcsin(y)), wrap(i * 137.508)
        low = 24 if abs(az) < 45 else 24 - (abs(az) - 45) * 0.75 if abs(az) < 80 else -4 - 36 * smooth(90, 150, abs(az))
        if el < low:
            continue
        r = 0.15 + h.jitter(0.025)
        h.ball(shape.on_head(az + h.jitter(4), el + h.jitter(3), 0.13), (r, r, r))
    return h


def afro():
    h = Hair(0.12, 19).cap(40, 0, -30)
    k = 330
    for i in range(k):
        y = 1 - 2 * (i + 0.5) / k
        el, az = np.degrees(np.arcsin(y)), wrap(i * 137.508)
        low = 36 if abs(az) < 50 else 36 - (abs(az) - 50) * 0.9 if abs(az) < 90 else 0 - 36 * smooth(90, 140, abs(az))
        if el < low:
            continue
        r = 0.125 + h.jitter(0.015)
        h.ball(shape.on_head(az, el, 0.36), (r, r, r))
        if i % 2 == 0:
            h.ball(shape.on_head(az, el, 0.17), (0.2, 0.2, 0.2))
    return h


def drop(h, az, top, end, width, thick, wave=0.0, waves=2.0, out=0.1, flare=0.0, crown=70, pull=0.0, tip=0.12):
    """A long lock: over the head down to elevation `top`, then straight down to y = end."""
    a = np.radians(az)
    e = np.linspace(crown, top, 6)
    path = [shape.on_head(narrow(az, 0.1 * (1 - i / 5)), x, out * (0.5 + 0.5 * i / 5)) for i, x in enumerate(e)]
    last = path[-1]
    flat = np.array([np.sin(a), 0, np.cos(a)])
    side = np.array([np.cos(a), 0, -np.sin(a)])
    for t in np.linspace(0, 1, 9)[1:]:
        q = last * [1, 0, 1] * (1 - pull * smooth(0, 0.6, t)) + flat * flare * t**1.5 + [0, last[1] + (end - last[1]) * t, 0]
        path.append(q + side * wave * np.sin(waves * 2 * np.pi * t) * smooth(0, 0.3, t))
    return h.lock(path, width, thick, tip=tip, belly=0.55)


def bangs(h, n=7, half=52, end=12, width=0.32, lift=(0.05, 0.16, 0.1), mess=2, crown=76, curve=0):
    return h.ring(FRONT(n, half), crown, lambda az: end - curve * (abs(az) / half) ** 2, width, 0.18, lift, mess)


def bob():
    h = Hair(0.12, 21).cap(44, 0, -36)
    for az in AROUND(13, 66):
        drop(h, wrap(az), -8, -0.74, 0.56, 0.26, out=0.17, pull=0.12, tip=0.75)
    for a1, e, s in [(-56, 4, -8), (-34, 12, -10), (-12, 16, -8)]:
        h.strand((18, a1), (72, e), 0.38, 0.18, (0.06, 0.19, 0.11), s)
    for a1, e in [(34, 16), (56, 4)]:
        h.strand((20, a1), (72, e), 0.36, 0.18, (0.06, 0.18, 0.12), 5)
    return h


def blunt_bob():
    h = Hair(0.12, 23).cap(24, 0, -36, temple=10)
    for az in AROUND(15, 60):
        drop(h, wrap(az), -8, -0.62, 0.52, 0.26, out=0.17, tip=0.9)
    for az in FRONT(8, 50):
        h.strand((az * 0.9, az), (78, 9), 0.34, 0.18, (0.05, 0.17, 0.12), tip=0.8)
    return h


def flip():
    h = Hair(0.11, 25).cap(46, 0, -38)
    for az in AROUND(15, 70):
        a = wrap(az)
        path = [shape.on_head(narrow(a, 0.05), e, l) for e, l in [(70, 0.06), (45, 0.14), (18, 0.17), (-8, 0.14)]]
        flat = shape.direction(a, 0)
        path += [path[-1] * [0.97, 0, 0.97] + [0, -0.52, 0], path[-1] * [1, 0, 1] + flat * 0.12 + [0, -0.76, 0], path[-1] * [1, 0, 1] + flat * 0.3 + [0, -0.7, 0]]
        h.lock(path, 0.46, 0.23, tip=0.1, belly=0.55)
    for a1, e, s in [(-60, 0, -10), (-36, 12, -12), (-10, 18, -10)]:
        h.strand((26, a1), (70, e), 0.4, 0.19, (0.06, 0.2, 0.11), s)
    return h.strand((28, 56), (70, 6), 0.4, 0.18, (0.06, 0.17, 0.12), 6)


def long_straight():
    h = Hair(0.11, 27).cap(24, 0, -36, temple=10)
    for az in AROUND(13, 80):
        drop(h, wrap(az), -10, -1.5, 0.52, 0.24, out=0.15, pull=0.1, tip=0.7)

    def side(s):
        drop(h, 62 * s, 0, -0.62, 0.3, 0.17, out=0.15, tip=0.85)

    h.both(side)
    for az in FRONT(7, 44):
        h.strand((az * 0.9, az), (78, 10), 0.34, 0.18, (0.05, 0.16, 0.11), tip=0.75)
    return h


def long_wavy():
    h = Hair(0.12, 29).cap(54, 2, -36)
    for i, az in enumerate(AROUND(15, 72)):
        drop(h, wrap(az), -5, -1.4 + h.jitter(0.08), 0.5, 0.28, wave=0.07 * (-1) ** i, waves=1.6, out=0.17, flare=0.08, tip=0.15)

    def half(s):
        for a1, e, sw in [(24, 32, 8), (44, 14, 12), (62, 0, 10)]:
            h.strand((4 * s, a1 * s), (74, e), 0.38, 0.2, (0.06, 0.2, 0.12), sw * s)
        drop(h, 66 * s, 4, -1.05, 0.34, 0.24, wave=0.06 * s, waves=1.5, out=0.16, flare=0.08)

    return h.both(half)


def gathered(h, tie, n=7, front=40):
    """Hair pulled over the scalp towards a tie at (az, el)."""
    target = shape.on_head(*tie, 0.12)
    for az in AROUND(n * 2, front):
        a = wrap(az)
        for e in (30 if abs(a) < 70 else -2, -26):
            if (e == -26 and abs(a) < 110) or abs(wrap(a - tie[0])) > 150 and e < 0:
                continue
            p = shape.on_head(a, e, 0.07)
            m = p * 0.5 + target * 0.5
            m = m / np.linalg.norm(m) * shape.head_radius(m[None])[0] * 1.13
            h.lock([p, (p + m) / 2 / np.linalg.norm((p + m) / 2) * shape.head_radius(((p + m) / 2)[None])[0] * 1.11, m, target], 0.32, 0.1, root=0.7, tip=0.5)
    return target


def twin_tails():
    h = Hair(0.09, 31).cap(44, 2, -42)

    def tail(s):
        base = shape.on_head(100 * s, 26, 0.12)
        for a in (-14, 14, 0):
            h.lock([shape.on_head((100 + a * 3) * s, 60, 0.06), shape.on_head((100 + a) * s, 44, 0.12), base], 0.34, 0.14, root=0.8, tip=0.6)
        for dz, w, end in [(0, 0.44, -1.25), (0.13, 0.32, -1.05), (-0.13, 0.32, -1.08)]:
            h.lock([base, base + [0.2 * s, 0.05, dz * 0.6], base + [0.36 * s, -0.25, dz], [s * 1.42, -0.55, base[2] + dz * 1.2], [s * 1.3, end, base[2] + dz * 0.6]],
                   w, 0.34, root=0.5, tip=0.08, belly=0.5)
        h.ball(base + [0.07 * s, 0.01, 0], (0.1, 0.12, 0.12))

    h.both(tail)
    for az in [wrap(a) for a in AROUND(7, 125)]:
        s = 1 if az > 0 else -1
        h.lock([shape.on_head(az, -28, 0.05), shape.on_head(az - 14 * s, 0, 0.11), shape.on_head(100 * s, 24, 0.1)], 0.34, 0.13, root=0.7, tip=0.5)
    bangs(h, 6, 48, 11, 0.36)
    return h.both(lambda s: drop(h, 62 * s, 2, -0.5, 0.22, 0.14, out=0.13))


def ponytail():
    h = Hair(0.09, 33).cap(46, 2, -42)
    t = gathered(h, (180, 38), 8, 84)
    for dx, w, end in [(0, 0.66, -1.35), (0.2, 0.46, -1.1), (-0.2, 0.46, -1.13)]:
        h.lock([t, t + [dx * 0.5, 0.16, -0.18], t + [dx, 0.02, -0.4], [dx * 1.4, -0.45, t[2] - 0.42], [dx * 0.8, end, t[2] - 0.12]], w, 0.38, root=0.45, tip=0.08, belly=0.5)
    h.ball(t + [0, 0.03, -0.07], (0.13, 0.13, 0.11))
    for a1, e, s in [(-54, 4, -8), (-32, 12, -10), (-8, 17, -8)]:
        h.strand((20, a1), (70, e), 0.36, 0.18, (0.06, 0.18, 0.1), s)
    h.strand((22, 50), (70, 6), 0.34, 0.17, (0.06, 0.17, 0.11), 6)
    return h.both(lambda s: drop(h, 66 * s, 0, -0.5, 0.18, 0.13, out=0.12))


def buns():
    h = Hair(0.09, 35).cap(44, 2, -42)

    def bun(s):
        c = shape.on_head(100 * s, 52, 0.3)
        h.ball(c, (0.29, 0.28, 0.29))
        up = c / np.linalg.norm(c)
        side = np.cross(up, [0, 0, 1.0])
        side /= np.linalg.norm(side)
        fore = np.cross(side, up)
        for k in range(3):  # a coil around the bun
            t = np.linspace(0, 1.15 * np.pi, 9) + k * 2 * np.pi / 3
            z = np.linspace(-0.12, 0.2, 9)
            rad = np.sqrt(np.maximum(0.3**2 - z**2, 0.01))
            h.lock(c + (np.cos(t) * rad)[:, None] * side + (np.sin(t) * rad)[:, None] * fore + z[:, None] * up, 0.2, 0.1, root=0.3, tip=0.2)
        for a in (40, 70, 130, 165):
            h.strand((a * s, (100 + (a - 100) * 0.25) * s), (6 if a < 100 else -30, 46), 0.36, 0.13, (0.06, 0.12, 0.1), root=0.7, tip=0.5)

    h.both(bun)
    bangs(h, 6, 48, 12, 0.36, curve=4)
    return h.both(lambda s: drop(h, 64 * s, 0, -0.45, 0.17, 0.12, out=0.12))


def braids():
    h = Hair(0.1, 37).cap(52, 2, -42)

    def braid(s):
        start = np.array([0.98 * s, -0.5, 0.2])
        for a in (75, 105, 135, 165):
            h.lock([shape.on_head(a * 0.9 * s, 72, 0.06), shape.on_head(a * s, 34, 0.14), shape.on_head((a * 0.75 + 20) * s, -4, 0.14), start], 0.42, 0.18, tip=0.45)
        n = 8
        for i in range(n):  # overlapping beads make the plait
            y = -0.52 - 0.105 * i
            x = 1.0 + 0.04 * np.sin(i * 0.5)
            r = 0.165 - 0.007 * i
            k = (-1) ** i
            h.lock([[s * (x + 0.075 * k), y + 0.09, 0.26], [s * (x + 0.03 * k), y, 0.31], [s * (x - 0.07 * k), y - 0.09, 0.26]], r * 1.5, 0.22, root=0.7, tip=0.4)
            h.ball([s * x, y, 0.24], (r * 0.8, 0.09, r * 0.8))
        h.lock([[s * 1.02, -1.3, 0.25], [s * 1.03, -1.42, 0.25], [s * 1.0, -1.58, 0.25]], 0.2, 0.17, root=0.5, tip=0.1)

    h.both(braid)

    def half(s):
        for a1, e, sw in [(22, 34, 8), (42, 16, 10), (60, 2, 8)]:
            h.strand((3 * s, a1 * s), (74, e), 0.36, 0.18, (0.06, 0.18, 0.1), sw * s)

    return h.both(half)


def wolf():
    h = Hair(0.1, 41).cap(46, 4, -40)
    for i, az in enumerate(AROUND(9, 95)):
        a = wrap(az)
        p = shape.on_head(a, -20, 0.1)
        h.lock([shape.on_head(a, 60, 0.06), shape.on_head(a, 20, 0.12), p, p * [0.95, 0, 0.95] + [0, -0.75, 0], p * [1.12, 0, 1.12] + [h.jitter(0.05), -1.02 + h.jitter(0.05), 0]], 0.4, 0.18, belly=0.5)
    back(h, hem(-6, -10), 9, 0.46, 0.22, 74, 6, 74, (0.06, 0.2, 0.17))
    for a0, a1, e, s in [(-10, -56, 2, -8), (-6, -34, 9, -5), (0, -12, 6, -4), (6, 12, 10, 4), (12, 34, 7, 5), (16, 60, 2, 8)]:
        h.strand((a0, a1), (74, e), 0.34, 0.18, (0.06, 0.18, 0.1), s)
    return h


STYLES = {
    "short": ("ショート", short), "side-part": ("七三", side_part), "center-part": ("センター分け", center_part),
    "mushroom": ("マッシュ", mushroom), "buzz": ("ぼうず", buzz), "spiky": ("ツンツン", spiky),
    "swept-back": ("オールバック", swept_back), "curly": ("くるくる", curly), "afro": ("アフロ", afro),
    "wolf": ("ウルフ", wolf), "bob": ("ボブ", bob), "blunt-bob": ("ぱっつんボブ", blunt_bob),
    "flip": ("外ハネ", flip), "long": ("ロング", long_straight), "wavy": ("ウェーブ", long_wavy),
    "twin-tails": ("ツインテール", twin_tails), "ponytail": ("ポニーテール", ponytail), "buns": ("おだんご", buns),
    "braids": ("みつあみ", braids),
}
