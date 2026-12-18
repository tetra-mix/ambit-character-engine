"""Write the two test characters of docs/v0.4/Design.md section 17 into 3Dmodels/test/.

Shapes are laid out in units of the character height and multiplied by UNIT, so the
same accessories can be checked against different proportions and GLB scales.
"""

import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from make_accessories import write  # noqa: E402


def ellipsoid(cx, cy, cz, rx, ry, rz, unit, rings=24, segments=48):
    pos, nrm, idx = [], [], []
    for r in range(rings + 1):
        phi = math.pi * r / rings
        for s in range(segments + 1):
            theta = 2 * math.pi * s / segments
            d = (math.sin(phi) * math.sin(theta), math.cos(phi), math.sin(phi) * math.cos(theta))
            pos.append(((cx + rx * d[0]) * unit, (cy + ry * d[1]) * unit, (cz + rz * d[2]) * unit))
            n = (d[0] / rx, d[1] / ry, d[2] / rz)
            length = math.sqrt(sum(c * c for c in n))
            nrm.append(tuple(c / length for c in n))
    for r in range(rings):
        for s in range(segments):
            a = r * (segments + 1) + s
            b = a + segments + 1
            idx.extend((a, b, a + 1, a + 1, b, b + 1))
    return pos, nrm, idx


CHARACTERS = {
    "round": {
        "unit": 1,
        "body": ((0, 0.25, 0), (0.25, 0.25, 0.22)),
        "head": ((0, 0.69, 0), (0.31, 0.31, 0.3)),
        "eye": (0.16, 0.72, 0.265),
        "color": [0.95, 0.78, 0.55, 1],
        "anchors": {
            "head": (0, 1.0, 0), "face": (0, 0.72, 0.3),
            "ear.left": (0.26, 0.9, 0), "ear.right": (-0.26, 0.9, 0),
        },
        "measurements": {"eyeDistance": 0.32, "headWidth": 0.62, "headDepth": 0.6},
    },
    "wide": {
        "unit": 240,
        "body": ((0, 0.2, 0), (0.3, 0.2, 0.25)),
        "head": ((0, 0.64, 0), (0.49, 0.36, 0.33)),
        "eye": (0.25, 0.68, 0.29),
        "color": [0.62, 0.8, 0.95, 1],
        "anchors": {"head": (0, 1.0, 0), "face": (0, 0.68, 0.33), "neck": (0, 0.36, 0.22)},
        "measurements": {"eyeDistance": 0.5, "headWidth": 0.98, "headDepth": 0.66},
    },
}


def main(out):
    for name, c in CHARACTERS.items():
        unit = c["unit"]
        (bc, br), (hc, hr) = c["body"], c["head"]
        ex, ey, ez = c["eye"]
        folder = os.path.join(out, name)
        os.makedirs(folder, exist_ok=True)
        write(os.path.join(folder, "model.glb"), [
            ("Body", ellipsoid(*bc, *br, unit), "Skin", c["color"], False),
            ("Head", ellipsoid(*hc, *hr, unit), "Skin", c["color"], False),
            ("Eye.L", ellipsoid(ex, ey, ez, 0.035, 0.045, 0.02, unit), "Eye", [0.08, 0.07, 0.06, 1], False),
            ("Eye.R", ellipsoid(-ex, ey, ez, 0.035, 0.045, 0.02, unit), "Eye", [0.08, 0.07, 0.06, 1], False),
        ])
        config = {
            "version": 4,
            "anchors": {k: {"position": [round(v * unit, 6) for v in p]} for k, p in c["anchors"].items()},
            "measurements": c["measurements"],
        }
        manifest = {
            "packageVersion": 1, "kind": "character", "id": f"test-{name}", "name": f"Test {name}",
            "model": "./model.glb", "config": config, "license": "CC0-1.0",
        }
        with open(os.path.join(folder, "character.json"), "w") as f:
            json.dump(manifest, f, indent=2)
            f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1])
