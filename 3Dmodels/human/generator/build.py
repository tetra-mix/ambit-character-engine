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
import looks
import shape
import wear
from shape import features

ROOT = Path(__file__).resolve().parents[2]
LICENSE = "CC0-1.0"


# Head --------------------------------------------------------------------------------


EAR = np.array([136, -73, 41]) / shape.UNIT


def occlusion(meshes, samples=192):
    """Share of the sky blocked for every vertex, for each mesh among all of them."""
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene

    scene = EmbreeScene()
    for v, f in meshes:
        TriangleMesh(scene, v.astype("f4"), f.astype("i4"))
    out = []
    for v, f in meshes:
        n = glb.normals(v, f)
        start, blocked = (v + 0.006 * n).astype("f4"), np.zeros(len(v))
        for i in range(samples):
            h = (i + 0.5) * 2 / samples - 1
            r = np.sqrt(1 - h * h)
            d = np.array([r * np.cos(2.399963 * i), h, r * np.sin(2.399963 * i)], "f4")
            w = n @ d
            on = np.flatnonzero(w > 0)
            blocked[on] += w[on] * (scene.run(start[on], np.tile(d, (len(on), 1))) >= 0)
        out.append(hair.blur(np.clip(blocked * 4 / samples, 0, 1), f, 2))
    return out


def warm(p):
    """The Soft Boy's gradient: a little warmer towards the chin."""
    return np.clip(0.5 - 0.46 * p[:, 1], 0, 1)[:, None]


def outward(p, f):
    a, b, c = p[f[:, 0]], p[f[:, 1]], p[f[:, 2]]
    return f if np.einsum("ij,ij->i", a - p.mean(0), np.cross(b - a, c - a)).sum() > 0 else f[:, ::-1]


def build_head():
    """The head, and ears whose hollow is tinted by vertex colour so that it follows the skin colour."""
    p, f = shape.HEAD
    ears = [features.ear(side, bowl) for side in (1, -1) for bowl in (False, True)]
    meshes = [(p, f), *((m.vertices / shape.UNIT, m.faces) for m in ears)]
    dark = occlusion(meshes)
    nodes = [dict(name="Head", material="Skin", position=p, faces=outward(p, f), targets=shape.field_targets(p),
                  shade=(1 - dark[0][:, None] * [0.38, 0.46, 0.53]) * (1 - warm(p) * [0.008, 0.055, 0.10]))]
    for i, (side, name) in enumerate(((1, "Ear.L"), (-1, "Ear.R"))):
        (rim, g), (bowl, h) = meshes[1 + 2 * i], meshes[2 + 2 * i]
        q = bowl * shape.UNIT
        u = 0.8 * (np.abs(q[:, 0]) - 136) - 0.6 * (q[:, 2] - 41)
        tint = np.exp(-1.9 * (((u - 1) / 12) ** 2 + ((q[:, 1] + 73) / 14) ** 2))[:, None]
        shade = np.concatenate([1 - dark[1 + 2 * i][:, None] * [0.19, 0.26, 0.30],
                                (1 - dark[2 + 2 * i][:, None] * [0.12, 0.16, 0.17]) * (1 - tint * [0.01, 0.21, 0.135]) * [1, 0.94, 0.925]])
        v = np.concatenate([rim, bowl])
        middle = EAR * [side, 1, 1]
        y = (v - middle)[:, 1] / 0.154
        tip = np.stack([0.09 * side * shape.smooth(0.2, 1, y), 0.27 * shape.smooth(0.2, 1, y) ** 1.6, -0.12 * shape.smooth(0.2, 1, y)], 1)
        own = {"EarSize": (v - middle) * 0.42 + [0.012 * side, 0, 0], "EarPoint": tip}
        # Ears move as a block, so that they do not shear.
        nodes.append(dict(name=name, material="Skin", position=v, faces=np.concatenate([g, h + len(rim)]), shade=shade,
                          targets={**shape.field_targets(np.tile(middle, (len(v), 1))), **own}))
    return nodes


def build_marks():
    """What only expressions show. It belongs to the head, so that every face has it, with or without a mouth of its own."""
    nodes = []
    # A node for each expression, so that none carries the targets of the others.
    for pieces, *where in ((face.expression_mouths(), (0, shape.MOUTH_Y), ((1, ""),)), (face.tears(), shape.EYE, LR), (face.blush(), shape.CHEEK, LR)):
        for name in dict.fromkeys(name for p in pieces for name in p[5]):
            nodes += place([p for p in pieces if name in p[5]], *where, f"{name}.", *([eye_moves] if "Tear" in {p[0] for p in pieces} else []))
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
            for _, xy, lift, f, shade, poses in group:
                world = centre + xy * [side, 1]
                rest, move = follow(world, centre, lift, moves(side, centre))
                for name, (to, up) in (poses or {}).items():
                    move[name] = shape.lay(*(centre + to * [side, 1]).T, up) - rest
                position.append(rest)
                faces.append((f if side > 0 else f[:, ::-1]) + base)
                shades.append(np.ones((len(xy), 3)) if shade is None else np.broadcast_to(np.reshape(shade, (len(xy), -1)), (len(xy), 3)))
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
        "EyeSize": lambda xy: centre + (xy - centre) * 1.25,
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


# The expressions that shape the eyes, and those that go with any of them.
EYES = dict(smile="Smile", surprise="Surprise", worry="Worry", sparkle="Sparkle", proud="Proud", scared="Scared", sly="Sly",
            drowsy="Drowsy", pout="Pout", flat="Flat", teary="Teary", yawn="Yawn")
MOODS = {**EYES, "blush": "Blush", "munch": "Munch"}
# How far the cheeks come out.
PUFFS = dict(Pout=1.0, Munch=0.6)


def bind_moods(nodes):
    """Expressions of the family itself, which move both sides."""
    bound = {key: [dict(node=n["name"], target=target) for n in nodes if target in n["targets"]] for key, target in MOODS.items()}
    return {key: nodes for key, nodes in bound.items() if nodes}


def full_cheeks(p):
    """Cheeks full of air or food. Below the eyes, which stay where they are."""
    x, y, z = p.T
    k = shape.bell((np.abs(x) - 0.74) / 0.22) * shape.bell((y + 0.66) / 0.2) * shape.smooth(-0.2, 0.4, z)
    return np.stack([0.09 * np.sign(x) * k, 0 * k, 0.04 * k], 1)


def puff(nodes, block=False):
    """Lets the skin come out, and what is on it. With `block` a node moves as one."""
    for node in nodes:
        p = node["position"]
        d = np.repeat(full_cheeks(p.mean(0)[None]), len(p), 0) if block else full_cheeks(p)
        for name, much in PUFFS.items():
            node["targets"][name] = much * d
    return nodes


# Hair --------------------------------------------------------------------------------


def split(v, f, attributes, height):
    """Cut triangles into those below and above a height. Border vertices are copied."""
    above = v[f][:, :, 1].mean(1) > height
    for part in (~above, above):
        used, index = np.unique(f[part], return_inverse=True)
        yield v[used], index.reshape(-1, 3), [a[used] for a in attributes]


def tuck(p):
    """Where the hair under a hat goes: inside the band, and above it close to the skull, whatever its volume."""
    x, y, z = p.T
    r = np.hypot(x, z)
    within = lambda limit, k: 1 + (np.minimum(r, limit) / np.maximum(r, 1e-6) - 1) * k
    s = np.minimum(within(0.97, shape.smooth(shape.TUCK_Y + 0.07, 0.3, y)), within(0.7, shape.smooth(0, 0.22, y - shape.HAT_Y)))
    above = y - shape.HAT_Y
    return np.stack([x * s, np.where(above > 0, shape.HAT_Y + 0.6 * np.minimum(above, 0.5), y), z * s], 1)


def build_hair(style):
    v, f = hair.build(style)
    n = glb.normals(v, f)
    dark = occlusion([(v, f), shape.HEAD])[0]
    sheen = np.clip((v[:, 1] - 0.05) * 1.3, 0, 1)
    shade = ((1 - 0.62 * dark) * (1 - 0.28 * warm(v)[:, 0]) + 0.18 * sheen) / 1.18
    nodes = []
    for name, (p, g, (m, s)) in zip(("Hair", "HairTop"), split(v, f, [n, shade], shape.TUCK_Y)):
        nodes.append(dict(name=name, material="Hair", position=p, normal=m, faces=g, shade=s, targets=shape.field_targets(p)))
    top = nodes[1]
    q = tuck(top["position"])
    # Where the two pieces meet, on edges that are not all at one height, nothing moves, or they would come apart.
    lower = set(map(tuple, nodes[0]["position"]))
    border = np.array([tuple(p) in lower for p in top["position"]])
    q[border] = top["position"][border]
    nodes.append(dict(name="HairTucked", material="Hair", position=q, faces=top["faces"], shade=top["shade"], targets=shape.field_targets(q)))
    return nodes


# Packages ----------------------------------------------------------------------------


def build(job):
    slot, style = job
    if slot == "wear":
        return build_accessory(style)
    extra, colors = {}, {}
    if slot == "head":
        head, *ears = build_head()
        nodes, title = [*puff([head]), *ears, *build_marks()], None
        path = ROOT / "human"
    else:
        path = ROOT / "parts" / f"{slot}-{style}"
        if slot == "hair":
            title, nodes = hair.STYLES[style][0], build_hair(style)
            extra["raise"] = {"top": round(float(top_of(*hair.build(style)) - top_of(*shape.HEAD)), 3)}
            extra["under"] = {"scalp": {"hide": ["HairTop"], "show": ["HairTucked"]}}
        elif slot == "eyes":
            title, eye, iris = face.eyes()[style]
            if iris:
                colors["Iris"] = iris
            nodes = place(eye.pieces, shape.EYE, LR, moves=eye_moves)
            extra["expressions"] = bind(nodes, "Blink", "blinkLeft", "blinkRight") | bind_moods(nodes)
        elif slot == "brows":
            title, pieces = face.brows()[style]
            nodes = place(pieces, shape.EYE + [0.0, 0.26], LR, moves=brow_moves)
            extra["expressions"] = bind(nodes, "BrowUp", "browLeft", "browRight") | bind_moods(nodes)
        elif slot == "mouth":
            title, pieces = face.mouths()[style]
            nodes = place(face.put_away(pieces), (0, shape.MOUTH_Y), ((1, ""),), "Mouth.")
            extra["expressions"] = bind_moods(nodes)
        elif slot == "nose":
            title, pieces = face.noses()[style]
            nodes = place(pieces, (0, shape.NOSE_Y), ((1, ""),), "Nose.")
        else:
            title, pieces = face.cheeks()[style]
            nodes = puff(place(pieces, shape.CHEEK, LR, "Cheek."))
            extra["expressions"] = bind_moods(nodes)
    path.mkdir(parents=True, exist_ok=True)
    glb.write(path / "model.glb", nodes, colors)
    if slot != "head":
        part = dict(packageVersion=1, kind="part", id=path.name, revision=1, name=title, family="human-v1", slot=slot,
                    model="./model.glb", **extra, license=LICENSE)
        write_json(path / "part.json", part)
    return path.name, sum(len(n["faces"]) for n in nodes), (path / "model.glb").stat().st_size


def top_of(v, f):
    """The height of the middle of the crown, whatever single locks stand out."""
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene

    scene = EmbreeScene()
    TriangleMesh(scene, v.astype("f4"), f.astype("i4"))
    g = np.linspace(-0.4, 0.4, 15)
    start = np.array([(x, 3, z) for x in g for z in g], "f4")
    return 3 - np.median(scene.run(start, np.tile(np.array([0, -1, 0], "f4"), (len(start), 1)), query="DISTANCE"))


def anchors():
    """Where accessories sit, in the coordinates of the head."""
    p = np.concatenate([n["position"] for n in build_head()])
    lay = lambda x, y, lift=0.0: [round(float(v), 4) for v in shape.lay(x, y, lift)]
    return {
        "head": [0, shape.HAT_Y - 0.03, -0.02], "top": [0, round(float(top_of(*shape.HEAD)), 4), 0], "face": [0, float(shape.EYE[1]), lay(0, shape.EYE[1])[2] + 0.02],
        "ear.left": [0.97, -0.456, 0.3], "ear.right": [-0.97, -0.456, 0.3],
        "neck": [0, round(float(p[:, 1].min()), 4), 0.05], "front": lay(0, -0.75, 0.01), "back": [0, 0, round(float(p[:, 2].min()), 4)],
    }


def build_accessory(name):
    title, anchor, slot, covers, colors, _ = wear.THINGS[name]
    pieces = wear.build(name)
    # A lens keeps no light from the frame around it.
    dark = occlusion([(v, f) for _, v, f in pieces])
    nodes = [dict(name=f"{material}{i}", material=material, position=v, faces=outward(v, f), shade=1 - 0.4 * d)
             for i, ((material, v, f), d) in enumerate(zip(pieces, dark))]
    path = ROOT / "accessories" / name
    path.mkdir(parents=True, exist_ok=True)
    glb.write(path / "model.glb", nodes, colors)
    character = json.loads((ROOT / "human" / "character.json").read_text())["config"]
    height = float(np.ptp(np.concatenate([n["position"] for n in build_head()])[:, 1]))
    start = np.array(character["anchors"][anchor]["position"])
    if anchor == "top":
        # Drawn on the hair of the Soft Boy.
        start[1] += json.loads((ROOT / "parts" / "hair-short" / "part.json").read_text())["raise"]["top"]
    measurement = "eyeDistance" if anchor == "face" else "headWidth"
    write_json(path / "accessory.json", dict(
        packageVersion=2, kind="accessory", id=name, name=title, model="./model.glb", anchor=anchor, slot=slot,
        **(dict(covers=covers) if covers else {}), followMode="rigid",
        # The model has the coordinates of the head, and an accessory starts at its anchor.
        transform=dict(position=(-start).round(4).tolist()),
        fit=dict(measurement=measurement, reference=round(character["measurements"][measurement] * height, 4), referenceHeight=round(height, 4)),
        **(dict(dynamics=wear.SWAY[name]) if name in wear.SWAY else {}), license=LICENSE))
    return name, sum(len(n["faces"]) for n in nodes), (path / "model.glb").stat().st_size


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")


SLOTS = dict(hair=("髪", "short"), eyes=("目", "pill"), brows=("眉", None), nose=("鼻", None),
             mouth=("口", None), cheeks=("ほお", "oval"))
MORPHS = dict(FaceWidth="顔の幅", FaceLength="顔の長さ", JawWidth="あごの幅", ChinPoint="あごのとがり", CheekFull="ほおのふくらみ",
              CrownHeight="頭の高さ", EarSize="耳の大きさ", EarPoint="耳のとがり", EyeSize="目の大きさ", EyeSpacing="目の間隔", EyeHeight="目の高さ")
MATERIALS = dict(Skin="肌", Hair="髪", Brow="眉", Iris="瞳", Cheek="ほお", Mouth="口の線")
# The slot an editor shows a morph or a color with. The rest is about the face itself.
HOMES = dict(EyeSize="eyes", EyeSpacing="eyes", EyeHeight="eyes", Hair="hair", Brow="brows", Iris="eyes", Cheek="cheeks", Mouth="mouth")
CHEEK_SWATCHES = ["#f68b89", "#ff9d97", "#ffb59a", "#f58aa8", "#e87a7a", "#c96a5c", "#d9a0e0"]
MOUTH_SWATCHES = ["#8a4038", "#2a2224", "#b8504a", "#c65a78"]
key = lambda name: name[0].lower() + name[1:]


def build_manifests():
    """character.json, customization.json and the sample looks."""
    nodes = build_head()
    p = np.concatenate([n["position"] for n in nodes])
    skull = nodes[0]
    moods = {key: [] for key in MOODS} | bind_moods([*puff([skull]), *build_marks()])
    height = float(np.ptp(p[:, 1]))

    def sizes(target=None):
        q = skull["position"] + (skull["targets"].get(target, 0) if target else 0)
        width, depth = np.ptp(q[:, 0]), np.ptp(q[:, 2])
        eye = np.array([[*shape.EYE, 0.8]])
        x = eye[0, 0] + (shape.FIELDS[target](eye)[0, 0] if target in shape.FIELDS else 0) + (0.06 if target == "EyeSpacing" else 0)
        return {k: float(v) / height for k, v in dict(eyeDistance=2 * x, headWidth=width, headDepth=depth, faceWidth=width).items()}

    neutral = sizes()
    write_json(ROOT / "human" / "character.json", dict(
        packageVersion=2, kind="character", id="human-v1", name="Human", model="./model.glb", customization="./customization.json", license=LICENSE,
        config=dict(version=5, expressions=moods, overrideBlink=list(EYES), anchors={k: dict(node="Head", position=v) for k, v in anchors().items()},
                    measurements={k: round(v, 4) for k, v in neutral.items()},
                    # The hat covers the skull down to where hair is tucked.
                    accessoryOverrides=dict(hat=dict(scale=[2.0, 1.2, 2.0]), headphones=dict(scale=[0.89, 1.13, 1.0])))))
    home = lambda name: dict(slot=HOMES[name]) if name in HOMES else {}
    morphs = {}
    for name, title in MORPHS.items():
        change = {k: round(v - neutral[k], 4) for k, v in sizes(name).items() if abs(v - neutral[k]) > 0.0005}
        morphs[key(name)] = dict(name=title, **home(name), target=name, min=-1, max=1, **(dict(measurements=change) if change else {}))
    swatches = {k: [c for _, c in v.values()] for k, v in looks.COLORS.items()}
    swatches.update(Brow=swatches["Hair"], Cheek=CHEEK_SWATCHES, Mouth=MOUTH_SWATCHES)
    write_json(ROOT / "human" / "customization.json", dict(
        version=1, family="human-v1",
        slots={k: dict(name=n, default=d and f"{k}-{d}", required=k == "eyes") for k, (n, d) in SLOTS.items()},
        morphs=morphs, materials={key(k): dict(name=n, **home(k), material=k, swatches=swatches[k]) for k, n in MATERIALS.items()},
        presets={k: dict(name=n, morphs={key(a): v for a, v in m.items()}) for k, (n, m) in looks.FACES.items()}))
    for name, (title, shape_id, parts, colors) in looks.CHARACTERS.items():
        materials = {key(k): dict(color=looks.COLORS[k][v][1]) for k, v in colors.items()}
        materials["brow"] = materials["hair"]
        write_json(ROOT / "human" / "looks" / f"{name}.json", dict(
            version=2, characterId="human-v1", parts={k: f"{k}-{parts[k]}" if k in parts else None for k in SLOTS},
            morphs={key(k): v for k, v in looks.FACES[shape_id][1].items()}, materials=materials, accessories={}))


def update_catalog():
    """List the parts that are there now, in the order of the generator."""
    catalog = json.loads((ROOT / "catalog.json").read_text())
    names = [f"{slot}-{style}" for slot, style in jobs() if slot not in ("head", "wear")]
    catalog["accessories"] = [*(a for a in catalog["accessories"] if a.split("/")[1] not in wear.THINGS), *(f"accessories/{n}/accessory.json" for n in wear.THINGS)]
    catalog["parts"] = {n: f"parts/{n}/part.json" for n in names if (ROOT / "parts" / n / "part.json").exists()}
    write_json(ROOT / "catalog.json", catalog)


def jobs():
    yield "head", None
    for slot, styles in (("hair", hair.STYLES), ("eyes", face.eyes()), ("brows", face.brows()), ("mouth", face.mouths()),
                         ("nose", face.noses()), ("cheeks", face.cheeks()), ("wear", wear.THINGS)):
        for style in styles:
            yield slot, style


def main(only):
    build_manifests()
    todo = [j for j in jobs() if not only or j[0] in only or f"{j[0]}:{j[1]}" in only]
    with ProcessPoolExecutor(4) as pool:
        for name, triangles, size in pool.map(build, todo):
            print(f"{name:24} {triangles:6} triangles {size / 1024:7.0f} KiB", flush=True)
    update_catalog()


if __name__ == "__main__":
    main(set(sys.argv[1:]))
