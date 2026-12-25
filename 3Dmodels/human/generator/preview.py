"""Draw contact sheets of every part with the Ambit engine.

    PLAYWRIGHT=<folder with node_modules/playwright> python3 preview.py <engine dist> <output folder> [font.ttf] [sheet ...]
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

import build
import face
import hair
import looks
from compose import ROOT, compose

HERE = Path(__file__).resolve().parent
BASE = dict(hair="hair-short", eyes="eyes-pill", brows=None, mouth=None, nose=None, cheeks="cheeks-oval")
PAPER, INK = "#f6f3ef", "#4b4340"


def shoot(jobs, dist, size):
    """jobs: (look, options for compose, blink) -> images."""
    with tempfile.TemporaryDirectory() as folder:
        for i, (look, options, _) in enumerate(jobs):
            compose(Path(folder) / str(i), look, **options)
        listed = [dict(id=str(i), blink=j[2], wear=j[1].get("wear")) for i, j in enumerate(jobs)]
        browsers = []
        for k in range(min(4, len(jobs))):
            (Path(folder) / f"list{k}.json").write_text(json.dumps(listed[k::4]))
            browsers.append(subprocess.Popen(["node", HERE / "shoot.mjs", f"{folder}/list{k}.json", folder, dist], env={**os.environ, "SIZE": str(size)}))
        assert not any([b.wait() for b in browsers])
        return [Image.open(f"{folder}/{i}.png").convert("RGBA").copy() for i in range(len(jobs))]


def part_look(slot, name, without=()):
    parts = {**BASE, slot: name}
    for other in without:
        parts[other] = None
    return dict(parts=parts)


def titles(slot):
    out = {}
    for path in sorted((ROOT / "parts").glob(f"{slot}-*/part.json")):
        part = json.loads(path.read_text())
        out[part["id"]] = part["name"]
    return out


def face_look(face, parts=None, colors=None):
    morphs = looks.FACES[face][1]
    materials = {k: looks.COLORS[k][v][1] for k, v in (colors or {}).items()}
    if "Hair" in materials:
        materials["Brow"] = materials["Hair"]
    return dict(parts=parts or BASE, morphs=morphs, materials=materials)


def sample(character):
    _, face, parts, colors = character
    return face_look(face, {k: v and f"{k}-{v}" for k, v in parts.items()}, colors)


def ordered(slot):
    """Parts in the order of the generator, which goes from plain to unusual."""
    names = titles(slot)
    return [(f"{slot}-{k}", names[f"{slot}-{k}"]) for k in {"eyes": face.eyes, "hair": lambda: hair.STYLES, "brows": face.brows, "mouth": face.mouths, "nose": face.noses, "cheeks": face.cheeks}[slot]()]


HAIR_BOX = (0.18, 0.38, 0.82, 0.86)


def sheets():
    """name -> (title, columns, crop, [(label, [(look, options, blink), ...])])"""
    turned = dict(turn=-42)
    yield "hair", ("髪型（正面・ななめ・うしろ）", 3, None, [(t, [(part_look("hair", i), {}, 0), (part_look("hair", i), dict(turn=-55), 0), (part_look("hair", i), dict(turn=180), 0)]) for i, t in ordered("hair")])
    yield "eyes", ("目", 6, HAIR_BOX, [(t, [(part_look("eyes", i), {}, 0)]) for i, t in ordered("eyes")])
    yield "blink", ("まばたき（ふだん・半分・閉じる）", 4, HAIR_BOX, [(t, [(part_look("eyes", i), {}, b) for b in (0, 0.5, 1)]) for i, t in ordered("eyes")])
    moods = [({}, 0), ({}, 1), (dict(pose=dict(Smile=1)), 0), (dict(pose=dict(Surprise=1)), 0), (dict(pose=dict(Worry=1)), 0)]
    yield "moods", ("目の表情（ふだん・まばたき・にっこり・びっくり・困り顔）", 2, HAIR_BOX, [(t, [(part_look("eyes", i), o, b) for o, b in moods]) for i, t in ordered("eyes")])
    names = [build.MOODS[k] for k in build.MOODS if k not in ("smile", "surprise", "worry")]
    yield "expressions", ("ほかの表情", 1, HAIR_BOX, [(t, [(part_look("eyes", i), dict(pose={n: 1}), 0) for n in names]) for i, t in ordered("eyes")])
    for slot, title, style in (("brows", "眉", "center-part"), ("mouth", "口", "short")):
        looks_of = lambda i: {**part_look(slot, i), "parts": {**BASE, "hair": f"hair-{style}", slot: i}}
        yield slot, (f"{title}（ふだん・にっこり・びっくり・困り顔）", 3, HAIR_BOX, [(t, [(looks_of(i), o, 0) for o, b in moods if not b]) for i, t in ordered(slot)])
    yield "cheeks", ("ほお", 4, HAIR_BOX, [(t, [(part_look("cheeks", i), {}, 0)]) for i, t in ordered("cheeks")])
    yield "nose", ("鼻（正面・ななめ）", 4, HAIR_BOX, [(t, [(part_look("nose", i), o, 0) for o in ({}, turned)]) for i, t in ordered("nose")])
    bald = {**BASE, "hair": None}
    yield "faces", ("顔の形（髪なし・髪あり）", 4, None, [(f[0], [(face_look(k, bald), {}, 0), (face_look(k), {}, 0)]) for k, f in looks.FACES.items()])
    for key, title, slot in (("Skin", "肌の色", None), ("Hair", "髪の色", "hair-long"), ("Iris", "瞳の色", None)):
        parts = {**BASE, "hair": slot or BASE["hair"]} if key != "Iris" else {**BASE, "eyes": "eyes-ring"}
        yield f"color-{key.lower()}", (title, 5, HAIR_BOX if key == "Iris" else None, [(c[0], [(face_look("standard", parts, {key: k}), {}, 0)]) for k, c in looks.COLORS[key].items()])
    yield "characters", ("組み合わせの例", 4, None, [(c[0], [(sample(c), dict(turn=t), 0) for t in (0, -38)]) for c in looks.CHARACTERS.values()])
    wear = [("glasses", "めがね"), ("hat", "ぼうし"), ("headphones", "ヘッドホン")]
    people = ["haru", "hina", "sora", "amara", "yuki", "anne"]
    yield "accessories", ("既存の小物との組み合わせ", 3, None, [(f"{looks.CHARACTERS[k][0]}・{title}", [(sample(looks.CHARACTERS[k]), dict(turn=t, wear=item), 0) for t in (0, -38)]) for item, title in wear for k in people])


def draw(name, sheet, dist, out, font):
    title, columns, crop, items = sheet
    size = (460 if len(items[0][1]) > 1 else 560) if crop else 300
    images = iter(shoot([j for _, group in items for j in group], dist, size))
    box = tuple(round(size * k) for k in crop) if crop else (0, round(size * 0.02), size, size)
    w, h = box[2] - box[0], box[3] - box[1]
    group = len(items[0][1])
    cell, pad = w * group + 24, 60
    rows = -(-len(items) // columns)
    page = Image.new("RGB", (cell * columns + pad, (h + 58) * rows + 120), PAPER)
    pen = ImageDraw.Draw(page)
    big, small = ImageFont.truetype(font, 38), ImageFont.truetype(font, 24)
    pen.text((pad // 2 + 12, 34), f"{title}　{len(items)}種類", INK, big)
    for i, (label, shots) in enumerate(items):
        x, y = pad // 2 + i % columns * cell, 110 + i // columns * (h + 58)
        pen.rounded_rectangle((x + 6, y, x + cell - 6, y + h + 46), 18, "#ffffff")
        for k in range(group):
            image = next(images).crop(box)
            page.paste(image, (x + 12 + k * w, y + 4), image)
        pen.text((x + cell / 2, y + h + 22), label, INK, small, anchor="mm")
    page.save(out / f"{name}.png")
    return name


def main(dist, out, font, only=()):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    todo = [(n, s) for n, s in sheets() if not only or n in only]
    for job in todo:
        print(draw(*job, dist, out, font), flush=True)


if __name__ == "__main__":
    main(*sys.argv[1:4], sys.argv[4:])
