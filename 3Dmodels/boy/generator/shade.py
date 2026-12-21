"""Bake soft occlusion and a subtle warm gradient into linear COLOR_0."""

import json, struct
import numpy as np
from pathlib import Path
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh

path = Path("boy/model.glb")
data = path.read_bytes()
size = struct.unpack_from("<I", data, 12)[0]
doc = json.loads(data[20 : 20 + size])
blob = data[28 + size :]
scene = EmbreeScene()
parts = []


def read(i):
    a = doc["accessors"][i]
    v = doc["bufferViews"][a["bufferView"]]
    return np.frombuffer(
        blob,
        {5126: "<f4", 5125: "<i4"}[a["componentType"]],
        count=a["count"] * (3 if a["type"] == "VEC3" else 1),
        offset=v.get("byteOffset", 0),
    ).reshape(-1, 3)


for mesh in doc["meshes"]:
    if mesh["name"].startswith(("Eye", "Glint", "blush")):
        continue
    p = mesh["primitives"][0]
    attr = p["attributes"]
    v, n = read(attr["POSITION"]), read(attr["NORMAL"])
    faces = read(p["indices"])
    geo = TriangleMesh(scene, v.copy(), faces.copy())
    parts.append((attr, v, n, faces, geo, mesh["name"]))
for attr, v, n, faces, geo, name in parts:
    start = v + 0.006 * n
    blocked = np.zeros(len(n))
    samples = 192
    for i in range(samples):
        h = (i + 0.5) * 2 / samples - 1
        r = np.sqrt(1 - h * h)
        d = np.array([r * np.cos(2.399963 * i), h, r * np.sin(2.399963 * i)], "f")
        weight = n @ d
        idx = weight > 0
        hits = scene.run(start[idx], np.tile(d, (int(idx.sum()), 1)))
        blocked[idx] += weight[idx] * (hits >= 0)
    occlusion = np.clip(blocked * 4 / samples, 0, 1)
    a, b = (faces.ravel(), np.roll(faces, 1, axis=1).ravel())
    for _ in range(2):
        occlusion = 0.4 * occlusion + 0.6 * np.bincount(
            a, weights=occlusion[b]
        ) / np.bincount(a)
    warm = np.clip(0.5 - 0.46 * v[:, 1], 0, 1)
    rgb = (1 - occlusion[:, None] * [0.38, 0.46, 0.53]) * (
        1 - warm[:, None] * [0.008, 0.055, 0.10]
    )
    if name == "hair":
        rgb = (1 - occlusion[:, None] * [0.66, 0.64, 0.61]) * (
            1 - warm[:, None] * [0.34, 0.30, 0.20]
        )
        # Keep the final linear colour while respecting the glTF COLOR_0 limit.
        pbr = next(m for m in doc["materials"] if m["name"] == "hair")[
            "pbrMetallicRoughness"
        ]
        pbr["baseColorFactor"][:3] = [v * 1.25 for v in pbr["baseColorFactor"][:3]]
        sheen = np.clip((v[:, 1] - 0.05) * 1.3, 0, 1)
        rgb += sheen[:, None] * np.array([0.20, 0.18, 0.17])
        rgb /= 1.25
    if name.startswith("concha."):
        # Fade from a muted pink in the hollow to peach at the ear rim.
        offset = v * 160
        u = 0.80 * (np.abs(offset[:, 0]) - 136) - 0.60 * (offset[:, 2] - 41)
        radius = ((u - 1) / 12) ** 2 + ((offset[:, 1] + 73) / 14) ** 2
        tint = np.exp(-radius * 1.9)
        rgb = (1 - occlusion[:, None] * [0.12, 0.16, 0.17]) * (
            1 - tint[:, None] * [0.01, 0.21, 0.135]
        )
    if name.startswith("ear."):
        rgb = 1 - occlusion[:, None] * [0.19, 0.26, 0.30]
    assert np.all((rgb >= 0) & (rgb <= 1)), name
    values = np.ascontiguousarray(rgb, dtype="<f4")
    attr["COLOR_0"] = len(doc["accessors"])
    doc["accessors"].append(
        dict(
            bufferView=len(doc["bufferViews"]),
            componentType=5126,
            count=len(v),
            type="VEC3",
        )
    )
    doc["bufferViews"].append(
        dict(buffer=0, byteOffset=len(blob), byteLength=values.nbytes, target=34962)
    )
    blob += values.tobytes()
doc["buffers"][0]["byteLength"] = len(blob)
head = json.dumps(doc, separators=(",", ":")).encode()
head += b" " * (-len(head) % 4)
path.write_bytes(
    struct.pack(
        "<4sIIII", b"glTF", 2, 28 + len(head) + len(blob), len(head), 0x4E4F534A
    )
    + head
    + struct.pack("<II", len(blob), 0x004E4942)
    + blob
)
