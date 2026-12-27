# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "trimesh==5.2.6", "pillow==13.0.0"]
# ///
"""How near a model made from photos comes to the real thing:  uv run --quiet tools/measure_objects.py made.glb true.glb [made.glb true.glb ...]

Both stand on the floor, so up is known. The turn, the size and the place are fitted, because a made model has none of its own. Then 20,000 points
on each surface look for the nearest point on the other. Printed for each pair: the mean distance as a share of the object's longest side, the share of
both surfaces that lies within 2% and within 5% of the other (1 is all of it), and width, height and depth beside the true ones. A model without a true one to lay
it on is given as made.glb 15x12.1x5.3 (its real sides in cm, in any order), and only its proportions are compared.

The comparison in the README uses five objects of the Amazon Berkeley Objects set (CC BY 4.0): B07RZTRBVQ, B07B8NBQQP, B07PQS4CXS, B072555T67 and B08C9GWRCX."""
import re
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import trimesh
from scipy.spatial import cKDTree, ConvexHull

N = 20000


def surface(file):
    p, _ = trimesh.sample.sample_surface(trimesh.load(file, force='mesh'), N, seed=0)
    return np.asarray(p)


def turned(p, a):
    c, s = np.cos(a), np.sin(a)
    return p @ np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]).T


def fit(made, true):
    """made, laid on true: 24 turns are tried roughly, the best three finely. Each step pairs nearest points both ways and solves for turn, size and place."""
    rng, tree = np.random.default_rng(0), cKDTree(true)
    made = made - (made.max(0) + made.min(0)) / 2

    def settle(a, s, t, few, steps):
        i, j = rng.choice(N, few, False), rng.choice(N, few, False)
        for _ in range(steps):
            x = s * turned(made[i], a) + t
            p, q = np.vstack([made[i], made[i][cKDTree(x).query(true[j])[1]]]), np.vstack([true[tree.query(x)[1]], true[j]])
            u, v = p - p.mean(0), q - q.mean(0)
            a = np.arctan2((v[:, 0] * u[:, 2] - v[:, 2] * u[:, 0]).sum(), (v[:, 0] * u[:, 0] + v[:, 2] * u[:, 2]).sum())
            s = (v * turned(u, a)).sum() / (u ** 2).sum()
            t = q.mean(0) - s * turned(p.mean(0)[None], a)[0]
        x = s * turned(made, a) + t
        return tree.query(x)[0].mean() + cKDTree(x).query(true)[0].mean(), a, s, t

    size = np.linalg.norm(np.ptp(true, 0)) / np.linalg.norm(np.ptp(made, 0))
    rough = sorted((settle(a, size, (true.max(0) + true.min(0)) / 2, 1500, 25) for a in np.arange(24) * np.pi / 12), key=lambda r: r[0])[:3]
    _, a, s, t = min((settle(*r[1:], 8000, 40) for r in rough), key=lambda r: r[0])
    return s * turned(made, a) + t


def sides(p):
    """Width and depth of the smallest box round it on the floor, and its height."""
    flat = p[:, [0, 2]]
    h = flat[ConvexHull(flat).vertices]
    boxes = []
    for e in np.roll(h, -1, 0) - h:
        u = e / np.linalg.norm(e)
        boxes.append((np.ptp(h @ u), np.ptp(h @ [-u[1], u[0]])))
    return *min(boxes, key=lambda b: b[0] * b[1]), np.ptp(p[:, 1])


def told(made, true):
    p = surface(made)
    if re.fullmatch(r'[\d.]+x[\d.]+x[\d.]+', true):
        a, b = np.sort(sides(p)), np.sort([float(x) for x in true.split('x')])
        a *= np.linalg.norm(b) / np.linalg.norm(a)
        return f"{made}: sides {' x '.join(f'{x:.1f}' for x in a)}, really {' x '.join(f'{x:.1f}' for x in b)} cm"
    q = surface(true)
    long, x = np.ptp(q, 0).max(), fit(p, q)
    there, back = cKDTree(q).query(x)[0] / long, cKDTree(x).query(q)[0] / long
    f = [2 * (there < k).mean() * (back < k).mean() / max((there < k).mean() + (back < k).mean(), 1e-9) for k in (0.02, 0.05)]
    w = lambda p: ' x '.join(f'{100 * v:.0f}' for v in np.ptp(p, 0))
    return f'{made}: {50 * (there.mean() + back.mean()):.2f}% off on average, {f[0]:.2f} within 2%, {f[1]:.2f} within 5%, {w(x)}, really {w(q)} cm'


if __name__ == '__main__':
    with ProcessPoolExecutor(4) as pool:
        print(*pool.map(told, sys.argv[1::2], sys.argv[2::2]), sep='\n')
