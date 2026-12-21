"""Build the six soft shapes and eight props. Run from examples/chat with
numpy, scipy, scikit-image, trimesh, fast-simplification installed."""

import json
from pathlib import Path
import struct
import numpy as np
import trimesh as tm
from skimage.measure import marching_cubes


def ball(center, radii, sub=3):
    mesh = tm.creation.icosphere(subdivisions=sub)
    mesh.vertices = mesh.vertices * radii + center
    return mesh


def export(path, parts):
    scene = tm.Scene()
    for name, mesh, color in parts:
        if mesh.volume < 0:
            mesh.invert()
        mesh.visual = tm.visual.TextureVisuals(
            material=tm.visual.material.PBRMaterial(
                name=name,
                baseColorFactor=list(bytes.fromhex(color)) + [255],
                roughnessFactor=0.82,
                metallicFactor=0.0,
            )
        )
        mesh.vertex_normals
        scene.add_geometry(mesh, node_name=name, geom_name=name)
    raw = scene.export(file_type="glb")
    size = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + size])
    blob = raw[28 + size :]
    for mat in doc["materials"]:
        pbr = mat["pbrMetallicRoughness"]
        rgb = np.array(pbr["baseColorFactor"][:3])
        pbr["baseColorFactor"] = [
            *np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4),
            1,
        ]
    for mesh in doc["meshes"]:
        if not mesh["name"].startswith(("Eye.", "Light.", "White.")):
            continue
        p = mesh["primitives"][0]
        a = doc["accessors"][p["attributes"]["POSITION"]]
        view = doc["bufferViews"][a["bufferView"]]
        v = np.frombuffer(
            blob, "<f4", count=a["count"] * 3, offset=view["byteOffset"]
        ).reshape(-1, 3)
        d = np.zeros_like(v)
        d[:, 1] = (eye_y - v[:, 1]) * 0.91
        if not mesh["name"].startswith("Eye."):
            d[:, 2] -= 0.24
        p["targets"] = [{"POSITION": len(doc["accessors"])}]
        mesh.update(weights=[0], extras={"targetNames": ["Blink"]})
        doc["accessors"].append(
            dict(
                bufferView=len(doc["bufferViews"]),
                componentType=5126,
                count=len(v),
                type="VEC3",
                min=d.min(0).tolist(),
                max=d.max(0).tolist(),
            )
        )
        doc["bufferViews"].append(
            dict(buffer=0, byteOffset=len(blob), byteLength=d.nbytes, target=34962)
        )
        blob += d.tobytes()
    doc["buffers"][0]["byteLength"] = len(blob)
    data = json.dumps(doc, separators=(",", ":")).encode()
    data += b" " * (-len(data) % 4)
    Path("public/" + path + ".glb").write_bytes(
        struct.pack(
            "<4sIIII", b"glTF", 2, 28 + len(data) + len(blob), len(data), 0x4E4F534A
        )
        + data
        + struct.pack("<II", len(blob), 0x004E4942)
        + blob
    )


def surface(f):
    v, i, _, _ = marching_cubes(f, 0, spacing=(0.023,) * 3)
    mesh = tm.Trimesh(v - 1.38, i)
    tm.smoothing.filter_taubin(mesh, iterations=9)
    return mesh.simplify_quadric_decimation(face_count=17400)


x, y, z = np.ogrid[-60:61, -60:61, -60:61]
x, y, z = x * 0.023, y * 0.023, z * 0.023


def ell(cx, cy, w, h, d):
    return np.sqrt(((x - cx) / w) ** 2 + ((y - cy) / h) ** 2 + (z / d) ** 2) - 1


def union(a, b, k=0.32):
    return np.minimum(a, b) - np.maximum(k - np.abs(a - b), 0) ** 2 / (4 * k)


def lobes(n, r, h, w, d):
    f = ell(0, 0, 0.78, 0.78, 0.76)
    for t in np.arange(n) * np.pi * 2 / n + 0.2:
        f = union(f, ell(r * np.sin(t), r * np.cos(t), w, h, d), 0.47)
    return f


R = np.sqrt(x * x + y * y)
angle = np.arctan2(x, y)
shapes = {
    "roo": (
        union(
            ell(0, -0.23, 1.12, 0.78, 0.75),
            union(
                ell(-0.52, 0.49, 0.397, 0.419, 0.48),
                ell(0.52, 0.49, 0.397, 0.419, 0.48),
            ),
            0.56,
        ),
        0.52,
        0.517,
        0.464,
        "00C9AF",
    ),
    "cloud": (lobes(6, 0.689, 0.378, 0.385, 0.56), 0.228, 0.056, 0.743, "D7DDFA"),
    "puff": (lobes(10, 0.717, 0.34, 0.34, 0.56), 0.23, 0.055, 0.728, "FF764C"),
    "mango": (
        np.sqrt(
            (R * (1 - 0.142 * np.cos(angle * 3) + 0.025 * np.cos(angle * 6))) ** 2
            + (z / 0.78) ** 2
        )
        - 0.962,
        0.265,
        0.025,
        0.733,
        "FFD039",
    ),
    "heart": (
        np.sqrt(
            (x / 1.02) ** 2
            + ((y - 0.52 * np.sqrt(x * x + 0.006) + 0.16) / 0.873) ** 2
            + (z / 0.72) ** 2
        )
        - 1,
        0.24,
        0.12,
        0.682,
        "ED60BD",
    ),
    "cube": (
        (np.abs(x) / 0.94) ** 3.3
        + (np.abs(y) / 0.95) ** 3.3
        + (np.abs(z) / 0.86) ** 3.3
        - 1,
        0.282,
        0.063,
        0.847,
        "4788FA",
    ),
}
for key, (field, dx, eye_y, depth, color) in shapes.items():
    group = [("Body", surface(field), color)]
    for sign, label in [(1, "L"), (-1, "R")]:
        xx = sign * dx
        if key == "roo":
            group.append(
                (
                    "White." + label,
                    ball([xx, eye_y, depth], [0.201, 0.22, 0.103]),
                    "FFFFFA",
                )
            )
            depth_eye, rx, ry = depth + 0.083, 0.155, 0.172
        else:
            depth_eye, rx, ry = depth, 0.085, 0.144
        group.append(
            ("Eye." + label, ball([xx, eye_y, depth_eye], [rx, ry, 0.083]), "151421")
        )
        group.append(
            (
                "Light." + label,
                ball(
                    [xx - 0.024, eye_y + 0.053, depth_eye + 0.077],
                    [0.024, 0.024, 0.013],
                    2,
                ),
                "FFFFFF",
            )
        )
    export("shapes/" + key, group)


def prop(name, *parts):
    export("wear/" + name, [("Tint", tm.util.concatenate(parts), "262331")])


def ring(cx, cy, r, tube, stretch=1):
    m = tm.creation.torus(
        major_radius=r, minor_radius=tube, major_sections=64, minor_sections=14
    )
    m.vertices[:, 1] *= stretch
    m.apply_translation([cx, cy, 0])
    return m


for kind in ["round", "sun", "square", "mono", "slim"]:
    pieces = []
    sides = [1] if kind == "mono" else [-1, 1]
    for side in sides:
        if kind in ["sun", "slim", "square"]:
            m = ball([0, 0, 0], [1, 1, 1], 4)
            if kind != "sun":
                m.vertices[:, :] = np.sign(m.vertices) * np.abs(m.vertices) ** 0.51
                m.vertices[:, 0] *= 1 + 0.145 * m.vertices[:, 1]
            m.vertices = m.vertices * [
                0.842,
                0.845 if kind == "sun" else 0.57,
                0.14,
            ] + [side, 0, 0]
            if kind == "slim":
                m.vertices[:, 1] += np.abs(m.vertices[:, 0]) * 0.18 - 0.13
        else:
            m = ring(side, 0, 0.826, 0.086, 1.18)
        pieces.extend([m, ball([side * 1.88, 0, 0], [0.19, 0.07, 0.08])])
    if kind != "mono":
        pieces.append(ball([0, 0.047, 0], [0.32, 0.068, 0.06]))
    prop(kind, *pieces)

wings = [ball([0, 0, 0.04], [0.18, 0.196, 0.22])]
for sign in [-1, 1]:
    m = ball([0, 0, 0], [1, 1, 1], 4)
    m.vertices = np.sign(m.vertices) * np.abs(m.vertices) ** 0.50
    m.vertices[:, 1] *= 0.29 + 0.135 * m.vertices[:, 0]
    m.vertices[:, 2] *= 0.205
    m.vertices[:, 0] = sign * (0.49 + 0.45 * m.vertices[:, 0])
    wings.append(m)
prop("bow", *wings)
hat = ball([0, 0, 0], [0.88, 0.292, 0.78], 4)
hat.vertices[:, 1] += hat.vertices[:, 0] * 0.24
prop("cap", hat, ball([-0.05, 0.276, 0], [0.091, 0.099, 0.082]))
band = tm.creation.torus(
    major_radius=1, minor_radius=0.051, major_sections=96, minor_sections=12
)
band.update_faces(band.triangles_center[:, 1] >= 0)
band.remove_unreferenced_vertices()
band.vertices[:, 1] *= 1.3
prop("phones", band, *[ball([s, -0.036, 0], [0.144, 0.357, 0.343]) for s in [-1, 1]])
