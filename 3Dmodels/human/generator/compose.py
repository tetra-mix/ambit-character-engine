"""Join the base and chosen parts into one ordinary character package (Config v4).

An engine without part support can load the result, and the previews use it.
"""

import json
import struct
from pathlib import Path

import glb
import shape

ROOT = Path(__file__).resolve().parents[2]
MATERIAL_KEYS = ("Skin", "Hair", "Brow", "Iris", "Cheek", "Mouth")


def read(path):
    data = path.read_bytes()
    size = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20 : 20 + size]), data[28 + size :]


def compose(folder, look, turn=0.0, hide=()):
    """look: parts {slot: id}, morphs {name: weight}, materials {name: "#rrggbb"}."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    doc = dict(asset=dict(version="2.0"), scene=0, nodes=[], meshes=[], materials=[], accessors=[], bufferViews=[])
    blob, expressions, index = b"", {}, {}
    sources = [ROOT / "human" / "model.glb"]
    for part in look.get("parts", {}).values():
        if part:
            sources.append(ROOT / "parts" / part / "model.glb")
            manifest = json.loads((ROOT / "parts" / part / "part.json").read_text())
            for key, bindings in manifest.get("expressions", {}).items():
                expressions.setdefault(key, []).extend(bindings)
    morphs = look.get("morphs", {})
    for source in sources:
        d, b = read(source)
        views, accessors = len(doc["bufferViews"]), len(doc["accessors"])
        for v in d["bufferViews"]:
            doc["bufferViews"].append({**v, "byteOffset": v["byteOffset"] + len(blob)})
        blob += b
        doc["accessors"] += [{**a, "bufferView": a["bufferView"] + views} for a in d["accessors"]]
        for node in d["nodes"]:
            if node["name"] in hide:
                continue
            mesh = d["meshes"][node["mesh"]]
            prim = mesh["primitives"][0]
            name = d["materials"][prim["material"]]["name"]
            if name not in index:
                index[name] = len(doc["materials"])
                m = json.loads(json.dumps(d["materials"][prim["material"]]))
                color = look.get("materials", {}).get(name)
                if color:
                    m["pbrMetallicRoughness"]["baseColorFactor"] = [*glb.linear(color).tolist(), 1.0]
                doc["materials"].append(m)
            prim = {**prim, "material": index[name], "indices": prim["indices"] + accessors,
                    "attributes": {k: v + accessors for k, v in prim["attributes"].items()}}
            new = dict(name=node["name"], primitives=[prim])
            if "targets" in prim:
                prim["targets"] = [{k: v + accessors for k, v in t.items()} for t in prim["targets"]]
                names = mesh["extras"]["targetNames"]
                new.update(extras=mesh["extras"], weights=[float(morphs.get(n, 0)) for n in names])
            doc["nodes"].append(dict(name=node["name"], mesh=len(doc["meshes"])))
            doc["meshes"].append(new)
    import math

    a = math.radians(turn) / 2
    count = len(doc["nodes"])
    doc["nodes"].append(dict(name="Root", rotation=[0, math.sin(a), 0, math.cos(a)], children=list(range(count))))
    doc["scenes"] = [dict(nodes=[count])]
    doc["buffers"] = [dict(byteLength=len(blob))]
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    (folder / "model.glb").write_bytes(
        struct.pack("<4sIIII", b"glTF", 2, 28 + len(text) + len(blob), len(text), 0x4E4F534A) + text
        + struct.pack("<II", len(blob), 0x004E4942) + blob)
    package = dict(packageVersion=1, kind="character", id=folder.name, model="./model.glb", license="CC0-1.0",
                   config=dict(version=4, expressions=expressions))
    (folder / "character.json").write_text(json.dumps(package, indent=2) + "\n")
    return folder
