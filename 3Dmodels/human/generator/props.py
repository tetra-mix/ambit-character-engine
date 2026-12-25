"""Things that a mascot has to do with but does not wear, in the same soft look as what it wears (see wear.py).

Each one is a character of its own without a face, so that an app can put it anywhere, turn it and squash it. It stands
around the middle of its own coordinates, and its front is what the person sees.

    python3 props.py
"""

import json

import numpy as np

import build
import glb
import shape
import wear
from wear import CREAM, GOLD, A, cushion, cut, ellipsoid, join, tube, turned

BLUE, SILVER = "#4b86c9", "#dfe4ec"
LENS = 0.42


def ball():
    """A beach ball seen from its cap. A quarter of a turn looks like none, so an app can let it roll for ever."""
    r, panels, across, down = 0.6, 8, 14, 40
    for k in range(panels):
        u, v = np.meshgrid(np.linspace(0, 1, across + 1), np.linspace(0, np.pi, down + 1), indexing="ij")
        a = (k + u) * 2 * np.pi / panels
        # The seams lie a little deeper.
        away = np.minimum(u, 1 - u) * np.sin(v) * 2 * np.pi / panels
        s = r * (1 - 0.016 * np.exp(-((away / 0.035) ** 2)))
        p = np.stack([s * np.sin(v) * np.cos(a), s * np.sin(v) * np.sin(a), s * np.cos(v)], -1).reshape(-1, 3)
        i = (np.arange(across)[:, None] * (down + 1) + np.arange(down)).ravel()
        f = np.concatenate([np.stack([i, i + 1, i + down + 2], 1), np.stack([i, i + down + 2, i + down + 1], 1)])
        yield "Main" if k % 2 else "Trim", p, f
    for z in (1, -1):
        yield "Cap", *wear.mesh(ellipsoid((0, 0, z * 0.575), (0.15, 0.15, 0.05)), 700)


def slab(width, height, z, thick, soft, corner=5.0):
    return cushion(shape.ellipse(0, 0, width / 2, height / 2, 64, corner), z, thick, soft)


def book():
    """Open, as whoever reads it holds it: the person sees the cover."""
    covers, pages = [], []
    for s in (1, -1):
        half = lambda f, s=s: turned(lambda p: f(p - A(0.37 * s, 0, 0)), 20 * s, (0, 0, 0), axis=1)
        covers.append(half(slab(0.76, 0.96, 0, 0.09, 0.045, 9.0)))
        pages.append(half(lambda p: slab(0.68, 0.96, -0.09, 0.13, 0.03, 9.0)(p - A(0, 0.045, 0))))
    yield "Main", join(0.06, *covers, tube([(0, -0.44, 0.02), (0, 0.44, 0.02)], 0.06))
    yield "Pages", join(0.01, *pages)
    star = cushion(shape.star(0, 0, 0.17, 0.55), 0.055, 0.06, 0.03)
    yield "Trim", turned(lambda p: star(p - A(0.38, 0.02, 0)), 20, (0, 0, 0), axis=1)


def laptop():
    """The person sees the back of the screen."""
    lid = turned(slab(1.42, 0.94, 0, 0.09, 0.045, 7.0), 14, (0, -0.47, 0), axis=0)
    base = lambda p: slab(1.46, 0.9, 0, 0.11, 0.05, 7.0)(np.stack([p[..., 0], p[..., 2] + 0.36, p[..., 1] + 0.5], -1))
    yield "Main", lid
    yield "Base", base
    yield "Trim", turned(cushion(shape.heart(0, 0.0, 0.13), 0.05, 0.05, 0.025), 14, (0, -0.47, 0), axis=0)


def magnifier():
    c = A(-0.12, 0.14, 0)
    circle = [c + A(LENS * np.cos(t), LENS * np.sin(t), 0) for t in np.linspace(0, 2 * np.pi, 41)]
    out = A(np.cos(-np.pi / 4), np.sin(-np.pi / 4), 0)
    yield "Main", tube(circle, 0.062)
    yield "Main", tube([c + out * (LENS + 0.03), c + out * (LENS + 0.18)], 0.045)
    yield "Handle", tube([c + out * (LENS + 0.18), c + out * (LENS + 0.56)], 0.085)
    yield "Lens", cut(0.01, ellipsoid(c, (LENS, LENS, 0.08)), lambda p: np.abs(p[..., 2]) - 0.03)
    yield "Glint", tube([c + A(0.27 * np.cos(t), 0.27 * np.sin(t), 0.07) for t in np.radians([112, 128, 144, 160])], 0.026)


# name -> (title, colors, how much light a color lets in, pieces)
THINGS = {
    "ball": ("ボール", dict(Main="#ef6f5e", Trim=CREAM, Cap=GOLD), {}, ball),
    "book": ("ほん", dict(Main=BLUE, Pages=CREAM, Trim=GOLD), {}, book),
    "laptop": ("パソコン", dict(Main=SILVER, Base="#b9c0cc", Trim="#f08a7a"), {}, laptop),
    "magnifier": ("むしめがね", dict(Main=GOLD, Handle="#a8653f", Lens="#cfeaf6", Glint="#ffffff"), dict(Lens=0.38), magnifier),
}


def make(name):
    title, colors, alpha, pieces = THINGS[name]
    pieces = [p if len(p) == 3 else (p[0], *wear.mesh(p[1], 2600)) for p in pieces()]
    # What lies flat on something, or lets light through, throws no shadow: the large sides have too few corners for one.
    light = {*alpha, "Trim"} if name != "ball" else set()
    dark = iter(build.occlusion([(v, f) for material, v, f in pieces if material not in light]))
    nodes = [dict(name=f"{material}{i}", material=material, position=v, faces=f,
                  **({} if material in light else dict(shade=1 - 0.4 * next(dark)))) for i, (material, v, f) in enumerate(pieces)]
    path = build.ROOT / "props" / name
    path.mkdir(parents=True, exist_ok=True)
    glb.write(path / "model.glb", nodes, colors, alpha)
    # It does not breathe.
    build.write_json(path / "character.json", dict(
        packageVersion=1, kind="character", id=name, name=title, model="./model.glb",
        config=dict(version=3, profile=dict(animationIntensity=0)), license=build.LICENSE))
    print(f"{name:12} {sum(len(n['faces']) for n in nodes):6} triangles {(path / 'model.glb').stat().st_size / 1024:5.0f} KiB")


def main():
    for name in THINGS:
        make(name)
    path = build.ROOT / "catalog.json"
    catalog = json.loads(path.read_text())
    others = [c for c in catalog["characters"] if not c.startswith("props/")]
    catalog["characters"] = [*others, *(f"props/{name}/character.json" for name in THINGS)]
    build.write_json(path, catalog)


if __name__ == "__main__":
    main()
