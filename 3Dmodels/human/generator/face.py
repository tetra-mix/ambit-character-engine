"""Eyes, brows, mouths, noses and cheeks: flat shapes that follow the head surface.

A piece is (material, xy, lift, faces, shade, closed) in local coordinates of one side:
x points away from the nose and y up. `closed` is (xy, lift) with the eyes shut.
"""

import numpy as np

import shape
from shape import ellipse, heart, patch, star, stroke

# Eyes --------------------------------------------------------------------------------
# The Soft Boy's eye is a tall black pill with one round light. The others keep to that
# vocabulary: one dark, simple shape per eye, few lights, and thick rounded lines.


def capsule(w, h, n=24):
    a = np.linspace(0, np.pi, n)
    top = np.stack([w * np.cos(a), h - w + w * np.sin(a)], 1)
    return np.vstack([top, -top])


def turn(points, degrees):
    a = np.radians(degrees)
    return np.asarray(points) @ [[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]]


def cut(points, border):
    """The part of an outline inside another one."""
    from shapely.geometry import Polygon

    return np.array(Polygon(points).intersection(Polygon(border)).exterior.coords)[:-1]


def below(y, slant=0.0):
    """A half plane, to cut a lid. slant raises its edge towards the outer corner."""
    return [(-1, -1), (1, -1), (1, y + slant), (-1, y - slant)]


def polar(xy, centre, count):
    """For the vertices of a patch: the share of the way to the outline, and the direction of their spoke."""
    rings = (len(xy) - 1) // count - 1
    o = xy[-count:] - centre
    size = np.maximum(np.abs(o).max(0), 1e-9)
    angle = np.arctan2(o[:, 1] / size[1], o[:, 0] / size[0])
    k = np.concatenate([[0], np.repeat(np.linspace(0, 1, rings + 1)[1:], count), np.ones(count)])
    return k, np.concatenate([[0], np.tile(angle, rings + 1)])


class Eye:
    """Layers of an eye and what they become in every expression.

    An eye only decides how a face looks at rest. The expressions are the same for all of them:
    Blink closes it, Smile makes an arch, Surprise opens it wide and Worry lowers the outer corner.
    The others are in LIDS, FOLDS and SIZES. A picture mixes four of them at most.
    """

    THICK = 0.044
    # An upper lid comes down: how high it is in the middle, as a share of the half height, how much it rises
    # towards the outer corner, and how far the lower lid is from the middle, or None.
    LIDS = {"Drowsy": (0.0, -0.16, None), "Pout": (0.42, 0.5, None), "Flat": (0.12, 0.0, None), "Sly": (0.2, 0.42, 0.5)}
    # The eye becomes a line.
    FOLDS = {"Proud": lambda x: 0.03 - 0.075 * (1 - (x / 0.13) ** 2), "Yawn": lambda x: -0.01 - 0.3 * x - 1.6 * x**2}
    # It opens, and gets this much larger.
    SIZES = {"Sparkle": 1.16, "Teary": 1.1, "Scared": 0.56}

    def __init__(self, w=0.112, wide=None):
        """w: half-width when shut. wide: half-axes of a surprised eye that is a line or half shut at rest."""
        self.w, self.wide, self.pieces = w, wide, []
        self.edge, self.slope = 0.04, 0.42

    def shut(self, x):
        return -0.035 - 0.03 * (1 - (x / self.w) ** 2)

    @staticmethod
    def arch(x):
        return -0.045 + 0.115 * (1 - (x / 0.12) ** 2)

    def lid(self, x):
        """The upper edge of a worried eye."""
        return self.edge - self.slope * x

    def open(self, xy):
        """Where a surprised eye takes a point near its edge."""
        return xy * [1.2, 1.16] + [0, 0.012]

    def broad(self, least=0.108):
        """How much wider a narrow eye gets in most expressions, which need room."""
        return 1.0 if self.wide else max(1.0, least / self.width)

    def lidded(self, xy, name, margin=0.0):
        """Takes what is behind the lids to their edges."""
        high, slope, low = self.LIDS[name]
        half = self.wide[1] if self.wide else self.half
        out = xy * [self.broad(), 1]
        out[:, 1] = np.minimum(out[:, 1], high * half + slope * xy[:, 0] - margin)
        if low is not None:
            out[:, 1] = np.maximum(out[:, 1], -low * half + margin)
        return out

    def fill(self, points, lift=0.006, material="Iris", centre=None, puff=0.004, shade=None, count=48, main=False, pupil=False):
        xy, h, f = patch(points, lift, centre, puff, count)
        if main:
            size = np.abs(xy).max(0)
            self.width, self.half = size
            self.edge, self.slope = max(0.4 * xy[:, 1].max(), 0.04), 0.06 / size[0]
        centre = xy[0]
        k, angle = polar(xy, centre, count)
        c, s = np.cos(angle), np.sin(angle)
        bar = k / (np.abs(c) ** 5 + np.abs(s) ** 5) ** 0.2  # the piece as a bar with round ends
        inside = 1 if main else 0.25

        def fold(line, w, thick):
            x = bar * c * (w if main else min(w * 0.7, np.abs(xy[:, 0]).max()))
            slope = (line(x + 0.001) - line(x - 0.001)) / 0.002
            # Raised while it folds: a flat fold over the round face would cut into it.
            return np.stack([x, line(x) + bar * s * thick / 2 * inside * np.sqrt(1 + slope**2)], 1), np.where(h > 0, 0.028 if main else 0.012, h)

        if self.wide and main:
            wide = np.stack([k * c * self.wide[0], k * s * self.wide[1]], 1)
        elif pupil:
            wide = self.open(centre + (xy - centre) * 0.72)
        else:
            wide = self.open(xy)
        worry = xy * [1, 0.94]
        worry[:, 1] = np.minimum(worry[:, 1], self.lid(xy[:, 0]) - (0 if main else 0.018))
        self.pieces.append((material, xy, h, f, None if shade is None else shade(xy), {
            "Blink": fold(self.shut, self.w, self.THICK), "Smile": fold(self.arch, 0.13, 0.056),
            "Surprise": (wide, h + 0.008 * (h > 0)), "Worry": (worry, h + 0.004 * (h > 0)),
            **self.others(wide if self.wide and main else xy, h, 0 if main else 0.018),
            **{name: fold(line, 0.13, 0.05) for name, line in self.FOLDS.items()}}))
        if pupil:  # A large one, on which the light can be seen.
            targets = self.pieces[-1][5]
            targets.update({name: (xy * min(1.45, 0.092 / np.abs(xy[:, 0]).max()), targets[name][1]) for name in ("Sparkle", "Teary")})
        return self

    def others(self, xy, h, margin=0.0):
        up = h + 0.006 * (h > 0)
        # Pouting brings the cheeks out, just under the eyes.
        return {**{name: (self.lidded(xy, name, margin), up + 0.006 * (h > 0) * (name == "Pout")) for name in self.LIDS}, **{name: (xy * [size * (1 if name == "Scared" else self.broad()), size], up) for name, size in self.SIZES.items()}}

    def light(self, x, y, r, tall=1.0, lift=0.016, points=None, rest=1.0):
        """rest=0 hides it behind the line of an eye that is shut at rest."""
        self.fill(ellipse(x, y, r, r * tall) if points is None else points, lift, "Glint", (x, y), 0.002, count=24 if points is None else 80)
        material, xy, h, f, shade, targets = self.pieces.pop()
        size = np.abs(xy - [x, y]).max()
        down = np.array([x * 0.8, min(y, self.lid(x * 0.8) - size * 0.85 - 0.03)])
        targets["Worry"] = down + (xy - [x, y]) * 0.85, h + 0.004 * (h > 0)
        if self.wide:
            a, b = self.wide
            targets["Surprise"] = [-0.18 * a, 0.4 * b] + (xy - [x, y]) * 0.39 * a / size, h + 0.016 * (h > 0)
        at, own = (np.array([-0.18 * self.wide[0], 0.4 * self.wide[1]]), 0.36 * self.wide[0]) if self.wide else (np.array([x, y]), size)
        near = (xy - [x, y]) / size
        up = h + 0.012 * (h > 0)
        for name, (high, slope, low) in self.LIDS.items():
            half = self.wide[1] if self.wide else self.half
            r = min(own, 0.034) * (0.8 if low else 1)
            y0 = min(at[1], high * half + slope * at[0] - r - 0.022)
            targets[name] = [at[0], y0 if low is None else max(y0, r + 0.02 - low * half)] + near * r, up + 0.006 * (h > 0) * (name == "Pout")
        for name, size in self.SIZES.items():
            targets[name] = at * size + near * own * size, up
        # The first light of an eye turns into a star or gets large, whatever it was.
        if not any(p[0] == "Glint" for p in self.pieces):
            half = self.wide[1] if self.wide else self.half
            width = self.wide[0] if self.wide else self.width * self.broad()
            turn = np.arctan2(near[:, 1], near[:, 0])
            k = np.abs(np.cos(2 * turn))
            r = 0.92 * width
            targets["Sparkle"] = [0, 0.25 * half] + near / np.maximum(np.hypot(*near.T).max(), 1e-9) * (r * (0.3 + 0.7 * k**3.5))[:, None], up
            targets["Teary"] = [-0.1 * width, 0.38 * half] + near * 0.56 * width, up
        if not rest:
            xy = (xy - [x, y]) * 0.1 + self.pieces[0][1][len(self.pieces[0][1]) // 2]
            h = np.minimum(h, 0.003)
            targets.update({k: (xy, h) for k in ("Blink", "Smile", "Worry", *self.FOLDS)})
        self.pieces.append((material, xy, h, f, shade, targets))
        return self

    def line(self, points, width, lift=0.008, shut=None, count=28, taper=(0.8, 0.8), main=False, extra=None):
        """main: the line is the eye itself. extra: points in other expressions, for a line beside the eye."""
        draw = lambda p, w, up=0.0, t=taper: (lambda q: (q[0], np.where(q[1] > 0, q[1] + up, q[1])))(stroke(p, w, lift, count, puff=0.004, taper=t))
        xy, h, f = stroke(points, width, lift, count, puff=0.004, taper=taper)
        x = np.linspace(-1, 1, 9)
        across = lambda w, y: np.stack([x * w, y(x * w)], 1)
        w = self.w if main else self.w * 0.95
        targets = {"Blink": draw(across(w, self.shut) if shut is None else shut, min(width, self.THICK), 0.018),
                   "Smile": draw(across(0.12, self.arch), 0.056 if main else 0.03, 0.02),
                   "Worry": draw(across(0.115 if main else 0.12, (lambda x: -0.01 - 0.42 * x - 1.2 * x**2) if main else lambda x: self.lid(x) + 0.006), width, 0.018)}
        if main:
            t = np.repeat(np.linspace(0, 1, len(xy) // 7), 7)
            side = np.tile([-1, -1, -0.6, 0, 0.6, 1, 1], len(xy) // 7)
            targets["Surprise"] = np.stack([-self.wide[0] * np.cos(np.pi * t), self.wide[1] * side * np.sin(np.pi * t)], 1), np.where(h > 0, h + 0.014, h)
        else:
            a = np.radians(np.linspace(140, 40, 9))
            rx, ry = np.multiply(self.wide or (0.13, 0.172), 0.88)
            targets["Surprise"] = draw(np.stack([rx * np.cos(a), ry * np.sin(a)], 1), width * 0.8, 0.014)
        half = self.wide[1] if self.wide else self.half
        for name, fold in self.FOLDS.items():
            targets[name] = draw(across(0.125, fold), 0.05 if main else 0.03, 0.02)
        if main:
            targets.update(self.others(targets["Surprise"][0], np.where(h > 0, h + 0.006, h)))
        else:
            for name, (high, slope, _) in self.LIDS.items():
                targets[name] = draw(across(0.115, lambda x: high * half + slope * x + 0.006), width, 0.018)
            for name, size in self.SIZES.items():
                targets[name] = targets["Surprise"][0] * size, targets["Surprise"][1]
        targets.update({k: draw(p, width, 0.028 if k == "Blink" else 0.022) for k, p in (extra or {}).items()})
        self.pieces.append(("EyeLine", xy, h, f, None, targets))
        return self

    def lashes(self, *tips, width=0.032):
        """Short thick lashes: (start, end) of each. In every expression they stay at the outer corner."""
        for i, (a, b) in enumerate(tips):
            a, b = np.asarray(a, float), np.asarray(b, float)
            bent = lambda a, b: [a, (a + b) / 2 + [0.006, -0.006], b]
            hang = lambda line, w, d: (lambda q: [q, q + np.array(d) * 0.55 + [0.004, 0], q + d])(np.array([w, line(w)]))
            opened = [np.array([0.09 - 0.012 * i, 0.105 - 0.05 * i]), np.array([0.165 + 0.01 * i, 0.175 - 0.07 * i])] if self.wide else [self.open(a), self.open(b)]
            drop = lambda p: np.array([p[0], min(p[1], self.lid(p[0]) + 0.012 + 0.6 * max(0, p[1] - a[1]))])
            self.line(bent(a, b), width, 0.008, count=12, taper=(1, 0.45), extra={
                "Blink": hang(self.shut, self.w * (0.92 - 0.3 * i), [0.045 - 0.012 * i, -0.04]),
                "Smile": hang(self.arch, 0.112 - 0.022 * i, [0.055, 0.012 + 0.022 * i]),
                "Surprise": bent(*opened), "Worry": bent(drop(a), drop(b)),
                **{name: hang(line, 0.118 - 0.03 * i, [0.045 - 0.012 * i, 0.03 if name == "Proud" else -0.035]) for name, line in self.FOLDS.items()},
                **{name: hang(lambda x, high=high, slope=slope: high * (self.wide[1] if self.wide else self.half) + slope * x, 0.1 - 0.02 * i, [0.05, 0.03]) for name, (high, slope, _) in self.LIDS.items()},
                **{name: [q * size for q in bent(*opened)] for name, size in self.SIZES.items()}})
        return self


def glow(top, bottom, dark=0.12):
    """Dark above, bright below, in grey so that it works with any colour."""
    return lambda xy: dark + (1 - dark) * shape.smooth(top, bottom, xy[:, 1])


def spiral(turns=2.3, r=0.13, n=26):
    a = np.linspace(0.6, turns * 2 * np.pi, n)
    return np.stack([r * a / a[-1] * np.cos(a), 1.15 * r * a / a[-1] * np.sin(a)], 1)


WIDE = 0.108, 0.158  # a surprised eye that is not fully open at rest


def eyes():
    """id -> (name, eye, default colour of Iris or None for black)."""
    out = {}

    def add(name, title, eye, iris=None):
        out[name] = title, eye, iris

    def solid(points, **more):
        o = np.asarray(points, float)
        return Eye(max(np.abs(o[:, 0]).max(), 0.1) * 1.12, **more).fill(o, main=True, puff=0.006)

    pill, egg, circle = capsule(0.0744, 0.1925), ellipse(0, 0, 0.098, 0.165), ellipse(0, -0.01, 0.112, 0.125)
    large = ellipse(0, 0, 0.128, 0.175, power=2.2)

    add("pill", "たて長（もとの目）", solid(pill).light(0, 0.106, 0.0385))
    add("pill-lash", "たて長まつげ", solid(pill).light(0, 0.106, 0.0385)
        .lashes(((0.055, 0.135), (0.135, 0.195)), ((0.066, 0.065), (0.15, 0.1))))
    add("oval", "たまご", solid(egg).light(-0.015, 0.075, 0.043))
    add("oval-lash", "たまごまつげ", solid(egg).light(-0.015, 0.075, 0.043)
        .lashes(((0.075, 0.1), (0.15, 0.165)), ((0.09, 0.035), (0.172, 0.07))))
    add("round", "まる", solid(circle).light(-0.018, 0.04, 0.041))
    add("lashes", "まるまつげ", solid(circle).light(-0.018, 0.04, 0.041)
        .lashes(((0.06, 0.09), (0.105, 0.17)), ((0.09, 0.055), (0.165, 0.115)), ((0.105, 0.01), (0.19, 0.04))))
    add("dot", "点", solid(ellipse(0, -0.02, 0.085, 0.095), wide=(0.112, 0.135)).light(-0.012, 0.02, 0.033))
    add("tiny", "まめつぶ", solid(ellipse(0, -0.03, 0.052, 0.058), wide=(0.085, 0.1)).light(0, 0, 0.03, rest=0))
    add("big", "ぱっちり", solid(large).light(-0.034, 0.078, 0.05).light(0.045, -0.085, 0.024))
    add("sparkle", "きらきら", solid(large).light(-0.042, 0.08, 0.05).light(0.058, 0.062, 0.02).light(0.044, -0.082, 0.034).light(-0.052, -0.07, 0.017))
    crescent = np.vstack([ellipse(0, 0.015, 0.104, 0.15)[24:], ellipse(0, 0.0, 0.104, 0.072)[24:][::-1][1:-1]])
    add("teary", "うるうる", solid(large).fill(crescent + [0, -0.012], 0.013, "Glint", (0, -0.112), 0.001, lambda xy: np.full(len(xy), 0.62), 80)
        .light(-0.036, 0.07, 0.053, 1.05, 0.019).light(0.05, 0.012, 0.024, lift=0.019))
    add("twinkle", "きらり", solid(ellipse(0, 0, 0.112, 0.17)).light(-0.008, 0.05, 0.05, points=star(-0.008, 0.05, 0.078, 0.36, 4)).light(0.045, -0.075, 0.018))
    add("star", "ほし", solid(large).light(0, 0.005, 0.08, points=star(0, 0.005, 0.092, 0.5)))
    add("heart", "ハート", solid(large).light(0, 0.0, 0.08, points=heart(0, 0.0, 0.082)))

    # Coloured eyes: a black rim around an iris that takes any colour.
    def colored(border, inner, pupil, top=0.09, bottom=-0.12, dark=0.3):
        e = Eye(np.abs(border[:, 0]).max() * 1.12)
        e.fill(border, material="EyeLine", main=True, puff=0.003)
        e.fill(inner, 0.012, shade=glow(top, bottom, dark), puff=0.001)
        return e.fill(pupil, 0.0165, "EyeLine", puff=0.001, pupil=True) if pupil is not None else e

    add("glow", "グラデーション", colored(large, ellipse(0, -0.006, 0.108, 0.152, power=2.2), None, 0.07, -0.15, 0.05).light(-0.036, 0.078, 0.046, lift=0.018), "#b06a3c")
    add("ring", "くりくり", colored(ellipse(0, 0, 0.122, 0.15), ellipse(0, -0.004, 0.1, 0.126), ellipse(0, 0, 0.052, 0.068), dark=0.55)
        .light(-0.036, 0.058, 0.036, lift=0.022), "#5d9fd6")
    almond = turn(ellipse(0, 0, 0.152, 0.138, power=1.8), 12)
    add("cat", "ねこ目", colored(almond, turn(ellipse(0, 0, 0.128, 0.115, power=1.85), 12), ellipse(0, 0, 0.026, 0.092), dark=0.7)
        .light(-0.045, 0.035, 0.024, lift=0.022), "#e0b340")
    white = ellipse(0, 0, 0.125, 0.158, power=2.2)
    e = Eye(0.14).fill(white, material="EyeLine", main=True, puff=0.002).fill(white * [0.86, 0.885], 0.012, "EyeWhite", puff=0.001)
    add("white", "しろめ", e.fill(ellipse(-0.012, -0.012, 0.06, 0.085), 0.017, puff=0.002, pupil=True).light(-0.026, 0.026, 0.021, lift=0.023))

    # Moods.
    tilted = lambda a, w=0.1, h=0.15: turn(ellipse(0, 0, w, h, power=2.1), a)
    droop = cut(tilted(14, 0.122, 0.165), below(0.115, -0.05))
    add("droopy", "たれ目", solid(droop, wide=WIDE).light(-0.03, 0.045, 0.036).line([(-0.1, 0.128), (0.0, 0.135), (0.095, 0.085), (0.165, -0.01)], 0.046, taper=(0.6, 0.7),
        shut=[(-0.1, -0.05), (0, -0.063), (0.1, -0.053), (0.155, -0.075)]))
    raised = turn(ellipse(0, -0.005, 0.128, 0.128, power=1.8), 16)
    add("upturned", "つり目", solid(raised, wide=WIDE).light(-0.03, 0.035, 0.036).line([(-0.03, 0.118), (0.05, 0.128), (0.105, 0.115), (0.185, 0.155)], 0.042, taper=(0.4, 0.4),
        shut=[(-0.1, -0.055), (0, -0.062), (0.095, -0.036), (0.16, 0.0)]))
    half = cut(ellipse(0, -0.01, 0.122, 0.15), below(0.018, -0.004))
    add("sleepy", "ねむそう", solid(half, wide=WIDE).light(-0.03, -0.035, 0.024).line([(-0.142, 0.008), (-0.05, 0.028), (0.05, 0.024), (0.145, -0.01)], 0.048))
    stare = cut(ellipse(0, -0.015, 0.115, 0.14), below(0.035, 0.0))
    add("flat", "ジト目", solid(stare, wide=WIDE).line([(-0.145, 0.042), (0, 0.044), (0.145, 0.042)], 0.05, taper=(0.9, 0.9)).light(0, 0, 0.04, rest=0))
    glare = cut(ellipse(0, -0.01, 0.12, 0.14), below(0.05, 0.05))
    add("sharp", "きりっ", solid(glare, wide=WIDE).light(-0.022, -0.02, 0.028).line([(-0.14, -0.022), (0, 0.05), (0.142, 0.12)], 0.052, taper=(0.75, 0.7),
        shut=[(-0.125, -0.07), (0, -0.05), (0.13, -0.015)]))

    # Drawn with one line.
    drawn = lambda points, width, **more: Eye(0.13, WIDE).line(points, width, main=True, **more).light(0, 0, 0.04, rest=0)
    add("smile", "にっこり", drawn([(-0.12, -0.045), (-0.07, 0.04), (0, 0.072), (0.07, 0.04), (0.12, -0.045)], 0.056))
    add("content", "うっとり", drawn([(-0.12, 0.02), (-0.065, -0.045), (0, -0.066), (0.065, -0.045), (0.12, 0.02)], 0.052))
    add("content-lash", "うっとりまつげ", drawn([(-0.12, 0.02), (-0.065, -0.045), (0, -0.066), (0.065, -0.045), (0.12, 0.02)], 0.05)
        .lashes(((0.108, 0.0), (0.175, -0.032)), ((0.07, -0.042), (0.118, -0.098)), width=0.03))
    add("narrow", "糸目", drawn([(-0.125, -0.012), (0, 0.004), (0.13, -0.006)], 0.044))
    add("squint", "ぎゅっ", drawn([(-0.1, 0.09), (-0.02, 0.045), (0.085, 0.0), (0.085, -0.004), (-0.02, -0.049), (-0.1, -0.094)][::1], 0.054,
        shut=[(-0.1, 0.05), (-0.02, 0.02), (0.085, 0.0), (0.085, -0.004), (-0.02, -0.024), (-0.1, -0.054)]))
    add("dizzy", "ぐるぐる", drawn(spiral(), 0.034, count=90, taper=(0.8, 0.8)))
    add("square", "ドット絵", solid(ellipse(0, 0, 0.082, 0.14, power=14)).light(-0.026, 0.075, 0, points=ellipse(-0.026, 0.075, 0.03, 0.036, 80, 14)))
    return out


# Brows -------------------------------------------------------------------------------


def brows():
    """Each brow is a line: points and width. They rise, arch and tilt with the expressions of the eyes."""

    def make(points, width, **more):
        bold = (lambda s: 1.4 * width(s)) if callable(width) else 1.4 * width
        xy, h, f = stroke(points, bold, 0.008, 28, puff=0.010, **more)
        xy = xy * 0.78
        x = xy[:, 0] / 0.12
        moods = {"Smile": xy + np.stack([0 * x, 0.035 + 0.02 * (1 - x**2)], 1), "Surprise": xy + np.stack([0 * x, 0.075 + 0.02 * (1 - x**2)], 1),
                 "Worry": xy * [0.95, 1] + np.stack([0 * x, 0.02 - 0.05 * x], 1)}
        for name, (up, tilt, arch) in dict(Sparkle=(0.07, 0, 0.03), Proud=(0.07, 0.02, 0.02), Scared=(0.03, -0.06, 0), Sly=(-0.01, 0.05, 0.01), Drowsy=(0.01, -0.03, 0),
                                           Pout=(-0.045, 0.06, 0), Flat=(-0.035, 0, -0.01), Teary=(0.03, -0.065, 0), Yawn=(0.05, -0.03, 0.02)).items():
            moods[name] = xy + np.stack([0 * x, up + tilt * x + arch * (1 - x**2)], 1)
        return [("Brow", xy, h, f, None, {k: (v, h) for k, v in moods.items()})]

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


def clip(circle, centre, border, margin):
    """Shrink a star-shaped outline so that it stays inside another one."""
    from shapely.geometry import Polygon

    p = Polygon(circle).intersection(Polygon(border).buffer(-margin))
    return np.array(p.exterior.coords)[:-1]


# Mouths ------------------------------------------------------------------------------


def mouths():
    """Not mirrored: x runs from the character's right (-) to the left (+).

    Lines curl up in Smile, turn down in Worry and open to a small round mouth in Surprise.
    """
    grin_line = [(-0.13, 0.03), (-0.07, -0.016), (0, -0.032), (0.07, -0.016), (0.13, 0.03)]
    sad_line = [(-0.085, -0.026), (-0.045, 0.008), (0, 0.018), (0.045, 0.008), (0.085, -0.026)]

    def stretch(xy, h):
        """What an open mouth does."""
        return {"Smile": (xy * [1.15, 1.1], h), "Surprise": (xy * [0.9, 1.3], h), "Worry": (xy * [0.8, 0.62] + [0, -0.01], h)}

    def line(points, width=0.028, lift=0.008, span=None, **more):
        """span: the share of the whole mouth this line is, or None for a line that belongs to an open mouth."""
        xy, h, f = stroke(points, width, lift, 36, puff=0.006, **more)
        if span is None:
            return "Mouth", xy, h, f, None, stretch(xy, h)
        part = lambda p: shape.curve(p, 101)[np.linspace(span[0] * 100, span[1] * 100, 9).round().astype(int)]
        t, side = np.repeat(np.linspace(0, 1, len(xy) // 7), 7), np.tile([-1, -1, -0.6, 0, 0.6, 1, 1], len(xy) // 7)
        disc = np.stack([-0.05 * np.cos(np.pi * t), -0.012 + 0.062 * side * np.sin(np.pi * t)], 1)
        bent = {k: stroke(part(p), width, lift, 36, puff=0.006, **more)[:2] for k, p in (("Smile", grin_line), ("Worry", sad_line))}
        return "Mouth", xy, h, f, None, {**bent, "Surprise": (disc, h)}

    def fill(material, points, lift, centre=None, count=64, shade=None):
        xy, h, f = patch(points, lift, centre, 0, count)
        return material, xy, h, f, None if shade is None else shade(xy), stretch(xy, h)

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
    whole, left, right = (0, 1), (0, 0.5), (0.5, 1)
    one = lambda points, width=0.028, **more: [line(points, width, span=whole, **more)]
    omega = lambda up=0.0: [line([(-0.105, 0.014 + up), (-0.08, -0.016 + up), (-0.044, -0.022 + up), (-0.01, -0.004 + up), (0, 0.022 + up)], 0.027, span=left, taper=(0.6, 0.9)),
                            line([(0, 0.022 + up), (0.01, -0.004 + up), (0.044, -0.022 + up), (0.08, -0.016 + up), (0.105, 0.014 + up)], 0.027, span=right, taper=(0.9, 0.6))]
    big, grin, small = bowl(0.13, 0.13, 0.012), bowl(0.14, 0.1, 0.02, 2.4), bowl(0.075, 0.08, 0.006)
    fang = np.array([(0.035, -0.012), (0.075, -0.004), (0.058, -0.048)])
    still = lambda piece: (*piece[:5], {k: (v[0] * [0, 0] + [0, -0.012], np.full(len(v[1]), 0.007)) if k == "Surprise" else v for k, v in piece[5].items()})
    mouths = {
        "smile": ("ほほえみ", one(smile)),
        "tiny": ("ちょこん", one([(-0.045, 0.008), (0, -0.01), (0.045, 0.008)], taper=(0.7, 0.7))),
        "flat": ("まっすぐ", one([(-0.065, 0), (0.065, 0)], taper=(0.8, 0.8))),
        "cat": ("ねこ口", omega()),
        "cat-open": ("ねこ口あーん", [*open_mouth(bowl(0.042, 0.066) + [0, -0.026], (0, -0.095, 0.03, 0.028)), *(( *p[:5], stretch(p[1], p[2])) for p in omega())]),
        "open": ("わらう", open_mouth(big, (0, -0.13, 0.078, 0.06))),
        "grin": ("にかっ", open_mouth(grin, None, 0.046)),
        "small-open": ("あ", open_mouth(small, (0, -0.08, 0.046, 0.034))),
        "oh": ("お", open_mouth(ellipse(0, -0.01, 0.046, 0.056))),
        "pout": ("への字", one([(-0.07, -0.018), (-0.03, 0.01), (0.03, 0.01), (0.07, -0.018)])),
        "smirk": ("にやり", one([(-0.075, -0.01), (-0.01, -0.016), (0.055, 0.002), (0.095, 0.034)], 0.029, taper=(0.5, 0.7))),
        "fang": ("やえば", [*one(smile), still(fill("Teeth", shape.resample(fang, 40), 0.014, fang.mean(0), 40))]),
        "tongue": ("ぺろ", [*one(smile), still(fill("Tongue", bowl(0.036, 0.056) + [0.032, -0.022], 0.011, (0.032, -0.045)))]),
        "wavy": ("あわわ", one([(-0.1, 0), (-0.062, 0.022), (-0.022, -0.016), (0.02, 0.02), (0.06, -0.016), (0.1, 0.008)], 0.027, taper=(0.8, 0.8))),
        "triangle": ("さんかく", open_mouth(shape.resample([(-0.066, -0.05), (0.066, -0.05), (0, 0.045)], 60))),
    }
    return mouths


# Mouths and marks of expressions --------------------------------------------------------


def hidden(xy):
    """Where a piece waits that only some expressions show: a dot under the skin."""
    return np.tile(xy.mean(0) * [0, 0], (len(xy), 1)), np.full(len(xy), -0.05)


def put_away(pieces):
    """A worn mouth makes room for that of the expression, which belongs to the head."""
    return [(*p[:5], {**(p[5] or {}), **{name: hidden(p[1]) for name in EXPRESSION_MOUTHS}}) for p in pieces]


EXPRESSION_MOUTHS = "Sparkle", "Proud", "Scared", "Sly", "Drowsy", "Pout", "Flat", "Teary", "Yawn", "Munch"


def expression_mouths():
    """Pieces of the head, one mouth for each expression, so that a face without a mouth shows them too."""
    out = []

    def add(name, material, piece):
        xy, h, f = piece
        rest = hidden(xy)
        out.append((material, *rest, f, None, {name: (xy, h)}))

    def line(name, points, width=0.028, **more):
        add(name, "Mouth", stroke(points, width, 0.012, 36, puff=0.006, **{"taper": (0.8, 0.8), **more}))

    def opened(name, border, tongue):
        add(name, "MouthInner", patch(border, 0.012, border.mean(0), 0, 64))
        t = clip(ellipse(*tongue), None, border, 0.008)
        add(name, "Tongue", patch(t, 0.017, t.mean(0), 0, 64))
        loop = shape.resample(border, 40)[list(range(40)) + [0]]
        line(name, loop, 0.013, taper=(1, 1), round_ends=False)

    x = np.linspace(-0.125, 0.125, 25)
    smile = np.vstack([np.stack([x, -0.115 * np.sqrt(np.maximum(0, 1 - (x / 0.125) ** 2)) + 0.02], 1), np.stack([x, 0.02 - 0.01 * (1 - (x / 0.125) ** 2)], 1)[::-1][1:-1]])
    opened("Sparkle", smile, (0, -0.1, 0.075, 0.055))
    line("Proud", [(-0.075, 0.0), (-0.02, -0.02), (0.045, -0.008), (0.1, 0.045)], 0.03, taper=(0.5, 0.8))
    line("Scared", [(-0.095, 0.004), (-0.062, 0.022), (-0.025, -0.014), (0.012, 0.02), (0.05, -0.014), (0.088, 0.012)], 0.027)
    line("Sly", [(-0.13, 0.04), (-0.07, -0.012), (0, -0.026), (0.07, -0.012), (0.13, 0.04)], 0.029, taper=(0.6, 0.6))
    fang = shape.resample([(0.04, -0.014), (0.085, 0.0), (0.066, -0.052)], 40)
    add("Sly", "Teeth", patch(fang, 0.016, fang.mean(0), 0, 40))
    line("Drowsy", [(-0.035, 0), (0, -0.008), (0.035, 0)], 0.026)
    line("Pout", [(-0.058, -0.026), (-0.03, 0.01), (0.03, 0.01), (0.058, -0.026)], 0.03)
    line("Flat", [(-0.07, 0), (0.07, 0)], 0.027)
    line("Teary", [(-0.075, -0.02), (-0.04, 0.012), (0, -0.004), (0.04, 0.012), (0.075, -0.02)], 0.027)
    opened("Yawn", ellipse(0, -0.055, 0.092, 0.118), (0, -0.15, 0.062, 0.05))
    line("Munch", [(-0.05, 0.008), (-0.025, -0.014), (0, 0.004), (0.025, -0.014), (0.05, 0.008)], 0.027)
    return out


def tears():
    """Around the middle of an eye."""
    def drop(x, y, r):
        a = np.linspace(0, 2 * np.pi, 48, endpoint=False)
        return np.stack([x + r * np.cos(a), y + r * np.sin(a) + 0.85 * r * np.maximum(0, np.sin(a)) ** 6], 1)

    out = []
    for name, (x, y, r) in (("Teary", (0.055, -0.205, 0.05)), ("Yawn", (0.165, -0.085, 0.036))):
        xy, h, f = patch(drop(x, y, r), 0.022, (x, y), 0.02, 48)
        out.append(("Tear", *hidden(xy), f, None, {name: (xy, h)}))
        xy, h, f = patch(ellipse(x - 0.3 * r, y + 0.1 * r, 0.24 * r, 0.32 * r, 24), 0.046, None, 0, 24, 3)
        out.append(("Glint", *hidden(xy), f, None, {name: (xy, h)}))
    return out


def blush():
    """Over the cheeks, in their colour but redder."""
    xy, h, f = patch(ellipse(0.0, 0.0, 0.165, 0.098), 0.02, None, 0.004, 48)
    red = np.tile([1.0, 0.74, 0.76], (len(xy), 1))
    out = [("Cheek", *hidden(xy), f, red, {"Blush": (xy, h)})]
    for x in (-0.06, 0, 0.06):
        xy, h, f = stroke([(x - 0.017, -0.036), (x + 0.017, 0.036)], 0.017, 0.028, 12, puff=0.004, taper=(0.7, 0.7))
        out.append(("Cheek", *hidden(xy), f, np.tile([0.8, 0.4, 0.44], (len(xy), 1)), {"Blush": (xy, h)}))
    return out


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

    spot = lambda points, material="Cheek", **more: [(material, *patch(points, 0.008, puff=0.012, **more), None, None)]
    return {
        "dot": ("点", spot(ellipse(0, 0, 0.018, 0.015, 24), "Mouth", count=24, rings=3)),
        "button": ("ちょこん", [bump(ellipse(0, 0, 0.05, 0.042), 0.04, under=0.8)]),
        "round": ("だんご", [bump(ellipse(0, 0, 0.075, 0.062), 0.06, under=0.8)]),
        "wide": ("横広", [bump(ellipse(0, 0, 0.088, 0.045), 0.042, under=0.8)]),
        "nostrils": ("ぽちぽち", dots(0.026, 0.0115)),
        "line": ("くの字", [mark([(0.008, 0.036), (-0.02, -0.012), (0.012, -0.018)], 0.019, taper=(0.6, 0.8))]),
        "curve": ("ゆみ形", [mark([(-0.032, 0.008), (0, -0.012), (0.032, 0.008)], 0.02, taper=(0.7, 0.7))]),
        "blush": ("あかい鼻", spot(ellipse(0, 0, 0.05, 0.036))),
        "heart": ("ハート", spot(heart(0, 0, 0.04), centre=(0, 0.004), count=60)),
        "kitten": ("こねこ", spot(shape.resample([(-0.036, 0.018), (-0.03, 0.026), (0.03, 0.026), (0.036, 0.018), (0.006, -0.02), (-0.006, -0.02)], 48))),
        "bear": ("くま", spot(ellipse(0, 0, 0.052, 0.036, power=2.4), "EyeLine") + [("Glint", *patch(ellipse(-0.012, 0.014, 0.014, 0.008, 20), 0.024, count=20, rings=2), None, None)]),
        "plaster": ("ばんそうこう", [("Teeth", *patch(ellipse(0, 0.01, 0.09, 0.03, power=5), 0.010, puff=0.004), None, None),
                                 ("Cheek", *patch(ellipse(0, 0.01, 0.03, 0.026, power=5), 0.016, count=32, rings=3), None, None)]),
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
        "oval": ("だえん", [fill(ellipse(0, 0, 0.1044, 0.0644))]),
        "round": ("まる", [fill(ellipse(0, 0, 0.085, 0.082))]),
        "large": ("大きめ", [fill(ellipse(0.045, -0.035, 0.135, 0.088))]),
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
