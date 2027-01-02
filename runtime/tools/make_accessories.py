"""Write the simple accessory GLBs used by the tests and the accessories example.

The reference height is 968.946 accessory units. Each GLB origin sits on the anchor
named in its manifest (see docs/v0.2/boy.json for legacy anchors). Parts that share a
material name share one glTF material, so a material override recolours all of them.
"""

import json
import math
import os
import struct
import sys


def torus(cx, cy, cz, radius, tube, arc=2 * math.pi, start=0.0, axis="z", rings=48, sides=16):
    pos, nrm, idx = [], [], []
    for i in range(rings + 1):
        u = start + arc * i / rings
        for j in range(sides + 1):
            v = 2 * math.pi * j / sides
            n = (math.cos(u) * math.cos(v), math.sin(u) * math.cos(v), math.sin(v))
            p = ((radius + tube * math.cos(v)) * math.cos(u), (radius + tube * math.cos(v)) * math.sin(u), tube * math.sin(v))
            if axis == "x":
                n, p = (n[2], n[1], n[0]), (p[2], p[1], p[0])
            pos.append((p[0] + cx, p[1] + cy, p[2] + cz))
            nrm.append(n)
    for i in range(rings):
        for j in range(sides):
            a = i * (sides + 1) + j
            b = a + sides + 1
            idx.extend((a, b, a + 1, a + 1, b, b + 1))
    return pos, nrm, idx


def cylinder(cx, cy, cz, radius, height, axis="y", segments=48):
    def place(x, y, z):
        return (y, x, z) if axis == "x" else (x, y, z) if axis == "y" else (x, z, y)

    pos, nrm, idx = [], [], []
    for s in range(segments + 1):
        t = 2 * math.pi * s / segments
        x, z = radius * math.cos(t), radius * math.sin(t)
        for y in (0.0, height):
            p = place(x, y, z)
            pos.append((p[0] + cx, p[1] + cy, p[2] + cz))
            nrm.append(place(math.cos(t), 0.0, math.sin(t)))
    for s in range(segments):
        a = s * 2
        idx.extend((a, a + 1, a + 2, a + 1, a + 3, a + 2))
    for y, ny in ((0.0, -1.0), (height, 1.0)):
        centre = len(pos)
        p = place(0.0, y, 0.0)
        pos.append((p[0] + cx, p[1] + cy, p[2] + cz))
        nrm.append(place(0.0, ny, 0.0))
        for s in range(segments + 1):
            t = 2 * math.pi * s / segments
            p = place(radius * math.cos(t), y, radius * math.sin(t))
            pos.append((p[0] + cx, p[1] + cy, p[2] + cz))
            nrm.append(place(0.0, ny, 0.0))
        for s in range(segments):
            idx.extend((centre, centre + 1 + s, centre + 2 + s))
    return pos, nrm, idx


def save(path, gltf, binary):
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(text) + 8 + len(binary)))
        f.write(struct.pack("<I4s", len(text), b"JSON") + text)
        f.write(struct.pack("<I4s", len(binary), b"BIN\0") + binary)


def write(path, parts):
    binary = b""
    views, accessors, meshes, nodes, materials = [], [], [], [], []
    material_index = {}

    def add(data):
        nonlocal binary
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        binary += data
        binary += b"\0" * (-len(binary) % 4)
        return len(views) - 1

    for name, (pos, nrm, idx), material_name, color, blend in parts:
        flat = [c for p in pos for c in p]
        p_view = add(struct.pack(f"<{len(flat)}f", *flat))
        n_view = add(struct.pack(f"<{len(flat)}f", *[c for n in nrm for c in n]))
        i_view = add(struct.pack(f"<{len(idx)}I", *idx))
        lo = [min(p[k] for p in pos) for k in range(3)]
        hi = [max(p[k] for p in pos) for k in range(3)]
        base = len(accessors)
        accessors += [
            {"bufferView": p_view, "componentType": 5126, "count": len(pos), "type": "VEC3", "min": lo, "max": hi},
            {"bufferView": n_view, "componentType": 5126, "count": len(pos), "type": "VEC3"},
            {"bufferView": i_view, "componentType": 5125, "count": len(idx), "type": "SCALAR"},
        ]
        if material_name not in material_index:
            material = {"name": material_name, "pbrMetallicRoughness": {
                "baseColorFactor": color, "metallicFactor": 0, "roughnessFactor": 0.5}}
            if blend:
                material["alphaMode"] = "BLEND"
            material_index[material_name] = len(materials)
            materials.append(material)
        meshes.append({"name": name, "primitives": [{
            "attributes": {"POSITION": base, "NORMAL": base + 1}, "indices": base + 2,
            "material": material_index[material_name]}]})
        nodes.append({"name": name, "mesh": len(meshes) - 1})

    gltf = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes, "meshes": meshes, "materials": materials,
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": views, "accessors": accessors,
    }
    save(path, gltf, binary)


def glasses(frame_color, lens_color, tube):
    return [
        ("Rim.L", torus(171, 0, 0, 100, tube), "Frame", frame_color, False),
        ("Rim.R", torus(-171, 0, 0, 100, tube), "Frame", frame_color, False),
        ("Bridge", torus(0, -10, 0, 60, tube - 4, arc=math.pi * 0.6, start=math.pi * 0.2), "Frame", frame_color, False),
        ("Lens.L", cylinder(171, 0, -4, 92, 4, axis="z"), "Lens", lens_color, True),
        ("Lens.R", cylinder(-171, 0, -4, 92, 4, axis="z"), "Lens", lens_color, True),
    ]


def main(out):
    def path(name):
        os.makedirs(os.path.join(out, name), exist_ok=True)
        return os.path.join(out, name, "model.glb")

    write(path("glasses"), glasses([0.12, 0.1, 0.1, 1], [0.55, 0.75, 0.95, 0.35], 14))
    write(path("sunglasses"), glasses([0.9, 0.3, 0.35, 1], [0.05, 0.05, 0.08, 0.85], 16))
    write(path("hat"), [
        ("Brim", cylinder(0, 0, 0, 300, 24), "Hat", [0.2, 0.25, 0.45, 1], False),
        ("Crown", cylinder(0, 24, 0, 190, 240), "Hat", [0.2, 0.25, 0.45, 1], False),
        ("Band", cylinder(0, 24, 0, 194, 50), "Band", [0.95, 0.75, 0.3, 1], False),
    ])
    write(path("headphones"), [
        ("Band", torus(0, -300, 0, 560, 26, arc=math.pi, start=0.0, axis="z"), "Band", [0.2, 0.2, 0.22, 1], False),
        ("Cup.L", cylinder(530, -330, 0, 150, 90, axis="x"), "Cup", [0.85, 0.4, 0.5, 1], False),
        ("Cup.R", cylinder(-620, -330, 0, 150, 90, axis="x"), "Cup", [0.85, 0.4, 0.5, 1], False),
    ])


if __name__ == "__main__":
    main(sys.argv[1])
