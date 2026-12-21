"""Run with blender -b --python-exit-code 1 -P verify.py."""

import json
from pathlib import Path
import bpy

root = Path.cwd()
if not (root / "character.json").exists():
    root = Path(__file__).resolve().parent / "boy"
manifest = json.loads((root / "character.json").read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root / manifest["model"]))
scene = bpy.context.scene
meshes = [o for o in scene.objects if o.type == "MESH"]
count = sum(len(o.data.loop_triangles) for o in meshes)
assert 10000 <= count <= 50000
assert all(o.data.materials for o in meshes)
for side, label in [("Left", "L"), ("Right", "R")]:
    links = manifest["config"]["expressions"]["blink" + side]
    assert {b["node"] for b in links} == {"Eye." + label, "Glint." + label}
    for b in links:
        obj = scene.objects[b["node"]]
        assert (
            obj.location.x
            + sum(v.co.x for v in obj.data.vertices) / len(obj.data.vertices)
            > 0
        ) == (label == "L")
        key = obj.data.shape_keys.key_blocks[b["target"]]
        for frame, expected in [(1, 0), (32, 1), (40, 0)]:
            scene.frame_set(frame)
            assert abs(key.value - expected) < 0.01
print(manifest["id"], count, "triangles, Blink OK")
