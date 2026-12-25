"""Check the generated files: names, bindings, and that no face part sinks into the head.

    python3 check.py [ambit-character-validate script] [first letters of the parts]
"""

import json
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

import build
import glb
import looks
import shape
from compose import ROOT, compose, read

KNOWN = {*shape.FIELDS, "EarSize", "EarPoint", "EyeSize", "EyeSpacing", "EyeHeight", "Blink", "BrowUp", *build.MOODS.values()}

POSES = ("Blink", "BrowUp", *build.MOODS.values())
# An expression that makes the cheeks full moves the head too.


def load(path):
    doc, blob = read(path)

    def array(i):
        a = doc["accessors"][i]
        kind, width = {5126: ("<f4", 3), 5125: ("<u4", 1), 5123: ("<u2", 1), 5121: ("u1", 4)}[a["componentType"]]
        return np.frombuffer(blob, kind, a["count"] * width, doc["bufferViews"][a["bufferView"]]["byteOffset"]).reshape(-1, width)

    out = {}
    for node in doc["nodes"]:
        mesh = doc["meshes"][node["mesh"]]
        prim = mesh["primitives"][0]
        p = array(prim["attributes"]["POSITION"]).astype(float)
        targets = {n: array(t["POSITION"]).astype(float) for n, t in zip(mesh.get("extras", {}).get("targetNames", []), prim.get("targets", []))}
        assert node["name"] not in out and np.isfinite(p).all() and set(targets) <= KNOWN, (path, node["name"])
        assert doc["materials"][prim["material"]]["name"] in glb.COLORS
        faces = array(prim["indices"]).reshape(-1, 3)
        assert faces.max() < len(p)
        assert all(np.isfinite(d).all() and len(d) == len(p) for d in targets.values())
        out[node["name"]] = p, faces, targets
    return out


def bend(part, weights):
    p, _, targets = part
    return p + sum(targets[n] * w for n, w in weights.items() if n in targets)


def height(scene, p):
    start = np.c_[p[:, :2], np.full(len(p), 3.0)].astype("f4")
    return p[:, 2] - 3 + scene.run(start, np.tile(np.array([0, 0, -1], "f4"), (len(p), 1)), query="DISTANCE")


def main(validator=None, only=""):
    base = load(ROOT / "human" / "model.glb")
    faces = {"rest": {}, **{f"face {k}": m for k, (_, m) in looks.FACES.items()}}
    faces.update({f"{n} {w:+}": {n: w} for n in (*shape.FIELDS, "EyeSize", "EyeSpacing", "EyeHeight") for w in (-1, 1)})
    scenes = {}
    for name, weights in faces.items():
        for pose, w in ((None, 0), *((p, w) for p in build.PUFFS for w in (0.5, 1))):
            scene = scenes[name, pose, w] = EmbreeScene()
            TriangleMesh(scene, bend(base["Head"], {**weights, pose: w}).astype("f4"), base["Head"][1].astype("i4"))
    problems = 0
    folders = sorted((ROOT / "parts").glob(f"{only}*"))
    for folder in folders:
        manifest, nodes = json.loads((folder / "part.json").read_text()), load(folder / "model.glb")
        assert manifest["id"] == folder.name
        for bindings in manifest.get("expressions", {}).values():
            assert bindings and all(b["target"] in nodes[b["node"]][2] for b in bindings), folder.name
        for bound in manifest.get("under", {}).values():
            assert set(bound["hide"]) <= set(nodes), folder.name
        if manifest["slot"] == "hair":
            continue
        # The head has the mouths of these, and a worn one goes inside.
        away = build.face.EXPRESSION_MOUTHS if manifest["slot"] == "mouth" else ()
        for name, part in nodes.items():
            top = height(scenes["rest", None, 0], part[0]) > 0.003  # the skirt around a piece starts inside the head
            for face, weights in faces.items():
                for pose, w in ((None, 0), *((n, w) for n in POSES if n in part[2] and n not in away for w in (0.5, 1))):
                    sunk = height(scenes[(face, pose, w) if pose in build.PUFFS else (face, None, 0)], bend(part, {**weights, pose: w})[top])
                    if (sunk < -0.003).mean() > 0.02:
                        problems += 1
                        print(f"{folder.name} {name}: {(sunk < 0).mean():.0%} inside the head, {sunk.min():.3f} ({face}, {pose} {w})")
    print(f"{len(folders)} parts, {problems} sunken pieces")
    if validator and not only:
        with tempfile.TemporaryDirectory() as folder:
            for name, (_, shape_id, parts, colors) in looks.CHARACTERS.items():
                look = dict(parts={k: v and f"{k}-{v}" for k, v in parts.items()}, morphs=looks.FACES[shape_id][1],
                            materials={k: looks.COLORS[k][v][1] for k, v in colors.items()})
                compose(Path(folder) / name, look)
                report = subprocess.run(["node", validator, f"{folder}/{name}/character.json"], capture_output=True, text=True)
                if report.returncode or report.stdout.strip():
                    problems += 1
                    print(name, report.stdout, report.stderr)
        manifests = [ROOT / "human" / "character.json", *(f / "part.json" for f in folders)]
        judge = lambda path: subprocess.run(["node", validator, path, *(["--against", manifests[0]] if path != manifests[0] else [])], capture_output=True, text=True)
        with ThreadPoolExecutor(4) as pool:
            for path, report in zip(manifests, pool.map(judge, manifests)):
                if report.returncode or report.stdout.strip():
                    problems += 1
                    print(path.parent.name, report.stdout, report.stderr)
        print(f"{len(manifests)} manifests validated")
        print(f"{len(looks.CHARACTERS)} sample characters validated")
    return problems


if __name__ == "__main__":
    sys.exit(1 if main(*sys.argv[1:]) else 0)
