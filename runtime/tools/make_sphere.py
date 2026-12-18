"""Write a morph-free UV sphere GLB used by the model-swap tests."""

import json
import math
import struct
import sys

RINGS, SEGMENTS = 24, 48

positions, normals, indices = [], [], []
for r in range(RINGS + 1):
    phi = math.pi * r / RINGS
    for s in range(SEGMENTS + 1):
        theta = 2 * math.pi * s / SEGMENTS
        n = (math.sin(phi) * math.cos(theta), math.cos(phi), math.sin(phi) * math.sin(theta))
        normals.extend(n)
        positions.extend(c * 0.5 for c in n)
for r in range(RINGS):
    for s in range(SEGMENTS):
        a = r * (SEGMENTS + 1) + s
        b = a + SEGMENTS + 1
        indices.extend((a, a + 1, b, a + 1, b + 1, b))

pos_bytes = struct.pack(f"<{len(positions)}f", *positions)
nrm_bytes = struct.pack(f"<{len(normals)}f", *normals)
idx_bytes = struct.pack(f"<{len(indices)}H", *indices)
binary = pos_bytes + nrm_bytes + idx_bytes
binary += b"\0" * (-len(binary) % 4)
count = len(positions) // 3

gltf = {
    "asset": {"version": "2.0"},
    "scene": 0,
    "scenes": [{"nodes": [0]}],
    "nodes": [{"name": "Ball", "mesh": 0}],
    "meshes": [{"name": "Ball", "primitives": [{
        "attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "material": 0}]}],
    "materials": [{"name": "Ball", "pbrMetallicRoughness": {
        "baseColorFactor": [0.25, 0.45, 0.85, 1], "metallicFactor": 0, "roughnessFactor": 0.6}}],
    "buffers": [{"byteLength": len(binary)}],
    "bufferViews": [
        {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_bytes)},
        {"buffer": 0, "byteOffset": len(pos_bytes), "byteLength": len(nrm_bytes)},
        {"buffer": 0, "byteOffset": len(pos_bytes) + len(nrm_bytes), "byteLength": len(idx_bytes)},
    ],
    "accessors": [
        {"bufferView": 0, "componentType": 5126, "count": count, "type": "VEC3",
         "min": [-0.5, -0.5, -0.5], "max": [0.5, 0.5, 0.5]},
        {"bufferView": 1, "componentType": 5126, "count": count, "type": "VEC3"},
        {"bufferView": 2, "componentType": 5123, "count": len(indices), "type": "SCALAR"},
    ],
}
text = json.dumps(gltf, separators=(",", ":")).encode()
text += b" " * (-len(text) % 4)
total = 12 + 8 + len(text) + 8 + len(binary)
with open(sys.argv[1], "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, total))
    f.write(struct.pack("<I4s", len(text), b"JSON") + text)
    f.write(struct.pack("<I4s", len(binary), b"BIN\0") + binary)
