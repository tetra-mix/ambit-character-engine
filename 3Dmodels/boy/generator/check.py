"""Check each part, including the intermediate blink poses in the exported GLB."""

import json
from pathlib import Path
import struct

import numpy as np
import pymeshlab as ml
import trimesh as tm


def verify_mesh(name, points, faces):
    mesh = tm.Trimesh(points, faces, process=False)
    if not mesh.is_volume:
        raise ValueError(f"{name} is not a closed volume")
    inspector = ml.MeshSet()
    inspector.add_mesh(ml.Mesh(mesh.vertices, mesh.faces.astype("i")))
    inspector.compute_selection_by_self_intersections_per_face()
    count = inspector.current_mesh().selected_face_number()
    if count:
        raise ValueError(f"{name} has {count} self-intersecting triangles")


# Read the tightly packed float position and morph accessors from this generator.
path = Path(__file__).resolve().parent / "boy" / "model.glb"
data = path.read_bytes()
length = struct.unpack_from("<I", data, 12)[0]
doc = json.loads(data[20 : 20 + length])
scene = tm.load(path, process=False)


def positions(index):
    a = doc["accessors"][index]
    view = doc["bufferViews"][a["bufferView"]]
    assert a["componentType"] == 5126 and a["type"] == "VEC3"
    assert view.get("byteStride", 12) == 12
    offset = 28 + length + view.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.frombuffer(data, "<f4", count=3 * a["count"], offset=offset).reshape(
        -1, 3
    )


for item in doc["meshes"]:
    name = item["name"]
    mesh = scene.geometry[name]
    verify_mesh(name, mesh.vertices, mesh.faces)
    primitive = item["primitives"][0]
    if primitive.get("targets"):
        v = positions(primitive["attributes"]["POSITION"])
        delta = positions(primitive["targets"][0]["POSITION"])
        for t in (0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1.0):
            verify_mesh(f"{name} at {t:.3f}", v + t * delta, mesh.faces)
        print(name, "Blink OK")
    else:
        print(name, "OK")
