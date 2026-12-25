"""Accessories for human-v1, in the same soft look as the hair.

Each one is a list of pieces: a material and a distance field in the coordinates of the head (see shape.py). The material
`Main` is the one whose color an app lets people choose.
"""

import numpy as np
from skimage.measure import marching_cubes

import shape

CELL = 0.018
A = lambda *v: np.array(v, float)

RED, NAVY, CREAM, GOLD, PINK, GREEN, INK = "#d8504d", "#3f5c8c", "#fff4e4", "#f0b93a", "#f4a3b5", "#7cb56b", "#3a3536"


# Fields ------------------------------------------------------------------------------
# A field takes points of shape (..., 3) and gives about how far each is from the surface, below 0 inside.


def ellipsoid(centre, radii):
    c, r = A(*centre), A(*np.broadcast_to(radii, 3))

    def f(p):
        q = (p - c) / r
        k0, k1 = np.linalg.norm(q, axis=-1), np.linalg.norm(q / r, axis=-1)
        return k0 * (k0 - 1) / np.maximum(k1, 1e-6)

    return f


def tube(points, radius):
    """A thick line through the points. radius: a number, or one for each point."""
    line = shape.curve(np.c_[points, np.broadcast_to(radius, len(points))], 40)

    def f(p):
        best = np.full(p.shape[:-1], 9.0)
        for a, b in zip(line, line[1:]):
            ab = b[:3] - a[:3]
            t = np.clip((p - a[:3]) @ ab / max(ab @ ab, 1e-12), 0, 1)
            best = np.minimum(best, np.linalg.norm(p - a[:3] - t[..., None] * ab, axis=-1) - a[3] - t * (b[3] - a[3]))
        return best

    return f


def ring(centre, rx, rz, height, thick, soft=0.05, ribs=0, depth=0.012):
    """A band around the vertical axis: rx and rz to its middle, height and thick in full."""
    c = A(*centre)

    def f(p):
        x, y, z = np.moveaxis(p - c, -1, 0)
        away = np.hypot(x / rx, z / rz)
        r = (away - 1) * np.hypot(x, z) / np.maximum(away, 1e-6)
        if ribs:
            r = r - depth * np.cos(ribs * np.arctan2(x, z))
        a, b = np.abs(r) - thick / 2 + soft, np.abs(y) - height / 2 + soft
        return np.hypot(np.maximum(a, 0), np.maximum(b, 0)) + np.minimum(np.maximum(a, b), 0) - soft

    return f


def join(k, *fields):
    """A soft union."""

    def f(p):
        d = fields[0](p)
        for g in fields[1:]:
            e = g(p)
            h = np.maximum(0, k - np.abs(d - e))
            d = np.minimum(d, e) - h * h / (4 * k)
        return d

    return f


def cut(k, field, other):
    """What both have in common, with a soft edge."""
    both = join(k, lambda p: -field(p), lambda p: -other(p))
    return lambda p: -both(p)


above = lambda y: lambda p: y - p[..., 1]
below = lambda y: lambda p: p[..., 1] - y


def dome(centre, radii, floor, ribs=0):
    """The upper part of an ellipsoid. It is solid, so that no gap shows whatever the hair is like."""
    body = ellipsoid(centre, radii)

    def f(p):
        d = body(p)
        if ribs:
            x, y, z = np.moveaxis(p - A(*centre), -1, 0)
            d = d - 0.012 * np.cos(ribs * np.arctan2(x, z)) * shape.smooth(0.1, 0.45, np.hypot(x, z))
        return d

    return cut(0.06, f, above(floor))


def turned(field, degrees, pivot, axis=2):
    """Turns a field around an axis through the pivot."""
    t = np.radians(degrees)
    i, j = [k for k in range(3) if k != axis]
    m = np.eye(3)
    m[i, i], m[i, j], m[j, i], m[j, j] = np.cos(t), -np.sin(t), np.sin(t), np.cos(t)
    c = A(*pivot)
    return lambda p: field((p - c) @ m + c)


def cushion(outline, z, thick, soft):
    """A closed outline in x and y as a cushion of this thickness around the depth z, with edges as round as soft."""
    inside = signed(outline)

    def f(p):
        a = np.maximum(inside(p[..., 0], p[..., 1]) + soft, 0)
        return (np.hypot(a, (p[..., 2] - z) * 2 * soft / thick) - soft) * min(1, thick / (2 * soft))

    return f


def signed(outline):
    o = np.asarray(outline, float)

    def f(x, y):
        best, odd = np.full(x.shape, 9.0), np.zeros(x.shape, bool)
        for (ax, ay), (bx, by) in zip(o, np.roll(o, -1, 0)):
            ex, ey, wx, wy = bx - ax, by - ay, x - ax, y - ay
            t = np.clip((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1)
            best = np.minimum(best, np.hypot(wx - ex * t, wy - ey * t))
            odd ^= ((ay > y) != (by > y)) & (wx < ex * wy / np.where(ey == 0, 1e-12, ey))
        return np.where(odd, -best, best)

    return f


def bow(centre, size, tilt=0.0):
    """Two loops and the knot between them."""
    c, s = A(*centre), size
    half = [(0, 0.09), (0.3, 0.2), (0.62, 0.38), (0.86, 0.42), (0.98, 0.3), (0.94, 0.02), (0.98, -0.26), (0.86, -0.38), (0.62, -0.34), (0.3, -0.18), (0, -0.09)]
    line = shape.curve(half, 40) * s

    def loops(p):
        d = np.minimum(*(cushion(line * [k, 1] + c[:2], c[2], 0.34 * s, 0.2 * s)(p) for k in (1, -1)))
        x, y = np.abs(p[..., 0] - c[0]) / s, (p[..., 1] - c[1]) / s
        # Folds that run out of the knot.
        fold = sum(np.exp(-(((y - k * x) / 0.05) ** 2)) for k in (0.28, -0.24))
        return d + 0.03 * s * fold * shape.smooth(0.75, 0.3, x)

    return turned(loops, tilt, centre), turned(ellipsoid(centre, A(0.17, 0.2, 0.22) * s), tilt, centre)


# Things ------------------------------------------------------------------------------


def bumpy(centre, r, count=60, size=0.32):
    """A pompom."""
    i = np.arange(count) + 0.5
    y, a = 1 - 2 * i / count, i * 2.399963
    d = np.stack([np.sqrt(1 - y * y) * np.cos(a), y, np.sqrt(1 - y * y) * np.sin(a)], 1)
    return join(0.02, ellipsoid(centre, r * 0.9), *(ellipsoid(A(*centre) + r * 0.82 * v, r * size) for v in d))


def beanie():
    yield "Main", dome((0, 0.4, 0.0), (1.05, 0.72, 1.06), 0.34, ribs=22)
    yield "Main", ring((0, 0.41, 0.0), 1.04, 1.06, 0.3, 0.2, 0.09, ribs=32, depth=0.02)
    yield "Trim", bumpy((0, 1.16, 0), 0.2)


def beret():
    soft = ellipsoid((0.1, 0.72, -0.04), (1.24, 0.36, 1.16))
    yield "Main", turned(join(0.12, soft, ring((0, 0.46, 0), 1.0, 1.02, 0.16, 0.16, 0.07)), -7, (0, 0.5, 0))
    yield "Main", turned(tube([(0.1, 1.02, -0.04), (0.11, 1.13, -0.04), (0.15, 1.2, -0.04)], 0.045), -7, (0, 0.5, 0))


def cap():
    crown = dome((0, 0.36, 0.0), (1.05, 0.72, 1.06), 0.32)

    def seams(p):
        a = np.arctan2(p[..., 0], p[..., 2])
        away = np.abs((a / (np.pi / 3)) % 1 - 0.5) * (np.pi / 3) * np.hypot(p[..., 0], p[..., 2])
        return crown(p) + 0.018 * np.exp(-((away / 0.022) ** 2))

    def peak(p):
        x, y, z = np.moveaxis(p, -1, 0)
        d = (np.sqrt((x / 0.84) ** 2 + ((z - 0.86) / 0.62) ** 2) - 1) * 0.62
        h = np.abs(y - (0.40 - 0.24 * x * x - 0.46 * (z - 0.95))) - 0.026
        a = d + 0.03
        return np.hypot(np.maximum(a, 0), np.maximum(h, 0)) + np.minimum(np.maximum(a, h), 0) - 0.024

    yield "Main", seams
    yield "Trim", cut(0.02, peak, lambda p: 0.72 - p[..., 2])
    yield "Trim", ellipsoid((0, 1.08, 0), (0.09, 0.045, 0.09))


def straw():
    crown = cut(0.16, dome((0, 0.36, 0), (1.0, 0.95, 1.0), 0.36), below(0.98))

    def weave(field, step):
        return lambda p: field(p) + 0.008 * np.cos(2 * np.pi * step(p))

    def brim(p):
        x, y, z = np.moveaxis(p, -1, 0)
        r = np.hypot(x, z)
        h = np.abs(y - (0.42 - 0.10 * shape.smooth(1.0, 1.42, r) + 0.03 * np.cos(2 * np.arctan2(x, z)) * shape.smooth(1.0, 1.4, r))) - 0.012
        a = r - 1.34
        return np.hypot(np.maximum(a, 0), np.maximum(h, 0)) + np.minimum(np.maximum(a, h), 0) - 0.03

    yield "Main", weave(crown, lambda p: p[..., 1] / 0.075)
    yield "Main", weave(brim, lambda p: np.hypot(p[..., 0], p[..., 2]) / 0.075)
    yield "Trim", ring((0, 0.54, 0), 0.99, 0.99, 0.2, 0.16, 0.078)


def santa():
    body = join(0.16, dome((0, 0.4, 0), (1.04, 0.62, 1.05), 0.36),
                tube([(0, 0.66, 0.05), (0.14, 0.92, 0.08), (0.56, 1.02, 0.2), (0.96, 0.84, 0.32), (1.12, 0.6, 0.38)], (0.6, 0.46, 0.33, 0.2, 0.1)))
    yield "Main", body
    yield "Trim", ring((0, 0.42, 0.0), 1.06, 1.08, 0.3, 0.26, 0.128)
    yield "Trim", bumpy((1.16, 0.46, 0.4), 0.18)


def crown():
    c = A(0, 1.0, 0.05)

    def band(p):
        q = p - c
        a = np.arctan2(q[..., 0], q[..., 2])
        top = 0.12 + 0.24 * (0.5 + 0.5 * np.cos(5 * a)) ** 1.5
        r = np.abs(np.hypot(q[..., 0], q[..., 2]) - 0.5 - 0.10 * q[..., 1]) - 0.012
        h = np.maximum(q[..., 1] - top, -0.16 - q[..., 1]) * 0.75
        return np.hypot(np.maximum(r, 0), np.maximum(h, 0)) + np.minimum(np.maximum(r, h), 0) - 0.03

    points = [c + A(0.54 * np.sin(k), 0.41, 0.54 * np.cos(k)) for k in np.arange(5) * 2 * np.pi / 5]
    gems = [c + A(0.54 * np.sin(k), -0.02, 0.54 * np.cos(k)) for k in (np.arange(5) + 0.0) * 2 * np.pi / 5]
    lean = lambda f: turned(f, -8, (0, 0.8, 0))
    yield "Main", lean(join(0.03, band, *(ellipsoid(p, 0.065) for p in points)))
    yield "Trim", lean(join(0.001, *(ellipsoid(p, 0.07) for p in gems)))


def party():
    base, tip = 0.78, 1.42
    lean = lambda f: turned(f, -9, (0, 0.8, 0))

    def cone(p):
        x, y, z = np.moveaxis(p - A(0, 0, 0.05), -1, 0)
        t = (y - base) / (tip - base)
        side = (np.hypot(x, z) - 0.46 * (1 - t) - 0.02) * 0.85
        return cut(0.04, lambda _: side, lambda _: base - y)(p)

    def stripes(p):
        t = (p[..., 1] - base) / (tip - base) + 0.10 * np.arctan2(p[..., 0], p[..., 2] - 0.05)
        return np.maximum(cone(p) - 0.012, (np.abs((t * 3.0) % 1 - 0.5) - 0.2) * 0.24)

    yield "Main", lean(cone)
    yield "Trim", lean(cut(0.01, stripes, above(base + 0.05)))
    yield "Trim", lean(bumpy((0, tip + 0.02, 0.05), 0.13, 40))


def flowers():
    main, middle, leaves = [], [], []
    for k in range(11):
        a = k * 2 * np.pi / 11
        lift = 0.10 * -np.cos(a)
        c = A(0.95 * np.sin(a), 0.66 + lift, 0.97 * np.cos(a))
        n = A(np.sin(a), 0.35, np.cos(a))
        n /= np.linalg.norm(n)
        u = np.cross(A(0, 1, 0), n)
        u /= np.linalg.norm(u)
        v = np.cross(n, u)
        r = 0.115 if k % 2 == 0 else 0.085
        main += [ellipsoid(c + (u * np.cos(t) + v * np.sin(t)) * r * 1.05, r * 0.82) for t in np.arange(5) * 2 * np.pi / 5 + 0.3]
        middle.append(ellipsoid(c + n * r * 0.62, r * 0.6))
        b = a + np.pi / 11
        leaves.append(ellipsoid((0.96 * np.sin(b), 0.62 - 0.10 * np.cos(b), 0.98 * np.cos(b)), (0.10, 0.06, 0.10)))
    vine = tube([(0.93 * np.sin(t), 0.64 - 0.10 * np.cos(t), 0.95 * np.cos(t)) for t in np.linspace(0, 2 * np.pi, 25)], 0.04)
    yield "Main", join(0.02, *main)
    yield "Trim", join(0.001, *middle)
    yield "Leaf", join(0.02, vine, *leaves)


def ribbon():
    loops, knot = bow((0.46, 0.98, 0.42), 0.52, -22)
    yield "Main", loops
    yield "Main", knot


def cat_ears():
    outer, inner = [], []
    for s in (1, -1):
        def ear(size, z, s=s):
            def f(p):
                q = turned(lambda q: q, 20 * s, (0.56 * s, 0.8, 0.0))(p) - A(0.56 * s, 0.8, z)
                x, y, d = np.moveaxis(q, -1, 0)
                t = np.clip(y / 0.66, -0.4, 1)
                w = np.maximum(0.34 * size * (1 - np.maximum(t / size, 0) ** 1.5), 0.05)
                return (np.sqrt((x / w) ** 2 + (d / (0.42 * w)) ** 2) - 1) * 0.34 * w + np.maximum(y - 0.6 * size, 0) + np.maximum(-0.24 - y, 0)
            return f
        outer.append(ear(1.0, 0.0))
        inner.append(ear(0.68, 0.075))
    yield "Main", join(0.02, *outer)
    yield "Trim", join(0.001, *inner)


def headphones():
    arch = [(1.13 * np.sin(t), -0.28 + 1.38 * np.cos(t), 0.0) for t in np.linspace(-np.pi / 2, np.pi / 2, 21)]
    band = tube(arch, 0.055)
    yield "Trim", lambda p: band(p * A(1, 1, 0.55)) * 0.9
    for s in (1, -1):
        def cup(x, r, thick, soft, s=s):
            def f(p):
                a = np.hypot((p[..., 1] + 0.30), p[..., 2] - 0.02) - r + soft
                b = np.abs(p[..., 0] * s - x) - thick / 2 + soft
                return np.hypot(np.maximum(a, 0), np.maximum(b, 0)) + np.minimum(np.maximum(a, b), 0) - soft
            return f
        yield "Pad", cup(1.04, 0.33, 0.2, 0.09)
        yield "Main", cup(1.18, 0.35, 0.18, 0.08)


def sprout():
    yield "Main", tube([(0, 0.8, 0.05), (0.0, 1.06, 0.05), (0.02, 1.2, 0.05)], (0.05, 0.04, 0.035))
    for s, size, tilt in ((1, 1.0, 26), (-1, 0.82, 34)):
        c = A(0.02 + 0.25 * s * size, 1.26, 0.05)

        def leaf(p, c=c, s=s, size=size):
            q = (p - c) / size
            u = q[..., 0] * s
            w = 0.17 * np.sqrt(np.maximum(1 - (u / 0.29) ** 2, 0)) * (1 - 0.45 * u / 0.29)
            fold = np.abs(q[..., 2]) * 0.35
            d = np.sqrt((u / 0.29) ** 2 + (q[..., 2] / 0.17) ** 2) - 1
            y = np.abs(q[..., 1] - fold + 0.5 * u * u) - 0.02
            return (np.hypot(np.maximum(d * 0.17, 0), np.maximum(y, 0)) + np.minimum(np.maximum(d * 0.17, y), 0) - 0.022) * size * 0.9

        # They lean towards whoever looks from the front.
        yield "Main", turned(turned(leaf, tilt * s, (0.02, 1.2, 0.05)), 38, (0.02, 1.2, 0.05), axis=0)


# Glasses -----------------------------------------------------------------------------

EX, EY = shape.EYE


def front(x, y):
    """The depth of a pair of glasses, which bends less than the face."""
    return 1.055 - 0.16 * np.asarray(x) ** 2


def glasses(outline, width, lens=None, bridge=0.05):
    """outline: around the middle of the eye on the character's left."""
    frames, lenses = [], []
    for s in (1, -1):
        o = (np.asarray(outline) * [s, 1]) + [EX * s, EY]
        d2 = signed(o)
        frames.append(lambda p, d2=d2: np.hypot(d2(p[..., 0], p[..., 1]), p[..., 2] - front(p[..., 0], 0)) - width)
        if lens:
            lenses.append(lambda p, d2=d2: np.maximum(d2(p[..., 0], p[..., 1]), np.abs(p[..., 2] - front(p[..., 0], 0)) - 0.022))
        far = np.abs(o[:, 0]).max()
        frames.append(tube([(far * s, EY + 0.08, front(far, 0)), ((far + 0.09) * s, EY + 0.08, front(far, 0) - 0.08), (0.96 * s, EY + 0.04, 0.42), (0.97 * s, EY - 0.02, 0.2)], width * 0.85))
    near = EX - np.asarray(outline)[:, 0].max()
    frames.append(tube([(-near - 0.01, EY + bridge, front(near, 0)), (0, EY + bridge + 0.045, 1.07), (near + 0.01, EY + bridge, front(near, 0))], width * 0.9))
    yield "Main", join(0.012, *frames)
    if lens:
        yield "Lens", join(0.001, *lenses)


round_glasses = lambda: glasses(shape.ellipse(0, 0, 0.275, 0.275, 40), 0.034)
square_glasses = lambda: glasses(shape.ellipse(0, -0.01, 0.285, 0.225, 48, 4.5), 0.042)
sunglasses = lambda: glasses(shape.ellipse(0, -0.02, 0.29, 0.225, 48, 3.2), 0.036, lens=True, bridge=0.09)
star_glasses = lambda: glasses(shape.resample(shape.star(0, 0.01, 0.40, 0.66), 80), 0.034)


# Under the chin ----------------------------------------------------------------------


def scarf():
    c = A(0, -0.98, 0.14)

    def wrap(p, c, rx, rz, r, turn):
        x, y, z = np.moveaxis(p - c, -1, 0)
        a = np.arctan2(x, z)
        away = np.hypot(x / rx, z / rz)
        d = (away - 1) * np.hypot(x, z) / np.maximum(away, 1e-6)
        return np.hypot(d, (y - 0.05 * np.cos(a + turn)) * 0.95) - r - 0.010 * np.cos(46 * a)

    tail = tube([(0.34, -1.0, 0.82), (0.42, -1.2, 0.9), (0.44, -1.42, 0.88)], (0.13, 0.17, 0.18))
    yield "Main", join(0.03, lambda p: wrap(p, c, 0.66, 0.70, 0.17, 0.4), lambda p: wrap(p, c + A(0, -0.13, 0.03), 0.70, 0.74, 0.15, 2.2))
    yield "Main", lambda p: cut(0.05, lambda q: tail((q - A(0, 0, 0.86)) * A(1, 1, 1.9) + A(0, 0, 0.86)) * 0.6, above(-1.46))(p)
    yield "Trim", lambda p: np.maximum(tail((p - A(0, 0, 0.86)) * A(1, 1, 1.9) + A(0, 0, 0.86)) * 0.6 - 0.012, np.abs(p[..., 1] + 1.35) - 0.04)


def bow_tie():
    loops, knot = bow((0, -0.99, 0.88), 0.42, 0)
    yield "Main", loops
    yield "Main", knot


def bell():
    yield "Main", ring((0, -0.93, 0.22), 0.62, 0.62, 0.13, 0.09, 0.045)
    c = A(0, -1.07, 0.88)
    ball = ellipsoid(c, 0.155)
    slot = join(0.01, tube([c + A(-0.09, -0.05, 0.13), c + A(0.09, -0.05, 0.13)], 0.018), tube([c + A(0, -0.05, 0.15), c + A(0, -0.16, 0.05)], 0.018))
    yield "Gold", join(0.02, cut(0.02, ball, lambda p: -slot(p)), ring(c - A(0, 0.005, 0), 0.155, 0.155, 0.035, 0.03, 0.014))


# name -> (title, anchor, slot, what it covers, colors, pieces)
HEAD, TOP, EYES, NECK = ("head", "headwear"), ("top", "headwear"), ("face", "eyewear"), ("neck", "neckwear")
SCALP = ["scalp"]
THINGS = {
    "beanie": ("ニットぼう", *HEAD, SCALP, dict(Main=RED, Trim=CREAM), beanie),
    "beret": ("ベレーぼう", *HEAD, SCALP, dict(Main=NAVY), beret),
    "cap": ("キャップ", *HEAD, SCALP, dict(Main=NAVY, Trim=CREAM), cap),
    "straw-hat": ("むぎわらぼうし", *HEAD, SCALP, dict(Main="#ecc987", Trim=RED), straw),
    "santa-hat": ("サンタぼうし", *HEAD, SCALP, dict(Main=RED, Trim="#ffffff"), santa),
    "party-hat": ("とんがりぼうし", *TOP, [], dict(Main="#5aa9c9", Trim=CREAM), party),
    "crown": ("おうかん", *TOP, [], dict(Main=GOLD, Trim=RED), crown),
    "flower-crown": ("はなかんむり", *HEAD, [], dict(Main="#ffffff", Trim=GOLD, Leaf=GREEN), flowers),
    "ribbon": ("リボン", *TOP, [], dict(Main=RED), ribbon),
    "cat-ears": ("ねこみみ", *TOP, [], dict(Main=INK, Trim=PINK), cat_ears),
    "sprout": ("ふたば", *TOP, [], dict(Main=GREEN), sprout),
    "soft-headphones": ("ヘッドホン", *HEAD, [], dict(Main=CREAM, Trim=INK, Pad=INK), headphones),
    "round-glasses": ("まるめがね", *EYES, [], dict(Main=INK), round_glasses),
    "square-glasses": ("しかくめがね", *EYES, [], dict(Main=INK), square_glasses),
    "soft-sunglasses": ("サングラス", *EYES, [], dict(Main=INK, Lens="#2a2627"), sunglasses),
    "star-glasses": ("ほしめがね", *EYES, [], dict(Main=GOLD), star_glasses),
    "scarf": ("マフラー", *NECK, [], dict(Main=RED, Trim=CREAM), scarf),
    "bow-tie": ("ちょうネクタイ", *NECK, [], dict(Main=RED), bow_tie),
    "bell": ("すず", *NECK, [], dict(Main=RED, Gold=GOLD), bell),
}

# Those that sway when the head moves.
SWAY = {"sprout": dict(frequency=2.6, dampingRatio=0.3, maxOffset=0.0, maxAngle=14)}


def mesh(field, count):
    """The surface of a field, found on a coarse grid first."""
    import fast_simplification
    import trimesh

    lo, hi, step = A(-1.7, -1.8, -1.7), A(1.7, 2.0, 1.7), 0.08
    grid = lambda lo, n, step: np.stack(np.meshgrid(*[lo[k] + np.arange(n[k]) * step for k in range(3)], indexing="ij"), -1)
    near = np.argwhere(field(grid(lo, ((hi - lo) / step).astype(int) + 1, step)) < step)
    # Off the round numbers that the shapes have: a surface that lies on the points of the grid comes out torn.
    a, b = lo + (near.min(0) - 1) * step + 0.00371, lo + (near.max(0) + 1) * step
    cell = max(CELL * min(1, (b - a).max() / 1.6), 0.008)
    n = ((b - a) / cell).astype(int) + 1
    f = np.concatenate([field(grid(a + A(i * cell, 0, 0), (min(24, n[0] - i), n[1], n[2]), cell)) for i in range(0, n[0], 24)])
    v, t, _, _ = marching_cubes(np.clip(f, -0.1, 0.1), 0, spacing=(cell,) * 3)
    m = trimesh.Trimesh(v + a, t)
    if m.volume < 0:
        m.invert()
    trimesh.smoothing.filter_taubin(m, iterations=6)
    if len(m.faces) > count:
        v, t = fast_simplification.simplify(m.vertices.astype("f4"), m.faces.astype("i4"), target_count=count, agg=3)
        return v.astype(float), t
    return np.asarray(m.vertices), np.asarray(m.faces)


def build(name):
    """The pieces of a thing as (material, positions, faces)."""
    pieces = [(material, field) for material, field in THINGS[name][5]()]
    return [(material, *mesh(field, 14000 // len(pieces))) for material, field in pieces]
