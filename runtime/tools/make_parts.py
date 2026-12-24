"""Write the small character with parts that the tests use: test/fixtures/packages/doll and test/fixtures/parts."""

import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "test" / "fixtures"
RINGS, SEGMENTS = 12, 24


def ellipsoid(center, radius, first=0, last=RINGS):
    """Rings from `first` to `last`, counted from the top."""
    pos, nrm, idx = [], [], []
    for r in range(first, last + 1):
        phi = math.pi * r / RINGS
        for s in range(SEGMENTS + 1):
            theta = 2 * math.pi * s / SEGMENTS
            n = (math.sin(phi) * math.cos(theta), math.cos(phi), math.sin(phi) * math.sin(theta))
            pos.append(tuple(c + k * v for c, k, v in zip(center, radius, n)))
            m = [v / k for v, k in zip(n, radius)]
            length = math.sqrt(sum(v * v for v in m))
            nrm.append(tuple(v / length for v in m))
    for r in range(last - first):
        for s in range(SEGMENTS):
            a = r * (SEGMENTS + 1) + s
            b = a + SEGMENTS + 1
            idx += [a, a + 1, b, a + 1, b + 1, b]
    return pos, nrm, idx


def wider(p):
    """FaceWidth: a fifth wider at 1."""
    return (0.2 * p[0], 0, 0)


def write(path, nodes, colors):
    binary = bytearray()
    views, accessors, meshes, names = [], [], [], []

    def accessor(values, kind, component, fmt):
        while len(binary) % 4:
            binary.append(0)
        data = struct.pack(f"<{len(values)}{fmt}", *values)
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        binary.extend(data)
        size = 3 if kind == "VEC3" else 1
        out = {"bufferView": len(views) - 1, "componentType": component, "count": len(values) // size, "type": kind}
        if kind == "VEC3":
            out["min"] = [min(values[i::3]) for i in range(3)]
            out["max"] = [max(values[i::3]) for i in range(3)]
        accessors.append(out)
        return len(accessors) - 1

    def flat(vectors):
        return [struct.unpack("<f", struct.pack("<f", c))[0] for v in vectors for c in v]

    materials = list(colors)
    for name, (pos, nrm, idx), material, targets in nodes:
        primitive = {
            "attributes": {"POSITION": accessor(flat(pos), "VEC3", 5126, "f"), "NORMAL": accessor(flat(nrm), "VEC3", 5126, "f")},
            "indices": accessor(idx, "SCALAR", 5123, "H"), "material": materials.index(material),
        }
        mesh = {"name": name, "primitives": [primitive]}
        if targets:
            primitive["targets"] = [{"POSITION": accessor(flat([f(p) for p in pos]), "VEC3", 5126, "f")} for f in targets.values()]
            mesh["extras"] = {"targetNames": list(targets)}
            mesh["weights"] = [0] * len(targets)
        meshes.append(mesh)
        names.append(name)
    while len(binary) % 4:
        binary.append(0)
    gltf = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": list(range(len(names)))}],
        "nodes": [{"name": n, "mesh": i} for i, n in enumerate(names)], "meshes": meshes,
        "materials": [{"name": m, "pbrMetallicRoughness": {"baseColorFactor": [*c, 1], "metallicFactor": 0, "roughnessFactor": 0.7}}
                      for m, c in colors.items()],
        "buffers": [{"byteLength": len(binary)}], "bufferViews": views, "accessors": accessors,
    }
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(binary)) + struct.pack("<I4s", len(text), b"JSON") + text
                     + struct.pack("<I4s", len(binary), b"BIN\0") + bytes(binary))


def manifest(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2) + "\n")


def eye(side, height):
    center = (0.38 * side, 0.0, 0.93)

    def blink(p):
        return (0, 0.9 * (center[1] - p[1]), 0)
    return (f"Eye.{'L' if side > 0 else 'R'}", ellipsoid(center, (0.13, height, 0.08)), "Iris", {"Blink": blink, "FaceWidth": wider})


SHAPE = {"FaceWidth": wider}
write(ROOT / "packages/doll/model.glb", [("Head", ellipsoid((0, 0, 0), (1, 1, 1)), "Skin", SHAPE)], {"Skin": (0.9, 0.6, 0.45)})
write(ROOT / "parts/hair-cap/model.glb", [
    ("Hair", ellipsoid((0, 0, -0.08), (1.1, 1.1, 1.08), 3, 5), "Hair", SHAPE),
    ("HairTop", ellipsoid((0, 0, -0.08), (1.1, 1.1, 1.08), 0, 3), "Hair", SHAPE)], {"Hair": (0.1, 0.05, 0.03)})
write(ROOT / "parts/hair-tall/model.glb", [
    ("Hair", ellipsoid((0, 0.5, -0.08), (1.1, 1.3, 1.08), 0, 7), "Hair", SHAPE),
    ("HairUnderHat", ellipsoid((0, 0, -0.08), (1.1, 1.1, 1.08), 2, 5), "Hair", SHAPE)], {"Hair": (0.1, 0.05, 0.03)})
for name, height in (("round", 0.16), ("flat", 0.06)):
    write(ROOT / f"parts/eyes-{name}/model.glb", [eye(1, height), eye(-1, height)], {"Iris": (0.05, 0.05, 0.08)})

manifest(ROOT / "packages/doll/character.json", {
    "packageVersion": 2, "kind": "character", "id": "doll", "model": "./model.glb",
    "config": {
        "version": 4,
        "anchors": {"head": {"node": "Head", "position": [0, 1, 0]}, "ear.left": {"node": "Head", "position": [1, 0, 0]}},
        "measurements": {"headWidth": 1},
    },
    "customization": "./customization.json",
})
manifest(ROOT / "packages/doll/customization.json", {
    "version": 1, "family": "doll-v1",
    "slots": {"hair": {"name": "Hair", "default": "hair-cap"}, "eyes": {"default": "eyes-round", "required": True}},
    "morphs": {"faceWidth": {"target": "FaceWidth", "min": -1, "max": 1, "measurements": {"headWidth": 0.2}}},
    "materials": {"skin": {"material": "Skin", "swatches": ["#f2c9a1", "#8d5524"]}, "hair": {"material": "Hair"}, "iris": {"material": "Iris"}},
    "presets": {"wide": {"name": "Wide", "morphs": {"faceWidth": 0.8}}},
})
part = {"packageVersion": 1, "kind": "part", "family": "doll-v1", "model": "./model.glb"}
BLINK = {"blinkLeft": [{"node": "Eye.L", "target": "Blink"}], "blinkRight": [{"node": "Eye.R", "target": "Blink"}]}
manifest(ROOT / "parts/hair-cap/part.json", {**part, "id": "hair-cap", "name": "Cap", "slot": "hair",
                                             "under": {"headwear": {"hide": ["HairTop"]}}})
manifest(ROOT / "parts/hair-tall/part.json", {**part, "id": "hair-tall", "revision": 3, "slot": "hair",
                                              "under": {"headwear": {"hide": ["Hair"], "show": ["HairUnderHat"]}}})
manifest(ROOT / "parts/eyes-round/part.json", {**part, "id": "eyes-round", "slot": "eyes", "expressions": BLINK})
manifest(ROOT / "parts/eyes-flat/part.json", {**part, "id": "eyes-flat", "slot": "eyes", "expressions": BLINK})
manifest(ROOT / "parts/hair-other/part.json", {**part, "id": "hair-other", "family": "cat-v1", "slot": "hair", "model": "./model.glb"})
write(ROOT / "parts/hair-other/model.glb", [("Hair", ellipsoid((0, 1, 0), (0.2, 0.2, 0.2)), "Hair", {})], {"Hair": (1, 0, 0)})
manifest(ROOT / "catalog.json", {
    "catalogVersion": 1, "characters": ["packages/doll/character.json"], "accessories": [],
    "parts": {**{n: f"parts/{n}/part.json" for n in ("hair-cap", "hair-tall", "eyes-round", "eyes-flat")},
              "hair-other": "parts/hair-other/part.json"},
})
