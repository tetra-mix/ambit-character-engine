import numpy as np, trimesh as tm
from scipy.interpolate import LinearNDInterpolator
from pathlib import Path
from features import shell, head, ear


def part(name, m, color):
    if m.volume < 0:
        m.invert()
    assert m.is_volume, name
    m.vertices /= scale
    m.visual = tm.visual.TextureVisuals(
        material=tm.visual.material.PBRMaterial(
            name=name,
            baseColorFactor=list(bytes.fromhex(color)) + [255],
            metallicFactor=0.0,
            roughnessFactor=0.55 if name == "hair" else 0.76,
        )
    )
    m.vertex_normals
    scene.add_geometry(m, node_name=name, geom_name=name)


def sculpt(name, col, count):
    path = Path(name + ".obj")
    m = tm.load_mesh(path)
    tm.smoothing.filter_taubin(m, iterations=12)
    m = m.simplify_quadric_decimation(face_count=count, aggression=6)
    m = tm.Trimesh(m.vertices, m.faces)
    m.update_faces(m.unique_faces())
    m.fill_holes()
    print(name, m.is_volume, m.euler_number)
    part(name, m, col)


def patch(name, x, y, w, h, offset, thick, col, capsule=False):
    if capsule:
        arc = np.linspace(0, np.pi, 16, endpoint=False)
        u = np.r_[np.cos(arc), -np.ones(10)]
        v = np.r_[
            h - w + w * np.sin(arc), np.linspace(h - w, w - h, 10, endpoint=False)
        ]
        u, v = np.r_[u, -u], np.r_[v, -v]

        def row(t):
            X = x + w * u * np.sin(t)
            Y = y + v * np.sin(t)
            return np.stack([X, Y, front(X, Y) + offset + thick * np.cos(t)], 1)

        mid = front(x, y) + offset
        m = shell(
            np.array([row(t) for t in np.linspace(0, np.pi, 14)[1:-1]]),
            [x, y, mid + thick],
            [x, y, mid - thick],
        )
        part(name, m, col)
        return
    m = tm.creation.icosphere(subdivisions=3)
    a, b, c = m.vertices.T.copy()
    X = x + w * a
    Y = y + h * b
    # Interpolate the actual tessellated cheek surface after decimation.
    Z = front(X, Y) + offset + thick * c
    assert np.isfinite(Z).all()
    m.vertices = np.stack([X, Y, Z], 1)
    part(name, m, col)


scene = tm.Scene()
scale = 160
skin = "ffdecd"
sculpt("hair", "2c2829", 28200)
part("face", head(), skin)
ex, ey, w, h, bx, by, bw, bh = 58.5, -57, 11.9, 30.8, 80, -97, 16.7, 10.3
xyz = scene.geometry["face"].vertices * scale
visible = xyz[xyz[:, 2] > 40]
front = LinearNDInterpolator(visible[:, :2], visible[:, 2])
for s, side in [(-1, "R"), (1, "L")]:
    part("ear." + side, ear(s), skin)
    part("concha." + side, ear(s, True), "ffd8c6")
    patch("eye" + side, s * ex, ey, w, h, 0.05, 1.04, "110f10", True)
    patch("light" + side, s * ex, ey + 17, 6.15, 6.15, 1.25, 0.44, "ffffff")
    patch("blush" + side, s * bx, by, bw, bh, 0.20, 1.12, "f68b89")
print(sum(len(m.faces) for m in scene.geometry.values()))
scene.export("boy/model.glb")
