"""Generate the chat's round frames and padded headphones in Ambit accessory units."""
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "runtime/tools"))
from make_accessories import cylinder, torus, write

OUTPUT = Path(__file__).resolve().parents[1] / "public/wear"
DARK = [0.04, 0.04, 0.05, 1]


def cushion(cx, rx, ry, rz):
    """A rounded ear cup with a flatter side facing the ear."""
    points, normals, indices = [], [], []
    rings, segments = 32, 40
    for i in range(rings + 1):
        u = math.pi * i / rings
        for j in range(segments):
            v = 2 * math.pi * j / segments
            axis = math.cos(u)
            radius = math.sin(u)
            # Superellipse in the depth/radius plane, revolved around x.
            x = math.copysign(abs(axis) ** 0.7, axis)
            r = radius ** 0.7
            y, z = r * math.cos(v), r * math.sin(v)
            points.append((cx + rx * x, -325 + ry * y, rz * z))
            radial = radius ** 1.3
            normal = (
                math.copysign(abs(axis) ** 1.3, axis) / rx,
                radial * math.cos(v) / ry,
                radial * math.sin(v) / rz,
            )
            length = math.hypot(*normal)
            normals.append(tuple(n / length for n in normal))
            if i < rings:
                a = i * segments + j
                b = i * segments + (j + 1) % segments
                if i:
                    indices.extend((a, a + segments, b))
                if i + 1 < rings:
                    indices.extend((b, a + segments, b + segments))
    return points, normals, indices


def main():
    OUTPUT.mkdir(exist_ok=True)
    glasses = [
        ("Bridge", torus(0, -64, 0, 108, 12, 1.68, math.pi / 2 - 0.84), "Frame", DARK, False),
    ]
    phones = [
        ("Band", torus(0, -300, 0, 555, 31, math.pi), "Band", DARK, False),
    ]
    for side, sign in (("L", 1), ("R", -1)):
        glasses.extend([
            ("Rim." + side, torus(171 * sign, 0, 0, 110, 14), "Frame", DARK, False),
            ("Lens." + side, cylinder(171 * sign, 0, -4, 102, 4, axis="z"),
             "Lens", [0.55, 0.75, 0.95, 0.35], True),
        ])
        phones.extend([
            ("Pad." + side, cushion(513 * sign, 64, 146, 155), "Band", DARK, False),
            ("Cup." + side, cushion(587 * sign, 76, 139, 145), "Cup", DARK, False),
        ])
    write(OUTPUT / "round.glb", glasses)
    write(OUTPUT / "phones.glb", phones)


if __name__ == "__main__":
    main()
