"""Write the GLB subset that Ambit reads: triangles, vertex colours, named morph targets."""

import json
import struct

import numpy as np

COLORS = {  # sRGB defaults. Appearance data replaces them by material name.
    "Skin": "#ffdecd", "Hair": "#322d2e", "Brow": "#322d2e", "Iris": "#110f10",
    "EyeWhite": "#ffffff", "EyeLine": "#110f10", "Glint": "#ffffff", "Mouth": "#8a4038",
    "MouthInner": "#8f3436", "Tongue": "#f08c8c", "Teeth": "#ffffff", "Cheek": "#f68b89", "Tear": "#8fcdf2",
}


def linear(color):
    c = np.array([int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c < 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def normals(p, f):
    n = np.zeros_like(p)
    face = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    for k in range(3):
        np.add.at(n, f[:, k], face)
    size = np.linalg.norm(n, axis=1, keepdims=True)
    return np.where(size > 1e-12, n / np.maximum(size, 1e-12), [0.0, 0.0, 1.0])


def write(path, nodes, colors=None, alpha=None):
    """nodes: dicts with name, material, position, faces, and optional normal, shade, targets.

    colors replaces some of the default COLORS for this file. alpha names the materials that one can see through, and how opaque
    they are.
    """
    palette, alpha = {**COLORS, **(colors or {})}, alpha or {}
    blob, views, accessors, meshes, out, materials = b"", [], [], [], [], []
    known = {}

    def add(data, kind, component, target):
        nonlocal blob
        key = kind, component, target, data.tobytes()
        if key in known:  # many expressions put a mouth away in the same way
            return known[key]
        a = dict(bufferView=len(views), componentType=component, count=len(data) if kind != "SCALAR" else data.size, type=kind)
        if component == 5121:
            a["normalized"] = True
        if component == 5126:
            a.update(min=data.min(0).tolist(), max=data.max(0).tolist())
        raw = np.ascontiguousarray(data).tobytes()
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(raw), target=target))
        blob += raw + b"\0" * (-len(raw) % 4)
        accessors.append(a)
        known[key] = len(accessors) - 1
        return known[key]

    for node in nodes:
        p, f = np.asarray(node["position"], "<f4"), np.asarray(node["faces"])
        n = np.asarray(node.get("normal", normals(p.astype(float), f)), "<f4")
        name = node["material"]
        if name not in materials:
            materials.append(name)
        attributes = dict(POSITION=add(p, "VEC3", 5126, 34962), NORMAL=add(n, "VEC3", 5126, 34962))
        if "shade" in node:
            s = np.asarray(node["shade"], float)
            s = np.repeat(s[:, None], 3, 1) if s.ndim == 1 else s
            rgb = np.clip(np.round(s * 255), 0, 255).astype("u1")
            attributes["COLOR_0"] = add(np.c_[rgb, np.full(len(rgb), 255, "u1")], "VEC4", 5121, 34962)
        index = f.ravel().astype("<u2" if len(p) < 65535 else "<u4")
        prim = dict(attributes=attributes, indices=add(index, "SCALAR", 5123 if index.dtype == "<u2" else 5125, 34963),
                    material=materials.index(name))
        mesh = dict(name=node["name"], primitives=[prim])
        targets = node.get("targets", {})
        if targets:
            prim["targets"] = [dict(POSITION=add(np.asarray(d, "<f4"), "VEC3", 5126, 34962)) for d in targets.values()]
            mesh.update(weights=[0.0] * len(targets), extras=dict(targetNames=list(targets)))
        out.append(dict(name=node["name"], mesh=len(meshes)))
        meshes.append(mesh)
    doc = dict(
        asset=dict(version="2.0", generator="ambit human-v1"), scene=0, scenes=[dict(nodes=list(range(len(out))))],
        nodes=out, meshes=meshes, buffers=[dict(byteLength=len(blob))], bufferViews=views, accessors=accessors,
        materials=[dict(name=m, doubleSided=True, pbrMetallicRoughness=dict(
            baseColorFactor=[*linear(palette[m]).round(5).tolist(), alpha.get(m, 1.0)], metallicFactor=0.0,
            roughnessFactor=0.55 if m == "Hair" else 0.8), **(dict(alphaMode="BLEND") if m in alpha else {})) for m in materials],
    )
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    path.write_bytes(struct.pack("<4sIIII", b"glTF", 2, 28 + len(text) + len(blob), len(text), 0x4E4F534A) + text
                     + struct.pack("<II", len(blob), 0x004E4942) + blob)
