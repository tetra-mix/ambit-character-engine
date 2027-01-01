"""Attach Blink deltas in glTF coordinates, preserving the sculpt's vertex order."""

import json, struct
import numpy as np
from scipy.interpolate import LinearNDInterpolator
from pathlib import Path

pack = struct.pack
folder = Path("boy")
path = folder / "model.glb"
data = path.read_bytes()
size = struct.unpack_from("<I", data, 12)[0]
doc = json.loads(data[20 : 20 + size])
blob = data[28 + size :]
scale, ey = 160, -57
skin = next(m for m in doc["meshes"] if m["name"] == "face")
pos = doc["accessors"][skin["primitives"][0]["attributes"]["POSITION"]]
buf = doc["bufferViews"][pos["bufferView"]]
xyz = (
    np.frombuffer(
        blob, "<f4", count=pos["count"] * 3, offset=buf.get("byteOffset", 0)
    ).reshape(-1, 3)
    * scale
)
visible = xyz[xyz[:, 2] > 40]
face_depth = LinearNDInterpolator(visible[:, :2], visible[:, 2])
# The palette is encoded as sRGB. glTF stores linear base colors.
for mat in doc["materials"]:
    pbr = mat["pbrMetallicRoughness"]
    rgb = np.array(pbr["baseColorFactor"][:3])
    pbr["baseColorFactor"] = np.r_[
        np.where(rgb < 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4), 1.0
    ].tolist()
bindings = {}
for node in doc["nodes"]:
    name = node["name"]
    if not name.startswith(("eye", "light")):
        continue
    eye = name.startswith("eye")
    side = name[-1]
    label = ("Eye." if eye else "Glint.") + side
    mesh = doc["meshes"][node["mesh"]]
    node["name"] = mesh["name"] = label
    p = mesh["primitives"][0]
    acc = doc["accessors"][p["attributes"]["POSITION"]]
    view = doc["bufferViews"][acc["bufferView"]]
    points = np.frombuffer(
        blob,
        "<f4",
        count=3 * acc["count"],
        offset=view.get("byteOffset", 0) + acc.get("byteOffset", 0),
    ).reshape(-1, 3)
    x, y, z = points.T * scale

    def surface(y):
        return face_depth(x, y)

    closed = ey + (y - ey) * 0.105
    dst = np.stack(
        [
            x,
            closed,
            surface(closed)
            + (z - surface(y)) * (0.65 if eye else 0.2)
            - (0 if eye else scale * 0.023),
        ],
        1,
    )
    delta = np.ascontiguousarray(dst / scale - points, dtype="<f4")
    p["targets"] = [{"POSITION": len(doc["accessors"])}]
    doc["accessors"].append(
        dict(
            bufferView=len(doc["bufferViews"]),
            componentType=5126,
            count=len(x),
            type="VEC3",
            min=delta.min(0).tolist(),
            max=delta.max(0).tolist(),
        )
    )
    doc["bufferViews"].append(
        dict(buffer=0, byteOffset=len(blob), byteLength=delta.nbytes, target=34962)
    )
    blob += delta.tobytes()
    mesh.update(weights=[0.0], extras=dict(targetNames=["Blink"]))
    bindings.setdefault("blinkLeft" if side == "L" else "blinkRight", []).append(
        dict(node=label, target="Blink")
    )
assert sum(map(len, bindings.values())) == 4


# Same 24 fps blink timing as the reference cat.
def scalar(values):
    global blob
    a = np.asarray(values, dtype="<f4")
    doc["accessors"].append(
        dict(
            bufferView=len(doc["bufferViews"]),
            componentType=5126,
            count=len(a),
            type="SCALAR",
            min=[float(a.min())],
            max=[float(a.max())],
        )
    )
    doc["bufferViews"].append(dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes))
    blob += a.tobytes()
    return len(doc["accessors"]) - 1


times = scalar([f / 24 for f in (0, 28, 31, 33, 37, 60)])
weights = scalar([0, 0, 1, 1, 0, 0])
channels = [
    dict(sampler=0, target=dict(node=i, path="weights"))
    for i, n in enumerate(doc["nodes"])
    if n["name"].startswith(("Eye.", "Glint."))
]
doc["animations"] = [
    dict(
        name="Blink",
        channels=channels,
        samplers=[dict(input=times, output=weights, interpolation="LINEAR")],
    )
]
for m in doc["meshes"]:
    for prim in m["primitives"]:
        for i in [*prim["attributes"].values(), prim["indices"]]:
            doc["bufferViews"][doc["accessors"][i]["bufferView"]]["target"] = (
                34963 if i == prim["indices"] else 34962
            )
# All meshes use world coordinates. This extra frame lets legacy accessories
# use their authoring units without changing any vertices or morph targets.
bounds = [doc["accessors"][m["primitives"][0]["attributes"]["POSITION"]]
          for m in doc["meshes"]]
width, height, depth = [
    max(a["max"][i] for a in bounds) - min(a["min"][i] for a in bounds)
    for i in range(3)
]
unit = height / 968.946
doc["scenes"][0]["nodes"].append(len(doc["nodes"]))
doc["nodes"].append(dict(name="Head", scale=[unit] * 3))
doc["buffers"][0]["byteLength"] = len(blob)
head = json.dumps(doc, separators=(",", ":")).encode()
head += b" " * (-len(head) % 4)
path.write_bytes(
    pack("<4sIIII", b"glTF", 2, 28 + len(head) + len(blob), len(head), 0x4E4F534A)
    + head
    + pack("<II", len(blob), 0x004E4942)
    + blob
)
# Legacy raw GLBs and fit-enabled packages share the same mounting points.
def mount(x, y, z):
    return dict(node="Head", position=[round(v / unit, 4) for v in (x, y, z)])


cfg = dict(
    version=4,
    expressions=bindings,
    anchors={
        "head": mount(0, 0.91, 0.019),
        "face": mount(0, ey / scale, 0.987),
        "ear.left": mount(0.995, -0.45625, 0.256),
        "ear.right": mount(-0.995, -0.45625, 0.256),
        "neck": mount(0, -0.975, 0.18),
        "front": mount(0, -0.69, 0.88),
        "back": mount(0, 0, -1.08),
    },
    # Ambit v0.4 measures lengths relative to the neutral model's height.
    measurements=dict(
        eyeDistance=round(117 / scale / height, 6),
        headWidth=round(width / height, 6),
        headDepth=round(depth / height, 6),
    ),
    accessoryOverrides={
        "hat": dict(scale=[0.78, 0.78, 0.78]),
        "headphones": dict(position=[0, -0.27, 0.11], scale=[0.62, 0.9, 0.77]),
    },
)
package = dict(
    packageVersion=1,
    kind="character",
    id="soft-boy",
    name="Soft Boy",
    model="./model.glb",
    license="MIT",
    config=cfg,
)
(folder / "character.json").write_text(json.dumps(package, indent=2) + "\n")
