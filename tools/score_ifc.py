# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ifcopenshell==0.9.0.post1", "numpy==2.5.5", "ezdxf==1.4.5", "reportlab==5.1.0", "shapely==2.2.0"]
# ///
"""Scores a reading of a drawing against the digital model the building's own designers made: an answer key that neither we nor an AI wrote.

    uv run --quiet tools/score_ifc.py reading.json building.ifc              # each floor against the storey it fits best
    uv run --quiet tools/score_ifc.py reading.json building.ifc --out where/  # and a picture of each floor: missed in red, not there in blue
    uv run --quiet tools/score_ifc.py building.ifc --key key.json             # only the answers, which can then stand in for the .ifc file above
    uv run --quiet tools/score_ifc.py --check                                # the scorer itself, on the demo clinic: whole, turned and moved, and with parts taken out

Each storey is cut 1.2 m above its floor. What stands in the cut as a wall is a wall, with its thickness; a door or window is where its hole in the wall is.
The two are laid on each other by their walls alone, turned a quarter at a time. Counted as in tools/benchmark.py: a wall within 0.2 m, a door or window within
0.5 m. Glass walls of posts and panes are in the key as glass: finding them is not asked, and what is read there is not held against the reading. The same goes for
pieces of wall shorter than half a metre, such as the box round a column. What the drawing itself does not show, or shows otherwise, counts as a mistake too.
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np

from benchmark import cover, f1, pairs, segments, share_of

CUT, SHORT = 1.2, 0.5


def add(h, p):
    while len(h) > 1 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 0:
        h.pop()
    h.append(p)
    return h


def middle(points):
    """The middle line of a flat set of points and its width, from the smallest box round them that may lie at any angle."""
    p = sorted(set(map(tuple, np.round(points, 4).tolist())))
    low, high = [], []
    for q in p:
        add(low, q)
    for q in reversed(p):
        add(high, q)
    h = np.array(low[:-1] + high[:-1])
    if len(h) < 3:
        return None
    best = None
    for a, b in zip(h, np.roll(h, -1, 0)):
        u = (b - a) / (np.hypot(*(b - a)) or 1)
        n = np.array([-u[1], u[0]])
        s, t = h @ u, h @ n
        if best is None or np.ptp(s) * np.ptp(t) < best[0] - 1e-9:
            best = np.ptp(s) * np.ptp(t), u, n, s, t
    _, u, n, s, t = best
    if np.ptp(t) > np.ptp(s):
        u, n, s, t = n, u, t, s
    m = n * (t.min() + t.max()) / 2
    return (u * s.min() + m).tolist(), (u * s.max() + m).tolist(), float(np.ptp(t))


def storeys(path):
    """{name: {walls: [[a, b, thickness]], glass: [...], door: [[middle, width]], window: [...]}} of every storey, in metres."""
    if Path(path).suffix == '.json':
        return json.loads(Path(path).read_text())['storeys']
    import ifcopenshell
    import ifcopenshell.geom
    import ifcopenshell.util.unit
    f = ifcopenshell.open(str(path))
    k = ifcopenshell.util.unit.calculate_unit_scale(f)
    out = {s.Name: {'z': (s.Elevation or 0) * k, 'walls': [], 'glass': [], 'door': [], 'window': []} for s in f.by_type('IfcBuildingStorey')}
    how = ifcopenshell.geom.settings()
    how.set('use-world-coords', True)
    how.set('disable-opening-subtractions', True)  # a wall goes on over its doors
    kinds = {'IfcWall': 'walls', 'IfcPlate': 'glass', 'IfcMember': 'glass', 'IfcCurtainWall': 'glass', 'IfcDoor': 'door', 'IfcWindow': 'window'}
    it = ifcopenshell.geom.iterator(how, f, 2, include=[e for t in kinds for e in f.by_type(t)])
    tops = sorted(lv['z'] for lv in out.values()) + [math.inf]
    corners = lambda shape: np.array(shape.verts).reshape(-1, 3)
    more = it.initialize()
    while more:
        g = it.get()
        e = f.by_id(g.id)
        kind = next(v for t, v in kinds.items() if e.is_a(t))
        v, tri = corners(g.geometry), np.array(g.geometry.faces).reshape(-1, 3)
        if kind in ('door', 'window'):
            if e.FillsVoids:
                v = corners(ifcopenshell.geom.create_shape(how, e.FillsVoids[0].RelatingOpeningElement).geometry)
            high, line = (v[:, 2].min() + v[:, 2].max()) / 2, middle(v[:, :2])
            for lv in out.values():
                if line and lv['z'] <= high < tops[tops.index(lv['z']) + 1]:
                    lv[kind].append([[(line[0][i] + line[1][i]) / 2 for i in (0, 1)], (e.OverallWidth or 0) * k or math.dist(*line[:2])])
        for lv in [] if kind in ('door', 'window') else out.values():
            z = lv['z'] + CUT
            if not v[:, 2].min() < z < v[:, 2].max():
                continue
            t, cut = v[tri], []
            for a, b in ((0, 1), (1, 2), (2, 0)):
                p, q = t[:, a], t[:, b]
                w = (p[:, 2] - z) * (q[:, 2] - z) < 0
                cut.append(p[w] + (q[w] - p[w]) * ((z - p[w, 2]) / (q[w, 2] - p[w, 2]))[:, None])
            if line := middle(np.vstack(cut)[:, :2]):
                lv[kind].append(line)
        more = it.next()
    return {name: lv for name, lv in out.items() if lv['walls'] and tops[tops.index(lv['z']) + 1] - lv['z'] > 2}  # a mark at the footing is no storey


def shift(key, got, axis, step=0.02):
    """How far to slide `got` along an axis so that its walls across that axis lie on those of `key`, and how much wall then does."""
    def lines(walls):
        return [((a[axis] + b[axis]) / 2, abs(a[1 - axis] - b[1 - axis])) for a, b in walls if abs(a[axis] - b[axis]) < 0.05 * abs(a[1 - axis] - b[1 - axis])]
    K, G = lines(key), lines(got)
    if not K or not G:
        return 0, 0
    lo, hi = min(p for p, _ in K + G), max(p for p, _ in K + G)
    n = int((hi - lo) / step) + 3
    size = 1 << (2 * n).bit_length()
    comb = []
    for v in (K, G):
        h = np.zeros(size)
        for p, L in v:
            h[round((p - lo) / step)] += L
        comb.append(np.fft.rfft(np.convolve(h, [0.5, 1, 1, 0.5], 'same')))
    c = np.fft.irfft(comb[0] * np.conj(comb[1]), size)
    i = int(np.argmax(c))
    return (i if i < size / 2 else i - size) * step, float(c[i])


def laid(key, got):
    """The turn and the slide that put a reading on a storey: a function for a point, and how much wall agrees."""
    best = None
    for turn in range(4):
        c, s = [(1, 0), (0, 1), (-1, 0), (0, -1)][turn]
        r = lambda p, c=c, s=s: (c * p[0] - s * p[1], s * p[0] + c * p[1])
        dx, x = shift(key, [(r(a), r(b)) for a, b in got], 0)
        dy, y = shift(key, [(r(a), r(b)) for a, b in got], 1)
        if best is None or x + y > best[0]:
            best = x + y, (lambda p, r=r, dx=dx, dy=dy: (r(p)[0] + dx, r(p)[1] + dy))
    return best


def score(key, lv):
    """A floor of a reading against a storey: what was right, what was missed and what is not there."""
    walls, small = [w[:2] for w in key['walls'] if math.dist(*w[:2]) >= SHORT], [w[:2] for w in key['walls'] if math.dist(*w[:2]) < SHORT]
    fit, at = laid(walls, segments(lv))
    read = [(at(a), at(b)) for a, b in segments(lv) if math.dist(a, b) >= SHORT]
    hr, nr, lost = cover(walls, read)
    _, _, extra = cover(read, walls + small + [w[:2] for w in key['glass']])
    hg, ng = cover(read, walls + small + [w[:2] for w in key['glass']])[:2]
    out = {'fit': fit, 'walls': f1(hr, nr, hg, ng), 'lost': lost, 'extra': extra, 'lines': (walls, read), 'spots': {}}
    walls_of = segments(lv)
    for kind in ('door', 'window'):
        ops = [o for o in lv.get('openings') or [] if o['kind'] == kind]
        G = []
        for o in ops:
            a, z = walls_of[o['wall']]
            t = (o['at'] + o['width'] / 2) / (math.dist(a, z) or 1)
            G.append(at((a[0] + (z[0] - a[0]) * t, a[1] + (z[1] - a[1]) * t)))
        K = [p for p, _ in key[kind]]
        hits, missed, wrong = pairs(K, G)
        glass = [w[:2] for w in key['glass']]
        wrong = {j for j in wrong if not (glass and cover([(G[j], G[j])], glass)[0])}  # a pane or a door of a glass wall
        n = len(hits) + len(wrong)
        out[kind + 's'] = f1(len(hits), len(K), len(hits), n)
        out['spots'][kind] = {'all': len(K), 'missed': [K[i] for i in missed], 'extra': [G[j] for j in wrong], 'hit': [K[i] for i, _ in hits],
                              'off': [math.dist(K[i], G[j]) * 1000 for i, j in hits], 'wide': [abs(key[kind][i][1] - ops[j]['width']) * 1000 for i, j in hits]}
    return out


def picture(r, to):
    walls, read = r['lines']
    xs, ys = [p[0] for w in walls + read for p in w], [p[1] for w in walls + read for p in w]
    P = lambda p: f'{p[0] - min(xs) + 1:.2f} {max(ys) - p[1] + 1:.2f}'
    line = lambda a, z, c, w: f'<path d="M{P(a)}L{P(z)}" stroke="{c}" stroke-width="{w}"/>'
    dot = lambda p, c, s: '<circle cx="{}" cy="{}" r=".45" stroke="{}" {}/>'.format(*P(p).split(), c, s)
    body = ''.join(line(*w, '#b9bfbc', .16) for w in walls) + ''.join(line(*w, '#c0391b', .3) for w in r['lost']) + ''.join(line(*w, '#2a63ad', .24) for w in r['extra'])
    for kind, v in r['spots'].items():
        dash = 'stroke-dasharray=".3 .2"' if kind == 'window' else ''
        body += ''.join(dot(p, '#b9bfbc', dash) for p in v['hit']) + ''.join(dot(p, '#c0391b', dash) for p in v['missed']) + ''.join(dot(p, '#2a63ad', dash) for p in v['extra'])
    Path(to).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {max(xs) - min(xs) + 2:.1f} {max(ys) - min(ys) + 2:.1f}" fill="none" stroke-width=".12"><rect width="100%" height="100%" fill="#fff"/>{body}</svg>')


def check():
    import copy
    import tempfile
    import to_ifc
    b = json.loads((Path(__file__).resolve().parent.parent / 'public' / 'samples' / 'clinic.json').read_text())
    with tempfile.TemporaryDirectory() as tmp:
        to_ifc.build(b).write(f'{tmp}/clinic.ifc')
        keys = storeys(f'{tmp}/clinic.ifc')
    for lv in b['levels']:
        r = score(keys[lv['name']], lv)
        assert (r['walls'], r['doors'], r['windows']) == (1, 1, 1) and max(d for v in r['spots'].values() for d in v['off'] + v['wide']) < 1, r
    print('ok  the demo clinic against its own .ifc: every wall, door and window right, to the millimetre')
    lv = copy.deepcopy(b['levels'][0])
    away = lambda p: [40 - p[1], p[0] - 7]
    lv['outline'], lv['walls'] = [away(p) for p in lv['outline']], [[away(w[0]), away(w[1]), *w[2:]] for w in lv['walls']]
    gone, wall = lv['openings'].pop(0), max((w for w in lv['walls'] if not any(o['wall'] == lv['walls'].index(w) + len(lv['outline']) for o in lv['openings'])), key=lambda w: math.dist(*w[:2]))
    lv['walls'][lv['walls'].index(wall)][:2] = [[p[0] + 60, p[1]] for p in wall[:2]]  # one wall far from where it belongs
    r = score(keys[b['levels'][0]['name']], lv)
    long = math.dist(*wall[:2])
    assert [len(v['missed']) for v in r['spots'].values()] == [gone['kind'] == 'door', gone['kind'] == 'window'] and not any(v['extra'] for v in r['spots'].values()), r['spots']
    gaps = [math.dist(*w) for w in cover([((0, 0), (10, 0))], [((1, 0), (4, 0)), ((6, 0), (9, 0))])[2]]
    assert len(gaps) == 3 and all(abs(a - b) < 0.21 for a, b in zip(gaps, (0.8, 1.6, 0.8))), gaps  # three gaps, not one of ten metres
    for part in ('lost', 'extra'):
        assert abs(sum(math.dist(*w) for w in r[part]) - long) < 0.8, (part, r[part], long)
    print(f"ok  turned a quarter and moved, one {gone['kind']} taken out and one wall of {long:.1f} m put elsewhere: exactly those are missed, and that wall is not there")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('reading', type=Path, nargs='?')
    ap.add_argument('ifc', type=Path, nargs='?')
    ap.add_argument('--out', type=Path)
    ap.add_argument('--key', type=Path)
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    if a.check:
        return check()
    if a.key and a.reading:
        mm = lambda v: [mm(q) for q in v] if isinstance(v, (list, tuple)) else round(v, 3)
        rows = [f'"{name}": ' + '{' + ', '.join(f'"{k}": {json.dumps(mm(v) if k != "z" else round(v, 3))}' for k, v in lv.items()) + '}' for name, lv in storeys(a.reading).items()]
        a.key.write_text('{"from": ' + json.dumps(a.reading.name) + ', "storeys": {\n' + ',\n'.join(rows) + '\n}}\n')
        return
    if not a.ifc:
        ap.error('a reading and an .ifc file are needed')
    keys = storeys(a.ifc)
    print('| Floor read | Storey | Walls | Doors | Windows | Wall missed | Wall not there | Doors and windows missed | Not there | Off by, half and 95% |\n|---|---|---|---|---|---|---|---|---|---|')
    for lv in json.loads(a.reading.read_text())['levels']:
        rows = {name: score(k, lv) for name, k in keys.items()}
        name = max(rows, key=lambda n: rows[n]['walls'] + rows[n]['doors'])
        r = rows[name]
        long = lambda v: sum(math.dist(*w) for w in v)
        near = [d for v in r['spots'].values() for d in v['off']]
        print(f"| {lv['name']} | {name} | {r['walls']:.2f} | {r['doors']:.2f} | {r['windows']:.2f} | {long(r['lost']):.0f} of {long(r['lines'][0]):.0f} m | {long(r['extra']):.0f} m | "
              + ' | '.join(' and '.join(f"{len(v[k])}{' of ' + str(v['all']) if k == 'missed' else ''}" for v in r['spots'].values()) for k in ('missed', 'extra')) + f' | {share_of(near, 0.5)}, {share_of(near, 0.95)} mm |')
        if a.out:
            a.out.mkdir(parents=True, exist_ok=True)
            picture(r, a.out / f"{lv['name'].replace('/', '-')}.svg")


if __name__ == '__main__':
    main()
