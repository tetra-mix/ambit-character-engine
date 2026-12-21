"""Cubic lofts sampled around a closed cross-section. Coordinates in sculpture units."""

import numpy as np
import trimesh as tm
from scipy.interpolate import BSpline


def shell(rows, a, b):
    m, n, _ = rows.shape
    k = np.arange((m - 1) * n).reshape(-1, n)
    l = np.roll(k, -1, axis=1)
    ring = np.arange(n)
    end = np.roll(ring, -1)
    f = np.vstack(
        [
            np.c_[k.ravel(), l.ravel(), (k + n).ravel()],
            np.c_[l.ravel(), (l + n).ravel(), (k + n).ravel()],
            np.c_[end, ring, np.full(n, m * n)],
            np.c_[ring + (m - 1) * n, end + (m - 1) * n, np.full(n, m * n + 1)],
        ]
    )
    g = tm.Trimesh(np.vstack([rows.reshape(-1, 3), a, b]), f, process=False)
    if g.volume < 0:
        g.invert()
    return g


def loft(rows, n):
    controls = np.array(rows)
    k = len(rows) - 3
    knots = np.r_[np.zeros(3), np.arange(k + 1), np.full(3, k)]
    curve = BSpline(knots, controls, 3)
    return shell(curve(np.linspace(0, k, n + 1)[1:-1]), rows[0][0], rows[-1][0])


def head():
    # Horizontal cross-sections: height, half-width, rear depth, face depth.
    # The centre shifts forward progressively toward the chin.
    controls = [
        [-156, 0, 46, 46],
        [-156, 38, 4, 86],
        [-149, 76, -38, 120],
        [-129, 116, -72, 144],
        [-102, 134, -89, 154],
        [-78, 139, -99, 156],
        [-45, 138, -108, 155],
        [-12, 137, -111, 152],
        [34, 132, -109, 141],
        [85, 100, -83, 106],
        [111, 58, -32, 74],
        [116, 0, 20, 20],
    ]
    a = np.arange(96) * 2 * np.pi / 96
    rows = []
    for y, r, rear, front in controls:
        x = r * np.sin(a)
        z = (rear + front) / 2 + (front - rear) / 2 * np.cos(a) * (
            1 + 0.18 * np.sin(a) ** 2
        )
        rows.append(np.stack([x, np.full_like(x, y), z], 1))
    m = loft(rows, 48)
    x, y, z = m.vertices.T
    m.vertices[:, 2] += (
        2.0 * np.exp(-((x / 25) ** 2 + ((y + 81) / 17) ** 2)) * np.clip(z / 120, 0, 1)
    )
    return m


def ear(side, bowl=False):
    # The pink centre follows a shallow hollow inside the raised rim.
    def place(u, v, d):
        return np.stack(
            [side * (136 + 0.80 * u + 0.60 * d), -73 + v, 41 - 0.60 * u + 0.80 * d], 1
        )

    if bowl:
        profile = [
            (0, 11),
            (0.17, 11),
            (0.42, 12),
            (0.54, 13.5),
            (0.56, 12),
            (0.50, 7),
            (0.2, 6),
            (0, 6),
        ]
        count = 32
        rings = 10
    else:
        profile = [
            (0, 10),
            (0.3, 10.6),
            (0.5, 12),
            (0.65, 15),
            (0.85, 15.2),
            (0.99, 9),
            (1.025, 0),
            (0.94, -9),
            (0.63, -16),
            (0.28, -19),
            (0, -19),
        ]
        count = 40
        rings = 20
    a = np.arange(count) * 2 * np.pi / count
    rows = []
    for r, d in profile:
        v = 24.6 * r * np.sin(a)
        u = 21.8 * r * np.cos(a) * (1 + 0.004 * v) + 0.09 * v
        if bowl:
            u += 0.6 + 7.0 * r * np.exp(-(((v + 4) / 5.6) ** 2)) * (1 - np.cos(a)) * 0.5
        rows.append(place(u, v, np.full_like(u, d)))
    return loft(rows, rings)
