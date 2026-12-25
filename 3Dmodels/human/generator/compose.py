"""Join the base and chosen parts into one ordinary character package (Config v4).

An engine without part support can load the result, and the previews use it.
"""

import json
import math
import struct
from pathlib import Path

import glb

ROOT = Path(__file__).resolve().parents[2]


def read(path):
    data = path.read_bytes()
    size = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20 : 20 + size]), data[28 + size :]


def compose(folder, look, turn=0.0, wear=None, pose=None):
    """look: parts {slot: id}, morphs {name: weight}, materials {name: "#rrggbb"}.

    pose: weights of expressions of the family, {"Smile": 1}, drawn as part of the shape.
    wear: the id of an accessory in 3Dmodels/accessories. Hair hides what `under` says.
    """
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    doc = dict(asset=dict(version="2.0"), scene=0, nodes=[], meshes=[], materials=[], accessors=[], bufferViews=[])
    blob, expressions, index = b"", {}, {}
    sources, hide = [ROOT / "human" / "model.glb"], set()
    accessory = json.loads((ROOT / "accessories" / wear / "accessory.json").read_text()) if wear else {}
    covers = accessory.get("covers", ["scalp"] if wear == "hat" else [])
    if wear:
        (folder / wear).mkdir(exist_ok=True)
        (folder / wear / "model.glb").write_bytes((ROOT / "accessories" / wear / "model.glb").read_bytes())
        # Engines without parts do not know `covers`.
        (folder / wear / "accessory.json").write_text(json.dumps({k: v for k, v in accessory.items() if k != "covers"}))
    for part in look.get("parts", {}).values():
        if part:
            sources.append(ROOT / "parts" / part / "model.glb")
            manifest = json.loads((ROOT / "parts" / part / "part.json").read_text())
            for key, bindings in manifest.get("expressions", {}).items():
                if key.startswith(("blink", "brow")):  # Config v4 has no names of its own
                    expressions.setdefault(key, []).extend(bindings)
            for place in covers:
                hide.update(manifest.get("under", {}).get(place, {}).get("hide", []))
    morphs = {**look.get("morphs", {}), **(pose or {})}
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
    # Measurements are shares of the model height, and hair makes the joined model taller.
    config = json.loads((ROOT / "human" / "character.json").read_text())["config"]
    boxes = [doc["accessors"][m["primitives"][0]["attributes"]["POSITION"]] for m in doc["meshes"]]
    height = max(b["max"][1] for b in boxes) - min(b["min"][1] for b in boxes)
    base = [b for n, b in zip(doc["nodes"], boxes) if n["name"] in ("Head", "Ear.L", "Ear.R")]
    ratio = float((max(b["max"][1] for b in base) - min(b["min"][1] for b in base)) / height)
    config["measurements"] = {k: v * ratio for k, v in config["measurements"].items()}
    for anchor in config["anchors"].values():
        anchor["node"] = "Root"
    config.pop("overrideBlink")
    config.update(version=4, expressions=expressions)
    package = dict(packageVersion=1, kind="character", id=folder.name, model="./model.glb", license="CC0-1.0",
                   config=config)
    (folder / "character.json").write_text(json.dumps(package, indent=2) + "\n")
    return folder
