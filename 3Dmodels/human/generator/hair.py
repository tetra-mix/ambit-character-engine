"""Hair in the Soft Boy's vocabulary: big soft locks around a cap. Units: 160 = 1.

`Clay` is a numpy port of boy/generator/sculpt.cpp, with the same cap and groups of locks.
"""

from pathlib import Path

import numpy as np
from skimage.measure import marching_cubes

CELL = 2.5
A = lambda *v: np.array(v, float)
unit = lambda v: v / np.linalg.norm(v)


def ring(ang, y, r, dz=-8):
    a = np.radians(ang)
    return A(r * np.sin(a), y, r * np.cos(a) + dz)


class Clay:
    def __init__(s, half=(262, 250, 252), mid=(0, -10, -32)):
        s.lo = A(*mid) - half
        s.n = (2 * A(*half) / CELL).astype(int) + 1
        s.ax = [s.lo[k] + np.arange(s.n[k]) * CELL for k in range(3)]
        s.f = np.full(s.n, 99.0, "f4")

    def box(s, lo, hi):
        i = [slice(max(0, int((lo[k] - s.lo[k]) / CELL)), min(s.n[k], int((hi[k] - s.lo[k]) / CELL) + 2)) for k in range(3)]
        g = np.stack(np.meshgrid(*[s.ax[k][i[k]] for k in range(3)], indexing="ij"), -1)
        return tuple(i), g

    def mix(s, i, b, k):
        a = s.f[i]
        h = np.maximum(0, k - np.abs(a - b))
        s.f[i] = np.minimum(a, b) - h * h / (4 * k)

    def cap(s, grow=0, line=53):
        c = A(0, 0, -8)
        i, g = s.box(c - 190, c + 190)
        p = g - c
        x, y, z = np.moveaxis(p, -1, 0)
        d = (np.sqrt((x / (151 + grow)) ** 2 + (y / (143 + grow)) ** 2 + (z / (144 + grow)) ** 2) - 1) * 149
        f = (0.99 * z - line - y - 0.00105 * x * x - 0.00095 * y * y) * 0.71
        h = np.maximum(0, 29 - np.abs(d - f))
        s.mix(i, np.maximum(d, f) + h * h / (4 * 29), 10)
        return s

    def ball(s, c, r, k=8):
        c = A(*c)
        r = A(*r) if np.ndim(r) else A(r, r, r)
        i, g = s.box(c - r - k - 3, c + r + k + 3)
        s.mix(i, (np.linalg.norm((g - c) / r, axis=-1) - 1) * r.min(), k)
        return s

    def lock(s, a, m, b, w, d, n, taper=0.45, k=6):
        a, m, b, n = map(lambda v: A(*v), (a, m, b, n))
        ax = unit(b - a)
        u = unit(np.cross(ax, n))
        v = np.cross(u, ax)
        L = np.linalg.norm(b - a) / 2
        c = (a + b) / 2
        bend = m - c
        bend = bend - ax * (bend @ ax)
        e = np.abs(ax) * L + np.abs(u) * w * 1.5 + np.abs(v) * d * 1.5 + np.abs(bend) + k
        i, g = s.box(c - e, c + e)
        p = g - c
        t = p @ ax / L
        q = p - bend * np.maximum(0, 1 - t * t)[..., None]
        z = 1 - taper * np.clip(t, -1, 1)
        s.mix(i, (np.sqrt(t * t + (q @ u / (w * z)) ** 2 + (q @ v / (d * z)) ** 2) - 1) * min(L, w, d), k)
        return s

    def sweep(s, knots, n, depth, k):
        K = np.array(knots, float)
        n = unit(A(*n))
        asp = 1 / depth**2 - 1
        P = []
        for m in range(1, len(K) - 1):
            a = K[0] if m == 1 else (K[m - 1] + K[m]) / 2
            b = K[m]
            c = K[-1] if m == len(K) - 2 else (K[m] + K[m + 1]) / 2
            t = np.linspace(0, 1, 14)[:, None]
            P.append(a * (1 - t) ** 2 + 2 * b * t * (1 - t) + c * t * t)
        P = np.vstack(P)
        r = P[:, 3].max() + k + 4
        i, g = s.box(P[:, :3].min(0) - r, P[:, :3].max(0) + r)
        best = np.full(g.shape[:3], 99.0, "f4")
        for q in P:
            e = g - q[:3]
            h = e @ n
            best = np.minimum(best, (np.sqrt((e * e).sum(-1) + asp * h * h) - q[3]) * depth)
        s.mix(i, best, k)
        return s

    def both(s, f):
        f(1)
        f(-1)
        return s

    def mesh(s, count=16000):
        import trimesh, fast_simplification
        from scipy.ndimage import gaussian_filter

        f = gaussian_filter(np.clip(s.f, -12, 12), 0.55)
        v, t, _, _ = marching_cubes(f, 0, spacing=(CELL,) * 3)
        v = v + s.lo
        m = trimesh.Trimesh(v, t)
        if m.volume < 0:
            m.invert()
        trimesh.smoothing.filter_taubin(m, iterations=8)
        v, t = fast_simplification.simplify(m.vertices.astype("f4"), m.faces.astype("i4"), target_count=min(count, len(m.faces) - 1), agg=7)
        return v.astype(float) / 160, t


# the boy's own groups
def nape(h):
    h.lock((-46, -8, -54), (-17, -82, -91), (8, -146, -35), 46, 32, (0, -0.4, -1), 0.37, 9)

    def f(s):
        for a in [
            ((7 * s, 91, -74), (50 * s, -7, -137), (36 * s, -141, -57), 57, 29, (0.3 * s, 0, -1), 0.49, 11),
            ((60 * s, 73, -64), (104 * s, -26, -98), (77 * s, -145, -26), 51, 27, (s, 0, -0.68), 0.5, 8),
            ((101 * s, 46, -40), (130 * s, -40, -36), (104 * s, -116, 39), 47, 25, (s, 0, 0), 0.43, 10),
            ((58 * s, 101, -33), (121 * s, 29, -79), (134 * s, -58, -83), 45, 25, (s, 0, -0.7), 0.46, 10),
            ((14 * s, 123, -34), (88 * s, 60, -116), (120 * s, -26, -106), 46, 23, (0.58 * s, 0, -1), 0.48, 7),
            ((-16 * s, 127, -28), (53 * s, 111, -106), (93 * s, 38, -142), 39, 21, (0.4 * s, 0.45, -1), 0.34, 7),
        ]:
            h.lock(*a)

    h.both(f)
    for a in [
        ((-57, 124, -15), (-46, 78, -131), (49, -23, -155), 46, 24, (0, 0.4, -1), 0.39, 7),
        ((-14, 106, -66), (18, 15, -144), (84, -58, -139), 41, 23, (0.25, 0.3, -1), 0.42, 8),
        ((-57, 86, -60), (-76, 4, -137), (-29, -83, -143), 47, 23, (-0.5, 0.3, -1), 0.45, 8),
        ((15, 65, -67), (-8, -31, -144), (22, -102, -122), 41, 21, (0, 0.2, -1), 0.52, 9),
    ]:
        h.lock(*a)


def temples(h, flick=True):
    def f(s):
        for a in [
            ((101 * s, 21, -51), (138 * s, -17, 19), (142 * s, -49, 50), 38, 20, (s, 0, 0), 0.42, 10),
            ((95 * s, 58, 0), (137 * s, -6, 51), (137 * s, -62, 68), 30, 17, (s, 0, 0.4), 0.58, 8),
            ((94 * s, 76, 9), (148 * s, 13, 2), (148 * s, -57, -22), 46, 19, (s, 0, 0), 0.38, 8),
            ((60 * s, 104, 41), (128 * s, 34, 73), (152 * s, -24, 33), 41, 26, (s, 0.15, 0.6), 0.40, 12),
        ]:
            h.lock(*a)
        h.sweep([(102 * s, 50, 68, 27), (130 * s, 7, 78, 24), (131 * s, -24, 86, 18), (134 * s, -49, 76, 9)], (s, 0, 0.4), 0.77, 10)
        if flick:
            h.sweep(
                [
                    (77 * s, 82, 63, 23),
                    (115 * s, 69, 61, 29),
                    (136 * s, 43, 49, 33),
                    (153 * s, 24, 23, 29),
                    (166 * s, 5, -10, 16),
                    (181 * s, -1, -30, 5),
                ],
                (s, 0.12, 0.2),
                0.77,
                6,
            )
            h.sweep(
                [(35 * s, 116, 29, 20), (83 * s, 105, 44, 28), (111 * s, 91, 37, 30), (139 * s, 76, 20, 23), (163 * s, 62, -14, 5)],
                (s, 0.55, 0.4),
                0.76,
                6,
            )

    h.both(f)


def crown(h):
    h.both(lambda s: h.lock((56 * s, 102, 55), (114 * s, 70, 24), (147 * s, 19, -11), 39, 19, (s, 0.4, 0), 0.34, 12))
    for a in [
        ([(-73, 95, -9, 24), (-64, 114, 6, 18), (-34, 127, 14, 22), (18, 120, 17, 21)], (-0.25, 1, 0), 0.8, 13),
        ([(-17, 103, -39, 29), (24, 122, -38, 23), (55, 127, -20, 15), (76, 120, -2, 5)], (0, 1, 0), 0.8, 8),
        ([(-96, 86, 18, 27), (-75, 107, 57, 27), (-41, 119, 72, 21), (4, 99, 75, 18)], (-0.5, 1, 0.4), 0.82, 13),
        ([(-65, 105, 29, 24), (-41, 132, 14, 25), (-9, 137, 2, 27), (25, 133, -12, 23), (58, 115, -24, 20)], (0, 1, 0), 0.83, 10),
    ]:
        h.sweep(*a)


def zf(x, y, o=0):  # front of the cap, a little proud of the forehead
    return -8 + (150 + o) * np.sqrt(np.maximum(0.05, 1 - (x / (158 + o)) ** 2 - (y / (152 + o)) ** 2))


def bang(h, x0, x1, tip, r=38, o=8, top=104, k=7, end=9, bow=0):
    ys = [top, 72, 40, (40 + tip) / 2 - 4, tip]
    xs = np.interp([0, 0.3, 0.6, 0.85, 1], [0, 1], [x0, x1]) + bow * np.sin(np.pi * np.array([0, 0.3, 0.6, 0.85, 1]))
    rr = [r * 0.8, r * 1.05, r, r * 0.78, end]
    h.sweep([(x, y, zf(x, y, o) - (22 if i == 0 else 10), q) for i, (x, y, q) in enumerate(zip(xs, ys, rr))], (x1 / 140, 0.12, 1), 0.8, k)


def curtain(h, angs, end, r1, w=58, d=30, mid=0, rm=158, taper=0.25, k=8, top=100, rt=78, yr=None):
    for a in angs:
        n = ring(a, 0, 1, 0)
        h.lock(ring(a, top, rt), ring(a, mid, rm + 14), ring(a, end, r1), w, d, n, taper, k)


def lobes(h, angs, end=30, r=158, w=30, k=7):
    for a in angs:
        p = [ring(a, 136, 12), ring(a, 124, 70), ring(a, 94, 120), ring(a, 60, r - 8), ring(a, end, r)]
        h.sweep([(*q, x) for q, x in zip(p, (w * 0.6, w * 0.9, w * 1.1, w * 0.8, 7))], ring(a, 0.6, 1, 0), 0.72, k)


def blur(values, f, passes=2):
    """Average values with their neighbours along the edges."""
    a, b = f.ravel(), np.roll(f, 1, axis=1).ravel()
    for _ in range(passes):
        values = 0.4 * values + 0.6 * np.bincount(a, values[b], len(values)) / np.maximum(np.bincount(a, minlength=len(values)), 1)
    return values


def boy():
    """The Soft Boy's own hair, as it is in his model."""
    from compose import read

    doc, blob = read(Path(__file__).resolve().parents[2] / "boy" / "model.glb")
    prim = next(m for m in doc["meshes"] if m["name"] == "hair")["primitives"][0]

    def array(i, kind):
        a = doc["accessors"][i]
        return np.frombuffer(
            blob, kind, a["count"] * (3 if a["type"] == "VEC3" else 1), doc["bufferViews"][a["bufferView"]].get("byteOffset", 0)
        ).reshape(-1, 3)

    return array(prim["attributes"]["POSITION"], "<f4").astype(float), array(prim["indices"], "<i4").astype(int)


def bob(h):
    h.cap()
    curtain(h, (86, 117, 148, 180, -148, -117, -86), -134, 128, w=60, d=32, taper=-0.05, k=10, mid=-20, rm=144)
    lobes(h, (62, 100, 140, 180, -140, -100, -62), end=20)
    h.both(lambda s: h.lock((96 * s, 70, 44), (150 * s, -30, 62), (124 * s, -138, 64), 44, 27, (s, 0, 0.4), 0.05, 10))
    for a in [(-40, -108, -20, 36, -8), (-16, -44, -12, 37, -4), (6, 18, -14, 37, 2), (26, 78, -14, 37, 6), (40, 124, -26, 32, 8)]:
        bang(h, a[0], a[1], a[2], a[3], bow=a[4])


def buns(h):
    h.cap()
    nape_soft(h)
    h.both(
        lambda s: (
            h.ball((112 * s, 132, -14), (56, 54, 56), 5),
            h.sweep([(70 * s, 150, 10, 10), (112 * s, 150, 50, 15), (158 * s, 130, 20, 13), (160 * s, 118, -30, 6)], (s * 0.4, 0.5, 1), 0.8, 5),
        )
    )
    h.both(lambda s: h.sweep([(84 * s, 70, 84, 22), (122 * s, 30, 86, 22), (134 * s, -20, 86, 17), (128 * s, -68, 84, 7)], (s, 0, 0.5), 0.8, 8))
    for a in [(-30, -88, -10, 40, -8), (-4, -14, -20, 42, -4), (26, 70, -10, 40, 6)]:
        bang(h, *a[:4], bow=a[4])


def nape_soft(h):
    curtain(h, (78, 115, 150, 180, -150, -115, -78), -96, 136, w=58, d=28, taper=-0.05, k=14, rm=146)


def center(h):
    h.cap(line=48)
    nape(h)
    temples(h, False)

    def f(s):
        h.sweep(
            [(6 * s, 122, 50, 26), (26 * s, 104, 112, 36), (66 * s, 62, 140, 40), (100 * s, 18, 134, 34), (130 * s, -22, 112, 10)],
            (0.5 * s, 0.2, 1),
            0.8,
            6,
        )
        h.sweep(
            [(10 * s, 128, 20, 24), (60 * s, 118, 72, 34), (112 * s, 76, 84, 36), (146 * s, 24, 60, 28), (168 * s, -14, 22, 7)],
            (s, 0.3, 0.5),
            0.78,
            6,
        )

    h.both(f)
    crown(h)


def curly(h):
    h.cap()
    n = 74
    for i in range(n):
        y = 1 - 2 * (i + 0.5) / n
        r = np.sqrt(1 - y * y)
        a = i * 2.399963
        d = A(r * np.sin(a), y, r * np.cos(a))
        p = d * A(140, 134, 134) + A(0, 4, -8)
        if p[1] > (0.86 * p[2] - 62) and p[1] > -104:
            h.ball(p, 40 + 5 * np.sin(i * 7.0), 5)
    for x, y in ((-92, 36), (-48, 20), (0, 32), (46, 16), (92, 34)):
        h.ball((x, y, zf(x, y, 0) - 14), 34, 5)


def long(h):
    h.cap()
    curtain(h, (84, 108, 132, 156, 180, -156, -132, -108, -84), -196, 136, w=58, d=34, mid=-30, rm=150, taper=-0.12, k=10)
    lobes(h, (66, 100, 140, 180, -140, -100, -66), end=10)
    h.both(
        lambda s: h.sweep(
            [(80 * s, 90, 70, 24), (124 * s, 40, 84, 28), (142 * s, -40, 80, 27), (140 * s, -130, 66, 24), (128 * s, -190, 56, 9)],
            (s, 0, 0.5),
            0.8,
            8,
        )
    )
    for a in [(-18, -116, -24, 40, -14), (-4, -62, -6, 40, -10), (8, -8, 4, 34, -4), (16, 60, -4, 40, 8), (26, 114, -24, 40, 12)]:
        bang(h, *a[:4], bow=a[4])


def pigtails(h):
    h.cap()
    nape_soft(h)

    def f(s):
        h.ball((146 * s, -34, -26), (22, 22, 22), 4)
        (
            h.lock((146 * s, -18, -26), (216 * s, -62, -16), (186 * s, -158, -4), 44, 42, (0, 0, 1), 0.12, 7),
            h.lock((160 * s, -40, 0), (212 * s, -92, 16), (172 * s, -160, 20), 28, 26, (0, 0, 1), 0.3, 8),
        )
        h.sweep([(84 * s, 72, 82, 22), (120 * s, 34, 88, 24), (136 * s, -10, 84, 18), (136 * s, -44, 78, 7)], (s, 0, 0.5), 0.8, 8)

    h.both(f)
    lobes(h, (80, 130, 180, -130, -80), end=20)
    for a in [(30, -112, -14, 38, -14), (34, -60, -4, 40, -14), (40, -4, 2, 36, -10), (40, 64, 2, 38, 6), (44, 112, -16, 36, 8)]:
        bang(h, *a[:4], bow=a[4])


def full_bangs(h, tip=-8, spots=((-112, 34), (-66, 36), (-20, 37), (26, 37), (70, 36), (112, 34)), r=38, end=13):
    """A row of soft locks over the forehead."""
    for x, w in spots:
        bang(h, x * 0.55, x, tip - 10 * (x / 112) ** 2, w, end=end, bow=x * 0.06)


def side_locks(h, end=-60, out=134, r=22):
    h.both(
        lambda s: h.sweep(
            [(82 * s, 72, 80, r), (120 * s, 34, 86, r + 2), (out * s, (34 + end) / 2, 84, r - 3), ((out - 4) * s, end, 80, 7)], (s, 0, 0.5), 0.8, 8
        )
    )


def mushroom(h):
    h.cap(6, 40)
    curtain(h, (70, 98, 126, 154, 180, -154, -126, -98, -70), -72, 144, w=52, d=34, mid=0, rm=146, taper=-0.15, k=14)
    lobes(h, (54, 90, 126, 162, -162, -126, -90, -54), end=-10, r=160, w=34, k=12)
    full_bangs(h, 2, r=40, end=20)


def side_part(h):
    h.cap(line=50)
    nape(h)
    temples(h, False)
    # A long lock across the forehead, and a short one on the other side of the parting.
    h.sweep([(-52, 126, 40, 24), (-20, 112, 104, 36), (40, 70, 140, 42), (92, 26, 132, 34), (132, -18, 104, 9)], (0.3, 0.3, 1), 0.8, 7)
    h.sweep([(-50, 134, 10, 24), (10, 134, 60, 36), (76, 104, 84, 38), (128, 58, 66, 32), (158, 2, 30, 8)], (0.5, 0.7, 0.5), 0.78, 7)
    h.sweep([(-56, 122, 44, 22), (-76, 98, 96, 32), (-108, 52, 104, 32), (-134, 2, 86, 9)], (-0.5, 0.3, 1), 0.8, 7)
    h.sweep([(-58, 128, 10, 22), (-104, 104, 50, 34), (-144, 52, 44, 28), (-160, -8, 14, 7)], (-1, 0.4, 0.3), 0.78, 7)
    h.sweep([(-46, 130, -30, 26), (20, 142, -40, 34), (90, 116, -40, 34), (142, 50, -40, 10)], (0.3, 1, 0), 0.75, 9)


def spiky(h):
    h.cap(line=50)
    nape(h)
    temples(h, False)
    for az, el, size, r in [
        (0, 62, 74, 40),
        (42, 52, 72, 38),
        (-42, 52, 72, 38),
        (84, 40, 66, 36),
        (-84, 40, 66, 36),
        (20, 88, 82, 42),
        (120, 58, 72, 40),
        (-120, 58, 72, 40),
        (180, 56, 74, 42),
        (150, 24, 60, 38),
        (-150, 24, 60, 38),
        (105, 8, 46, 32),
        (-105, 8, 46, 32),
    ]:
        a, e = np.radians(az), np.radians(el)
        d = A(np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e))
        root = d * A(128, 122, 124) + A(0, 2, -8)
        tip = root + unit(d + A(0.18, 0.38, 0)) * size
        h.lock(root - d * 34, root + (tip - root) * 0.25, tip, r, r * 0.8, unit(np.cross(d, A(0.3, 0.1, 1))), 0.72, 10)
    for x0, x1, tip, w, bow in ((-44, -104, 6, 34, -8), (-14, -46, -8, 36, -4), (12, 14, 2, 36, 2), (32, 66, -10, 36, 6), (52, 112, 4, 32, 8)):
        bang(h, x0, x1, tip, w, bow=bow, end=7)


def swept_back(h):
    h.cap(line=74)
    nape(h)
    for x in (-92, -56, -18, 20, 58, 94):
        z, lower = zf(x * 0.92, 66) - 14, 0.0052 * x * x
        h.sweep(
            [
                (x * 0.9, 70, z, 20),
                (x * 0.98, 112 - lower * 0.6, z * 0.76, 34),
                (x, 142 - lower, 10, 40),
                (x * 0.92, 112 - lower, -90, 38),
                (x * 0.62, 50, -146, 14),
            ],
            (x / 90, 1, 0.3),
            0.72,
            9,
        )
    h.both(lambda s: h.sweep([(110 * s, 44, 74, 17), (136 * s, 40, 34, 32), (144 * s, 22, -30, 34), (112 * s, -20, -104, 14)], (s, 0.2, 0), 0.72, 9))
    h.both(lambda s: h.sweep([(122 * s, 14, 56, 16), (138 * s, -14, 48, 17), (134 * s, -46, 56, 7)], (s, 0, 0.3), 0.75, 9))


def afro(h):
    h.cap()
    n = 130
    for i in range(n):
        y = 1 - 2 * (i + 0.5) / n
        r = np.sqrt(1 - y * y)
        p = A(r * np.sin(i * 2.399963), y, r * np.cos(i * 2.399963)) * A(176, 164, 160) + A(0, 40, -34)
        if p[1] > 0.95 * p[2] - 62 and p[1] > -88:
            h.ball(p, 38 + 4 * np.sin(i * 5.0), 14)
    h.ball((0, 44, -40), (172, 158, 142), 10)
    for x, y in ((-104, 26), (-62, 44), (-18, 50), (26, 50), (68, 42), (106, 24)):
        h.ball((x, y, zf(x, y) - 14), 32, 12)


def wolf(h):
    h.cap()
    nape(h)
    temples(h)
    crown(h)
    # Long thin ends that leave the neck.
    for az, out, end in ((102, 168, -140), (134, 160, -176), (168, 152, -192), (-160, 156, -178), (-128, 162, -186), (-100, 170, -146)):
        n = ring(az, 0, 1, 0)
        h.lock(ring(az, 10, 118), ring(az, -100, 140), ring(az, end, out), 46, 26, n, 0.55, 9)
    for x0, x1, tip, w, bow in ((-40, -110, -34, 34, -10), (-18, -58, -22, 36, -6), (4, 6, -34, 34, 0), (24, 60, -20, 36, 6), (40, 112, -36, 34, 10)):
        bang(h, x0, x1, tip, w, bow=bow, end=6)


def blunt_bob(h):
    h.cap(4)
    curtain(h, (76, 100, 124, 152, 180, -152, -124, -100, -76), -128, 140, w=52, d=32, taper=-0.3, k=14, mid=-20, rm=140)
    lobes(h, (70, 110, 150, -150, -110, -70), end=0, r=156, w=30, k=12)
    h.both(lambda s: h.lock((96 * s, 70, 48), (146 * s, -30, 62), (132 * s, -126, 62), 36, 26, (s, 0, 0.4), -0.2, 12))
    full_bangs(h, -12, end=26)


def flip(h):
    h.cap()
    curtain(h, (84, 112, 146, 180, -146, -112, -84), -96, 126, w=56, d=30, taper=0.05, k=10, mid=-10, rm=142)
    for az in (72, 104, 138, 180, -138, -104, -72):
        h.sweep(
            [(*ring(az, 60, 118), 26), (*ring(az, -30, 146), 32), (*ring(az, -104, 124), 32), (*ring(az, -148, 156), 25), (*ring(az, -128, 194), 7)],
            ring(az, 0.3, 1, 0),
            0.72,
            8,
        )
    lobes(h, (66, 110, 150, -150, -110, -66), end=20)
    for a in ((-24, -108, -18, 40, -12), (-6, -54, -4, 40, -8), (10, 6, -14, 38, 0), (28, 72, -4, 40, 8), (36, 118, -26, 34, 12)):
        bang(h, *a[:4], bow=a[4])


def wavy(h):
    h.cap()
    curtain(h, (90, 118, 150, 180, -150, -118, -90), -188, 138, w=60, d=34, mid=-20, rm=146, taper=-0.1, k=12)
    for i, az in enumerate((70, 94, 120, 148, 180, -148, -120, -94, -70)):
        k = 1 if i % 2 else -1
        path = [(118, 70, 22), (60, 136, 32), (0, 158, 36), (-60, 142, 33), (-118, 166, 34), (-172, 150, 32), (-208, 160, 14)]
        h.sweep([(*ring(az + k * (6 if n % 2 else -6), y, r), w) for n, (y, r, w) in enumerate(path)], ring(az, 0.2, 1, 0), 0.76, 8)
    center_fringe(h)


def center_fringe(h):
    def side(s):
        h.sweep(
            [(4 * s, 124, 48, 26), (28 * s, 106, 112, 38), (74 * s, 58, 138, 42), (112 * s, 4, 124, 32), (134 * s, -50, 92, 9)],
            (0.5 * s, 0.2, 1),
            0.8,
            7,
        )
        h.sweep(
            [(8 * s, 132, 18, 24), (62 * s, 120, 70, 36), (116 * s, 74, 82, 36), (148 * s, 10, 58, 30), (150 * s, -70, 40, 9)], (s, 0.3, 0.5), 0.78, 7
        )

    h.both(side)


def tied(h, x, y, z):
    """Hair pulled over the skull towards a point at the back."""
    for az in (100, 126, 154, 180, -154, -126, -100):
        a, b = ring(az, -96 if abs(az) > 120 else -60, 128), ring(az, -10, 148)
        c = (b + A(x, y, z)) / 2 * A(1.12, 1, 1.12)
        h.sweep([(*a, 16), (*b, 32), (*c, 32), (x, y, z, 18)], ring(az, 0.4, 1, 0), 0.72, 10)


def ponytail(h):
    h.cap()
    tied(h, 0, 92, -132)
    h.both(lambda s: h.sweep([(70 * s, 104, 70, 20), (112 * s, 84, 40, 32), (110 * s, 96, -50, 32), (20 * s, 98, -128, 16)], (s, 0.6, 0), 0.74, 10))
    h.ball((0, 98, -152), (27, 27, 24), 6)
    h.sweep([(0, 104, -156, 22), (0, 132, -196, 42), (4, 60, -222, 50), (-6, -40, -196, 42), (18, -116, -186, 8)], (0, 0.3, -1), 0.85, 8)
    h.sweep([(-8, 104, -160, 20), (-42, 104, -196, 32), (-40, 20, -204, 34), (-48, -66, -184, 7)], (-0.6, 0, -1), 0.85, 8)
    h.sweep([(8, 104, -160, 20), (44, 100, -194, 30), (44, 24, -204, 32), (36, -50, -190, 7)], (0.6, 0, -1), 0.85, 8)
    side_locks(h, -74)
    for a in ((-20, -96, -14, 38, -10), (-4, -42, -4, 40, -6), (14, 20, -12, 38, 2), (30, 84, -6, 40, 8)):
        bang(h, *a[:4], bow=a[4])


def braids(h):
    h.cap()
    nape_soft(h)
    lobes(h, (100, 150, -150, -100), end=0)

    def side(s):
        h.sweep([(70 * s, 104, 60, 24), (124 * s, 50, 64, 32), (146 * s, -20, 20, 30), (144 * s, -74, 10, 20)], (s, 0.2, 0.3), 0.76, 9)
        for i in range(5):  # plaits: two rows of tilted drops
            y, r = -86 - 30 * i, 34 - 3.0 * i
            for k in (-1, 1):
                h.lock(
                    (146 * s + k * 15, y + 18, 14 + 3 * i),
                    (146 * s + k * 13, y, 20 + 3 * i),
                    (146 * s - k * 5, y - 24, 16 + 3 * i),
                    r * 0.72,
                    r * 0.86,
                    (0, 0, 1),
                    0.2,
                    2.5,
                )
        h.ball((146 * s, -226, 30), (15, 9, 15), 3)
        h.lock((146 * s, -222, 30), (149 * s, -236, 32), (146 * s, -254, 32), 21, 18, (0, 0, 1), -0.1, 3)

    h.both(side)
    center_fringe_short(h)


def center_fringe_short(h):
    for a in ((-8, -104, -6, 40, -14), (-4, -46, 10, 38, -10), (6, 46, 10, 38, 10), (10, 104, -6, 40, 14)):
        bang(h, *a[:4], bow=a[4])


def buzz(h):
    h.cap(-3, 84)
    h.both(lambda s: h.lock((112 * s, 40, 30), (134 * s, 0, 40), (133 * s, -36, 52), 24, 9, (s, 0, 0.3), 0.3, 12))


STYLES = {
    "short": ("ショート（もとの髪）", boy),
    "side-part": ("七三", side_part),
    "center-part": ("センター分け", center),
    "mushroom": ("マッシュ", mushroom),
    "buzz": ("ぼうず", buzz),
    "spiky": ("ツンツン", spiky),
    "swept-back": ("オールバック", swept_back),
    "wolf": ("ウルフ", wolf),
    "curly": ("くるくる", curly),
    "afro": ("アフロ", afro),
    "bob": ("ボブ", bob),
    "blunt-bob": ("ぱっつんボブ", blunt_bob),
    "flip": ("外ハネ", flip),
    "long": ("ロング", long),
    "wavy": ("ウェーブ", wavy),
    "ponytail": ("ポニーテール", ponytail),
    "twin-tails": ("ツインテール", pigtails),
    "buns": ("おだんご", buns),
    "braids": ("みつあみ", braids),
}


def build(style, count=16000):
    make = STYLES[style][1]
    if make is boy:
        return boy()
    clay = Clay()
    make(clay)
    return clay.mesh(count)
