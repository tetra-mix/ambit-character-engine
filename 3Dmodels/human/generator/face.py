"""Eyes, brows, mouths, noses and cheeks: flat shapes that follow the head surface.

A piece is (material, xy, lift, faces, shade, closed) in local coordinates of one side:
x points away from the nose and y up. `closed` is (xy, lift) with the eyes shut.
"""

import numpy as np

import shape
from shape import ellipse, heart, patch, star, stroke

# Eyes --------------------------------------------------------------------------------


def outline(w, top, bottom, power=2.2, tilt=0.0, lid=None, slant=0.0, n=96):
    """An eye opening. tilt raises the outer corner; lid cuts the top at a height."""
    t = np.linspace(0, 2 * np.pi, n, endpoint=False)
    c, s = np.cos(t), np.sin(t)
    x = w * np.sign(c) * np.abs(c) ** (2 / power)
    y = np.where(s > 0, top, bottom) * np.sign(s) * np.abs(s) ** (2 / power)
    y = y + tilt * x / w
    if lid is not None:
        y = np.minimum(y, lid + slant * x / w)
    return np.stack([x, y], 1)


def clip(circle, centre, border, margin):
    """Shrink a star-shaped outline so that it stays inside another one."""
    from shapely.geometry import Polygon

    p = Polygon(circle).intersection(Polygon(border).buffer(-margin))
    return np.array(p.exterior.coords)[:-1]


class Eye:
    def __init__(self, w, drop=-0.05, sag=0.045):
        self.w, self.drop, self.sag, self.pieces = w, drop, sag, []

    def closed_y(self, x):
        """The line of a shut eye: a gentle bowl."""
        return self.drop + self.sag * (np.asarray(x) / self.w) ** 2

    def fill(self, material, points, lift, centre=None, puff=0.0, shade=None, squash=0.02, count=48, stay=0.015, widen=1.0):
        xy, h, f = patch(points, lift, centre, puff, count)
        middle = (xy[:, 1].min() + xy[:, 1].max()) / 2
        shut = np.stack([xy[:, 0] * widen, self.closed_y(xy[:, 0]) + (xy[:, 1] - middle) * squash], 1)
        self.pieces.append((material, xy, h, f, None if shade is None else shade(xy), (shut, h + stay)))
        return self

    def line(self, points, width, lift=0.02, shut=None, material="EyeLine", count=28, **more):
        xy, h, f = stroke(points, width, lift, count, **more)
        if shut is None:
            p = np.asarray(points, float)
            x = np.linspace(p[0, 0], p[-1, 0], 9)
            shut = np.stack([x, self.closed_y(x)], 1)
        sxy, sh, _ = stroke(shut, width, lift, count, **more)
        self.pieces.append((material, xy, h, f, None, (sxy, np.where(sh > 0, sh + 0.023, sh))))
        return self

    def glints(self, *spots, lift=0.028):
        for x, y, r in spots:
            self.fill("Glint", ellipse(x, y, r, r * 1.12), lift, count=24)
        return self


def upper(border, inner=0.0, outer=0.0):
    """The upper edge of an outline from the inner to the outer corner."""
    i, o = border[:, 0].argmin(), border[:, 0].argmax()
    loop = np.roll(border, -o, 0)
    top = loop[: (i - o) % len(border) + 1][::-1]
    if inner or outer:
        top = top[round(len(top) * inner) : len(top) - round(len(top) * outer)]
    return top[np.linspace(0, len(top) - 1, 9).round().astype(int)]


def lash_width(size, inner=0.45, tip=0.25):
    return lambda s: size * (inner + (1 - inner) * shape.smooth(0, 0.6, s)) * (tip + (1 - tip) * shape.smooth(1, 0.86, s))


def iris_shade(cy, r, dark=0.42):
    """Dark under the lid, bright at the bottom. Grey only, so any iris colour works."""
    return lambda xy: dark + (1 - dark) * shape.smooth(cy + r * 0.75, cy - r * 0.8, xy[:, 1])


def layered(border, iris, look=0.0, pupil=0.45, lash=0.036, wing=None, glints=True, margin=0.004, pupil_shape=None, sag=0.045, drop=None):
    """White, iris, pupil, glints and an upper line."""
    w = np.abs(border[:, 0]).max()
    low = border[:, 1].min()
    e = Eye(w, low * 0.45 if drop is None else drop, sag)
    rx, ry = iris
    cy = look
    e.fill("EyeWhite", border, 0.012)
    ring = clip(ellipse(-0.008, cy, rx, ry), None, border, margin)
    e.fill("Iris", ring, 0.018, shade=iris_shade(cy, ry))
    if pupil_shape is None and pupil:
        pupil_shape = ellipse(-0.008, cy, rx * pupil, ry * pupil * 1.05)
    if pupil_shape is not None:
        e.fill("EyeLine", clip(pupil_shape, None, border, margin), 0.023)
    top = upper(border)
    if wing is not None:
        top = np.vstack([top, top[-1] + np.asarray(wing)])
    shut = None
    if wing is not None:
        x = np.linspace(top[0, 0], w, 9)
        shut = np.vstack([np.stack([x, e.closed_y(x)], 1), [w + wing[0], e.closed_y(w) + wing[1] * 0.4]])
    e.line(top, lash_width(lash), 0.027, shut)
    if glints:
        e.glints((-0.008 - rx * 0.35, cy + ry * 0.38, rx * 0.27), (-0.008 + rx * 0.36, cy - ry * 0.42, rx * 0.14))
    return e


def lashes(e, border, at, length=0.05, width=0.018):
    """Separate lashes along the upper edge, pointing outward."""
    top = shape.curve(upper(border), 60)
    for s, angle in at:
        p = top[int(s * 59)]
        d = np.array([np.cos(np.radians(angle)), np.sin(np.radians(angle))]) * length
        y = e.closed_y(p[0])
        q = np.array([p[0], y])
        down = np.array([d[0], -abs(d[1]) * 0.7])
        bend = np.array([-d[1], d[0]]) * -0.12
        e.line([p, p + d * 0.5 + bend, p + d], width, 0.025, [q, q + down * 0.5, q + down], taper=(1, 0.2), count=10)
    return e


def eyes():
    out = {}

    def solid(rx, ry, power=2.0, glint=None, squash=0.15, material="Iris"):
        e = Eye(rx * 1.05, -0.03, 0.02)
        e.fill(material, ellipse(0, 0, rx, ry, power=power), 0.014, puff=0.012, squash=squash, widen=1.35)
        return e.glints(*(glint or []), lift=0.034)

    out["pill"] = "たて長", solid(0.078, 0.185, 3.2, [(-0.004, 0.1, 0.036)])
    out["dot"] = "点", solid(0.075, 0.08, glint=[(-0.02, 0.028, 0.02)], squash=0.3)
    e = Eye(0.13, -0.03, 0.03)
    e.fill("Iris", ellipse(0, 0, 0.125, 0.165), 0.014, puff=0.01, squash=0.14, shade=iris_shade(0, 0.165, 0.3))
    out["round"] = "まる", e.glints((-0.04, 0.065, 0.04), (0.045, -0.07, 0.02), lift=0.034)

    b = outline(0.165, 0.175, 0.17, 2.2)
    out["big"] = "ぱっちり", layered(b, (0.128, 0.155), 0.0, wing=(0.028, 0.012), lash=0.042)
    b = outline(0.18, 0.115, 0.105, 1.9, tilt=0.02)
    out["almond"] = "アーモンド", layered(b, (0.102, 0.12), 0.005, wing=(0.04, 0.02))
    b = outline(0.17, 0.145, 0.145, 2.2, tilt=-0.045)
    out["droopy"] = "たれ目", layered(b, (0.12, 0.14), -0.005, wing=(0.04, -0.03), lash=0.042)
    b = outline(0.18, 0.115, 0.12, 2.0, tilt=0.06)
    out["upturned"] = "つり目", layered(b, (0.105, 0.128), 0.0, wing=(0.05, 0.042), lash=0.044)
    b = outline(0.17, 0.15, 0.14, 2.3, lid=0.035, slant=-0.02)
    out["sleepy"] = "ねむそう", layered(b, (0.118, 0.14), -0.005, lash=0.046, glints=False).glints((-0.045, -0.015, 0.024))
    b = outline(0.17, 0.15, 0.125, 2.6, lid=0.03, slant=0.012)
    out["flat"] = "ジト目", layered(b, (0.088, 0.1), 0.0, pupil=0.5, lash=0.05, glints=False)
    b = outline(0.175, 0.155, 0.13, 2.0, tilt=0.045)
    out["cat"] = "ねこ目", layered(b, (0.135, 0.145), 0.0, pupil_shape=ellipse(-0.008, 0, 0.026, 0.105), wing=(0.048, 0.035), lash=0.042)
    b = outline(0.175, 0.19, 0.185, 2.2)
    e = layered(b, (0.142, 0.172), 0.0, pupil=0.42, lash=0.046, wing=(0.03, 0.008), glints=False)
    out["sparkle"] = "きらきら", e.glints((-0.058, 0.075, 0.044), (0.052, 0.045, 0.02), (0.05, -0.085, 0.03), (-0.045, -0.095, 0.015))
    b = outline(0.165, 0.165, 0.16, 2.2)
    e = layered(b, (0.128, 0.15), 0.0, wing=(0.025, 0.01), lash=0.04)
    out["lashes"] = "まつげ", lashes(e, b, [(0.62, 62), (0.77, 44), (0.91, 22)], 0.07, 0.02)
    b = outline(0.17, 0.18, 0.175, 2.2)
    e = layered(b, (0.138, 0.162), 0.0, pupil=0, lash=0.042, glints=False)
    e.fill("Glint", star(-0.008, 0.0, 0.088, 0.48), 0.027, centre=(-0.008, 0), count=80)
    out["star"] = "ほし", e
    e = layered(b, (0.138, 0.162), 0.0, pupil=0, lash=0.042, glints=False)
    e.fill("Glint", heart(-0.008, 0.005, 0.082), 0.027, centre=(-0.008, 0.005), count=80)
    out["heart"] = "ハート", e
    b = outline(0.16, 0.14, 0.14, 2.1)
    e = layered(b, (0.07, 0.082), 0.012, pupil=0.5, lash=0.034, glints=False)
    out["tiny"] = "さんぱく", e.glints((-0.03, 0.035, 0.016))
    e = Eye(0.15, -0.02, 0.0)
    arc = [(-0.135, -0.045), (-0.075, 0.035), (0, 0.062), (0.075, 0.035), (0.135, -0.045)]
    out["smile"] = "にっこり", e.line(arc, 0.045, 0.012, taper=(0.55, 0.55))
    e = Eye(0.15, -0.02, 0.0)
    out["narrow"] = "糸目", e.line([(-0.14, -0.012), (0, 0.014), (0.15, -0.004)], 0.036, 0.012,
                                [(-0.14, 0.0), (0, -0.03), (0.15, 0.0)], taper=(0.5, 0.5))
    return out


# Brows -------------------------------------------------------------------------------


def brows():
    """Each brow is a line: points and width. Local origin is 0.30 above the eye."""

    def make(points, width, **more):
        xy, h, f = stroke(points, width, 0.008, 28, puff=0.018, **more)
        return [("Brow", xy, h, f, None, None)]

    wide = lambda size, peak=0.35, tail=0.15: lambda s: size * (0.55 + 0.45 * shape.smooth(0, peak, s)) * (tail + (1 - tail) * shape.smooth(1, peak, s))
    arc = lambda w, up, tilt=0.0, bend=0.0: [(-w, -up + tilt), (-w * 0.35, up * 0.55 + tilt * 0.35), (w * 0.35 + bend, up * 0.7 - tilt * 0.35), (w, -up - tilt)]
    return {
        "natural": ("ナチュラル", make(arc(0.15, 0.018), wide(0.05))),
        "straight": ("まっすぐ", make([(-0.15, 0), (0, 0.004), (0.15, -0.004)], wide(0.052, tail=0.45))),
        "arch": ("アーチ", make(arc(0.155, 0.04), wide(0.038))),
        "round": ("まろ眉", make([(-0.045, 0), (0.045, 0)], 0.075, taper=(1, 1))),
        "thick": ("太眉", make(arc(0.15, 0.015), wide(0.085, tail=0.5))),
        "thin": ("細眉", make(arc(0.16, 0.03), 0.02, taper=(0.6, 0.3))),
        "worried": ("困り眉", make([(-0.13, 0.05), (0, 0.015), (0.14, -0.045)], wide(0.046))),
        "angry": ("きりっ", make([(-0.15, -0.055), (0, 0.0), (0.1, 0.045), (0.155, 0.03)], wide(0.055))),
        "short": ("短め", make([(-0.075, -0.004), (0, 0.01), (0.08, -0.004)], wide(0.055, tail=0.4))),
        "sharp": ("山形", make([(-0.15, -0.025), (0.03, 0.035), (0.06, 0.035), (0.16, -0.03)], wide(0.046, 0.5, 0.1))),
        "long": ("長め", make([(-0.18, -0.006), (-0.05, 0.028), (0.09, 0.024), (0.21, -0.045)], wide(0.04))),
        "soft": ("ふんわり", make(arc(0.13, 0.022), 0.066, taper=(0.65, 0.5))),
        "slit": ("ライン入り", make([(-0.15, -0.02), (-0.05, 0.012), (0.045, 0.026)], wide(0.052, 0.3, 0.85), round_ends=False)
                 + make([(0.075, 0.027), (0.12, 0.012), (0.165, -0.02)], lambda s: 0.046 * (1 - 0.75 * s), round_ends=False)),
        "wavy": ("ゆるゆる", make([(-0.15, -0.01), (-0.09, 0.02), (-0.01, -0.006), (0.07, 0.02), (0.15, -0.012)], 0.036, taper=(0.7, 0.5))),
    }


# Mouths ------------------------------------------------------------------------------


def mouths():
    """Not mirrored: x runs from the character's right (-) to the left (+)."""

    def line(points, width=0.026, lift=0.008, **more):
        return "Mouth", *stroke(points, width, lift, 36, puff=0.008, **more), None, None

    def fill(material, points, lift, centre=None, count=64, shade=None):
        xy, h, f = patch(points, lift, centre, 0, count)
        return material, xy, h, f, None if shade is None else shade(xy), None

    def bowl(w, depth, top=0.0, power=2.0):
        """An open mouth: nearly flat top, round bottom."""
        x = np.linspace(-w, w, 25)
        low = -depth * (1 - np.abs(x / w) ** power) ** (1 / power)
        high = -top * (1 - (x / w) ** 2)
        return np.vstack([np.stack([x, low], 1), np.stack([x, high], 1)[::-1][1:-1]])

    def inside(points, border, margin=0.008):
        return clip(points, None, border, margin)

    def open_mouth(border, tongue=None, teeth=None):
        c = border.mean(0)
        parts = [fill("MouthInner", border, 0.008, c)]
        if tongue:
            t = inside(ellipse(*tongue), border)
            parts.append(fill("Tongue", t, 0.013, t.mean(0)))
        if teeth:
            top = border[:, 1].max()
            box = np.array([(-1, top - teeth), (1, top - teeth), (1, top + 1), (-1, top + 1)])
            t = inside(box, border)
            t = shape.resample(t, 90)
            parts.append(fill("Teeth", t, 0.014, t.mean(0), 90))
        loop = np.vstack([border, border[:1]])
        parts.append(line(shape.resample(loop[:-1], 40)[list(range(40)) + [0]], 0.012, 0.014, taper=(1, 1), round_ends=False))
        return parts

    smile = [(-0.1, 0.018), (-0.05, -0.014), (0, -0.024), (0.05, -0.014), (0.1, 0.018)]
    big = bowl(0.15, 0.15, 0.015)
    grin = bowl(0.17, 0.115, 0.03, 2.2)
    small = bowl(0.085, 0.085, 0.008)
    fang = np.array([(0.035, -0.012), (0.075, -0.004), (0.058, -0.052)])
    return {
        "smile": ("ほほえみ", [line(smile)]),
        "tiny": ("ちょこん", [line([(-0.04, 0.008), (0, -0.008), (0.04, 0.008)], 0.024, taper=(0.6, 0.6))]),
        "flat": ("まっすぐ", [line([(-0.075, 0), (0.075, 0)], 0.024, taper=(0.7, 0.7))]),
        "cat": ("ねこ口", [line([(-0.12, 0.022), (-0.09, -0.016), (-0.05, -0.022), (-0.012, -0.004), (0, 0.022)], 0.024, taper=(0.5, 0.8)),
                        line([(0, 0.022), (0.012, -0.004), (0.05, -0.022), (0.09, -0.016), (0.12, 0.022)], 0.024, taper=(0.8, 0.5))]),
        "open": ("わらう", open_mouth(big, (0, -0.15, 0.085, 0.07))),
        "grin": ("にかっ", open_mouth(grin, None, 0.055)),
        "small-open": ("あ", open_mouth(small, (0, -0.085, 0.05, 0.036))),
        "oh": ("お", open_mouth(ellipse(0, -0.01, 0.05, 0.062))),
        "pout": ("への字", [line([(-0.08, -0.02), (-0.03, 0.01), (0.03, 0.01), (0.08, -0.02)])]),
        "smirk": ("にやり", [line([(-0.085, -0.012), (-0.01, -0.018), (0.06, 0.002), (0.105, 0.038)], 0.027, taper=(0.35, 0.6))]),
        "fang": ("やえば", [line(smile), fill("Teeth", shape.resample(fang, 40), 0.014, fang.mean(0), 40)]),
        "tongue": ("ぺろ", [line(smile), fill("Tongue", bowl(0.04, 0.062) + [0.035, -0.022], 0.011, (0.035, -0.045))]),
        "wavy": ("あわわ", [line([(-0.11, 0), (-0.07, 0.022), (-0.025, -0.016), (0.02, 0.02), (0.065, -0.016), (0.11, 0.008)], 0.024, taper=(0.7, 0.7))]),
        "triangle": ("さんかく", open_mouth(shape.resample([(-0.075, -0.055), (0.075, -0.055), (0, 0.055)], 60))),
        "lips": ("くちびる", [
            ("Cheek", *patch(np.vstack([shape.curve([(-0.085, 0), (-0.03, 0.034), (0, 0.024), (0.03, 0.034), (0.085, 0)], 40),
                                         shape.curve([(0.085, 0), (0.04, -0.038), (0, -0.046), (-0.04, -0.038), (-0.085, 0)], 40)[1:-1]]), 0.006, (0, -0.002), 0.022, 64), None, None),
            line([(-0.08, 0.001), (-0.03, -0.004), (0, 0.002), (0.03, -0.004), (0.08, 0.001)], 0.01, 0.026, taper=(0.4, 0.4))]),
    }


# Noses -------------------------------------------------------------------------------


def noses():
    """Skin-coloured bumps, shaded underneath, or simple drawn marks."""

    def bump(points, height, centre=None, under=0.8, count=56, tip=None):
        o = shape.resample(points, count)
        c = o.mean(0) if centre is None else np.asarray(centre, float)
        k = np.linspace(0, 1, 11)[1:]
        tip = c if tip is None else np.asarray(tip, float)
        xy = np.concatenate([[tip], *(c + (o - c) * t + (tip - c) * (1 - t) ** 1.5 for t in k)])
        h = np.concatenate([[height], *(np.full(count, height * (np.cos(np.pi * t) + 1) / 2 - 0.006 * t**6) for t in k)])
        low, high = o[:, 1].min(), o[:, 1].max()
        t = (xy[:, 1] - low) / (high - low)
        edge = np.concatenate([[0], *(np.full(count, t) for t in k)])
        shade = 1 - (1 - under) * shape.smooth(0.5, 0.08, t) * shape.smooth(1.0, 0.7, edge)
        return "Skin", xy, h, shape.fan(10, count), shade, None

    def mark(points, width=0.02, **more):
        return "Mouth", *stroke(points, width, 0.006, 20, puff=0.006, **more), None, None

    def dots(gap, r):
        return [("Mouth", *patch(ellipse(s * gap, 0, r, r * 0.8, 24), 0.006, count=24, rings=3), None, None) for s in (-1, 1)]

    drop = lambda w, up, low: np.vstack([ellipse(0, 0, w, low)[24:], ellipse(0, 0, w, up)[:24]])
    return {
        "button": ("ちょこん", [bump(ellipse(0, 0, 0.055, 0.045), 0.045, under=0.72)]),
        "round": ("だんご", [bump(ellipse(0, 0, 0.085, 0.07), 0.075, under=0.72)]),
        "drop": ("すっきり", [bump(drop(0.055, 0.16, 0.045), 0.065, (0, 0), 0.7)]),
        "tall": ("高め", [bump(drop(0.062, 0.24, 0.05), 0.105, (0, 0), 0.66)]),
        "wide": ("横広", [bump(ellipse(0, 0, 0.1, 0.05), 0.05, under=0.7)]),
        "upturned": ("上向き", [bump(ellipse(0, 0, 0.06, 0.055), 0.07, under=0.68, tip=(0, 0.018))]),
        "pointed": ("つん", [bump(shape.resample([(-0.055, -0.04), (0.055, -0.04), (0, 0.09)], 56), 0.085, (0, -0.012), 0.66)]),
        "dot": ("点", [("Mouth", *patch(ellipse(0, 0, 0.017, 0.014, 24), 0.006, count=24, rings=3), None, None)]),
        "nostrils": ("ぽちぽち", dots(0.026, 0.0105)),
        "line": ("くの字", [mark([(0.008, 0.045), (-0.022, -0.012), (0.012, -0.018)], 0.017, taper=(0.4, 0.8))]),
        "curve": ("ゆみ形", [mark([(-0.032, 0.008), (0, -0.012), (0.032, 0.008)], 0.018, taper=(0.5, 0.5))]),
        "animal": ("どうぶつ", [("Mouth", *patch(shape.resample([(-0.045, 0.022), (0.045, 0.022), (0.03, -0.004), (0, -0.026), (-0.03, -0.004)], 40), 0.006, (0, 0.002), 0.022, 40), None, None)]),
    }


# Cheeks ------------------------------------------------------------------------------


def cheeks():
    """Mirrored. Local origin is on the cheek below the eye."""
    fill = lambda points, material="Cheek", centre=None, lift=0.011, count=48: (material, *patch(points, lift, centre, 0.003, count), None, None)
    line = lambda points, width=0.016, material="Cheek": (material, *stroke(points, width, 0.010, 12, puff=0.004, taper=(0.7, 0.7)), None, None)
    dot = lambda x, y, r=0.013, material="Mouth": (material, *patch(ellipse(x, y, r, r, 20), 0.012, count=20, rings=2), None, None)
    spiral = [(0.075 * k * np.cos(a), 0.065 * k * np.sin(a)) for a in np.linspace(0, 4.4 * np.pi, 30) for k in [a / (4.4 * np.pi)]]
    flower = [(0.034 * np.cos(a), 0.034 * np.sin(a)) for a in np.radians(np.arange(5) * 72 + 90)]
    return {
        "oval": ("だえん", [fill(ellipse(0, 0, 0.105, 0.062))]),
        "round": ("まる", [fill(ellipse(0, 0, 0.085, 0.082))]),
        "large": ("大きめ", [fill(ellipse(0.02, 0, 0.15, 0.1))]),
        "small": ("小さめ", [fill(ellipse(0.01, 0, 0.055, 0.04))]),
        "heart": ("ハート", [fill(heart(0, 0, 0.085), centre=(0, 0.005), count=80)]),
        "star": ("ほし", [fill(star(0, 0, 0.1, 0.5), centre=(0, 0), count=80)]),
        "lines": ("てれ", [line([(x - 0.018, -0.045), (x + 0.018, 0.045)]) for x in (-0.055, 0, 0.055)]),
        "freckles": ("そばかす", [dot(x, y) for x, y in [(-0.09, 0.012), (-0.045, -0.02), (-0.03, 0.03), (0.015, 0.0), (0.055, 0.032), (0.07, -0.018)]]),
        "blush-freckles": ("ほおとそばかす", [fill(ellipse(0, 0, 0.12, 0.07))] + [(m, xy, h + 0.007, f, s, c) for m, xy, h, f, s, c in (dot(x, y) for x, y in [(-0.055, 0.012), (0, -0.018), (0.012, 0.028), (0.06, 0.004)])]),
        "swirl": ("うずまき", [line(spiral[2:], 0.017)][:0] + [("Cheek", *stroke(spiral[2:], 0.018, 0.010, 70, puff=0.004, taper=(0.8, 0.8)), None, None)]),
        "flower": ("はな", [fill(ellipse(x * 1.25, y * 1.25, 0.034, 0.034, 28), count=28) for x, y in flower] + [("Teeth", *patch(ellipse(0, 0, 0.024, 0.024, 24), 0.018, count=24, rings=3), None, None)]),
        "bandage": ("ばんそうこう", [fill(shape.resample(ellipse(0, 0, 0.115, 0.042, power=5, turn=-18), 64), count=64),
                                  ("Teeth", *patch(ellipse(0, 0, 0.036, 0.034, power=6, turn=-18), 0.017, count=40, rings=3), None, None)]),
    }
