"""Generate the human-v1 base and its parts.

    python3 build.py                 # everything
    python3 build.py hair:bob eyes   # some parts
"""

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

import face
import glb
import hair
import shape

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "catalog.json"
LICENSE = "CC0-1.0"


# Head --------------------------------------------------------------------------------


def ear(side):
    """A flattened shell with a hollow, pushed into the side of the head."""
    d, f = shape.cube_sphere(14)
    x, y, z = d.T  # x: out of the head's side, y: up, z: towards the front
    r = np.hypot(y, z)
    hollow = shape.smooth(0.78, 0.2, np.hypot(y + 0.02, z - 0.06)) * (x > 0)
    p = np.stack([0.085 * x - 0.075 * hollow, 0.19 * y * (1 - 0.1 * (y < 0)), 0.135 * z * (1 - 0.22 * shape.smooth(0.1, -1, y))], 1)
    shade = 1 - 0.26 * hollow - 0.05 * (r < 0.5)
    pointed = np.stack([0.02 * shape.smooth(0.2, 1, y), 0.2 * shape.smooth(0.25, 1, y) ** 1.4, -0.07 * shape.smooth(0.2, 1, y) - z * 0.075 * shape.smooth(0.2, 1, y)], 1)
    a = np.radians(28)  # open towards the front
    turn = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
    grow = p * 0.42
    anchor = np.array([1.0, -0.29, 0.06])
    pos, big, tip = p @ turn.T + anchor, grow @ turn.T + [0.02, 0, 0], pointed @ turn.T
    flip = np.array([side, 1, 1])
    return pos * flip, f if side > 0 else f[:, ::-1], shade, {"EarSize": big * flip, "EarPoint": tip * flip}


def outward(p, f):
    a, b, c = p[f[:, 0]], p[f[:, 1]], p[f[:, 2]]
    return f if np.einsum("ij,ij->i", a - p.mean(0), np.cross(b - a, c - a)).sum() > 0 else f[:, ::-1]


def build_head():
    d, f = shape.cube_sphere(34)
    p = shape.head(d)
    shade = 1 - 0.03 * shape.smooth(-0.55, -0.95, p[:, 1])
    nodes = [dict(name="Head", material="Skin", position=p, faces=outward(p, f), shade=shade, targets=shape.field_targets(p))]
    for side, name in ((1, "Ear.L"), (-1, "Ear.R")):
        q, g, s, own = ear(side)
        # Ears move as a block, so that they do not shear.
        middle = np.tile(np.array([[side * 1.0, -0.29, 0.06]]), (len(q), 1))
        nodes.append(dict(name=name, material="Skin", position=q, faces=outward(q, g), shade=s,
                          targets={**shape.field_targets(middle), **own}))
    return nodes


# Flat parts --------------------------------------------------------------------------


def follow(xy, centre, lift, own):
    """Targets for a piece on the face. It moves as a block and stays on the bent surface."""
    rest = shape.lay(*xy.T, lift)
    c = shape.lay(*centre)[None]
    out = {}
    for name, field in shape.FIELDS.items():
        d, m = field(rest), np.repeat(field(c), len(xy), 0)
        if np.abs(d).max() < 0.004 and np.abs(m).max() < 0.004:
            continue
        slope = np.stack([shape._depth.ev(*xy.T, dx=1), shape._depth.ev(*xy.T, dy=1)], 1)
        dz = d[:, 2] + (slope * (m[:, :2] - d[:, :2])).sum(1)
        out[name] = np.stack([m[:, 0], m[:, 1], dz], 1)
    for name, move in own.items():
        out[name] = shape.lay(*move(xy).T, lift) - rest
    return rest, out


def place(pieces, origin, sides, prefix="", moves=lambda side, centre: {}):
    """Turn local pieces into nodes: one per material and side."""
    nodes = []
    for side, suffix in sides:
        centre = np.array([origin[0] * side, origin[1]])
        groups = {}
        for piece in pieces:
            groups.setdefault(piece[0], []).append(piece)
        for material, group in groups.items():
            position, faces, shades, targets, base = [], [], [], {}, 0
            for _, xy, lift, f, shade, closed in group:
                world = centre + xy * [side, 1]
                rest, move = follow(world, centre, lift, moves(side, centre))
                if closed is not None:
                    move["Blink"] = shape.lay(*(centre + closed[0] * [side, 1]).T, closed[1]) - rest
                position.append(rest)
                faces.append((f if side > 0 else f[:, ::-1]) + base)
                shades.append(np.ones(len(xy)) if shade is None else shade)
                for k, v in move.items():
                    targets.setdefault(k, {})[len(position) - 1] = v
                base += len(xy)
            targets = {k: np.concatenate([v.get(i, np.zeros_like(p)) for i, p in enumerate(position)]) for k, v in targets.items()}
            nodes.append(dict(name=f"{prefix}{material}{suffix}", material=material, position=np.concatenate(position),
                              faces=np.concatenate(faces), shade=np.concatenate(shades), targets=targets))
    return nodes


LR = ((1, ".L"), (-1, ".R"))


def eye_moves(side, centre):
    return {
        "EyeSize": lambda xy: centre + (xy - centre) * 1.28,
        "EyeSpacing": lambda xy: xy + [0.06 * side, 0],
        "EyeHeight": lambda xy: xy + [0, 0.08],
    }


def brow_moves(side, centre):
    return {
        "EyeSpacing": lambda xy: xy + [0.06 * side, 0],
        "EyeHeight": lambda xy: xy + [0, 0.08],
        "BrowUp": lambda xy: xy + [0, 0.09],
    }


def bind(nodes, target, left, right):
    return {key: [dict(node=n["name"], target=target) for n in nodes if n["name"].endswith(s)] for key, s in ((left, ".L"), (right, ".R"))}


# Hair --------------------------------------------------------------------------------


def split(v, f, attributes, height):
    """Cut triangles into those below and above a height. Border vertices are copied."""
    above = v[f][:, :, 1].mean(1) > height
    for part in (~above, above):
        used, index = np.unique(f[part], return_inverse=True)
        yield v[used], index.reshape(-1, 3), [a[used] for a in attributes]


def build_hair(style):
    v, f = hair.STYLES[style][1]().mesh(6000 if style == "buzz" else 15000)
    n = glb.normals(v, f)
    d, hf = shape.cube_sphere(24)
    o = hair.blur(hair.occlusion(v, n, f, floor=(shape.head(d), hf)), f, 2)
    shade = (1 - 0.72 * o) * (0.78 + 0.22 * shape.smooth(-0.9, 0.7, v[:, 1]))
    shade *= 1 - 0.85 * np.sqrt(hair.blur(hair.relief(v, n, f), f, 1)).clip(0, 0.8)
    shade /= np.quantile(shade, 0.98)
    nodes = []
    for name, (p, g, (m, s)) in zip(("Hair", "HairTop"), split(v, f, [n, shade], shape.HAT_Y)):
        nodes.append(dict(name=name, material="Hair", position=p, normal=m, faces=g, shade=s, targets=shape.field_targets(p)))
    return nodes


# Packages ----------------------------------------------------------------------------


def build(job):
    slot, style = job
    extra = {}
    if slot == "head":
        nodes, title = build_head(), None
        path = ROOT / "human"
    else:
        path = ROOT / "parts" / f"{slot}-{style}"
        if slot == "hair":
            title, nodes = hair.STYLES[style][0], build_hair(style)
            extra["under"] = {"headwear": {"hide": ["HairTop"]}}
        elif slot == "eyes":
            title, eye = face.eyes()[style]
            nodes = place(eye.pieces, shape.EYE, LR, moves=eye_moves)
            extra["expressions"] = bind(nodes, "Blink", "blinkLeft", "blinkRight")
        elif slot == "brows":
            title, pieces = face.brows()[style]
            nodes = place(pieces, shape.EYE + [0.0, 0.3], LR, moves=brow_moves)
            extra["expressions"] = bind(nodes, "BrowUp", "browLeft", "browRight")
        elif slot == "mouth":
            title, pieces = face.mouths()[style]
            nodes = place(pieces, (0, shape.MOUTH_Y), ((1, ""),), "Mouth.")
        elif slot == "nose":
            title, pieces = face.noses()[style]
            nodes = place(pieces, (0, shape.NOSE_Y), ((1, ""),), "Nose.")
        else:
            title, pieces = face.cheeks()[style]
            nodes = place(pieces, (0.55, -0.5), LR, "Cheek.")
    path.mkdir(parents=True, exist_ok=True)
    glb.write(path / "model.glb", nodes)
    if slot != "head":
        part = dict(packageVersion=1, kind="part", id=path.name, revision=1, name=title, family="human-v1", slot=slot,
                    model="./model.glb", **extra, license=LICENSE)
        (path / "part.json").write_text(json.dumps(part, indent=2, ensure_ascii=False) + "\n")
    return path.name, sum(len(n["faces"]) for n in nodes), (path / "model.glb").stat().st_size


def jobs():
    yield "head", None
    for slot, styles in (("hair", hair.STYLES), ("eyes", face.eyes()), ("brows", face.brows()), ("mouth", face.mouths()),
                         ("nose", face.noses()), ("cheeks", face.cheeks())):
        for style in styles:
            yield slot, style


def main(only):
    todo = [j for j in jobs() if not only or j[0] in only or f"{j[0]}:{j[1]}" in only]
    with ProcessPoolExecutor(4) as pool:
        for name, triangles, size in pool.map(build, todo):
            print(f"{name:24} {triangles:6} triangles {size / 1024:7.0f} KiB", flush=True)


if __name__ == "__main__":
    main(set(sys.argv[1:]))
