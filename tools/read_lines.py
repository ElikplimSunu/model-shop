"""One floor of a building from a CAD PDF's own lines, with no AI model: for tools/read_drawing.py.

Walls are pairs of parallel lines (pdf_walls.py). A door is a quarter circle, its swing, whose centre is the hinge.
The outline is the outside of all the walls once their gaps are closed. A window is a stretch of outside wall with
glass drawn along it and no hatching. Frame as the reader's: metres, x = (px - X0) / ppm, y = (Y0 - top) / ppm.

    uv run --quiet tools/test_drawings.py      # checked on the demo clinic, whose exact numbers are known
"""
import math

import numpy as np
from shapely import unary_union
from shapely.geometry import LineString, Point, Polygon

import pdf_walls
from pdf_walls import seg_dist

CLOSE = 0.5  # gaps in the wall bodies up to twice this are closed to find the outline
GAP = 0.6, 1.9  # how wide a door is that shows only as a gap in its wall
EPS = 1e-4  # what lands on a line between two steps counts as past it, on every computer
OPEN = 4.0  # the widest window or door that joins two pieces of one wall
REACH = 1.5  # an outline further than this from the outermost grid lines is doubtful
LONG = 2.0  # an inside wall this long may end in the open; a shorter one must meet something at both ends


def swings(page, box, X0, Y0, ppm):
    """[(hinge, end, end, radius)] for every quarter circle of a door's size: curves, or a fine chain of short lines."""
    M = lambda p: ((p[0] - X0) / ppm, (Y0 - p[1]) / ppm)
    out = []
    for o in page.crop(box).objects.get('curve', []):
        path, runs, run, cur = o.get('path') or [], [], [], None
        for op in path:
            if op[0] == 'c':
                p = (cur, *op[1:4])
                run = run or [cur]
                run += [tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d for a, b, c, d in zip(*p)) for t in (.25, .5, .75, 1)]
                cur = p[3]
            else:
                runs.append(run); run = []
                if op[0] in 'ml':
                    cur = op[1]
        runs.append(run)
        if len(path) >= 6 and all(op[0] in 'ml' for op in path):
            runs.append([op[1] for op in path])
        for r in runs:
            if len(r) < 5:
                continue
            P = np.array([M(p) for p in r])
            fit = np.linalg.lstsq(np.c_[2 * P, np.ones(len(P))], (P ** 2).sum(1), rcond=None)[0]  # the circle through them
            C, rad = fit[:2], math.sqrt(max(0, fit[2] + fit[:2] @ fit[:2]))
            if not 0.5 <= rad <= 1.4 or np.abs(np.hypot(*(P - C).T) - rad).max() > 0.03 * rad:
                continue
            a = np.unwrap(np.arctan2(P[:, 1] - C[1], P[:, 0] - C[0]))
            if 60 <= abs(math.degrees(a[-1] - a[0])) <= 110:
                out.append((tuple(map(float, C)), tuple(map(float, P[0])), tuple(map(float, P[-1])), rad))
    return out


def is_leaf(a, b, sw):
    """Is the line from a to b an open door's leaf: from a hinge to one end of its swing?"""
    return any(min(math.dist(a, C) + math.dist(b, e), math.dist(b, C) + math.dist(a, e)) < 0.3 * r for C, e1, e2, r in sw for e in (e1, e2))


def in_line(p, w):
    """How far p is off the line of wall w, when it is on the wall or no more than a door's half width past its end."""
    L = math.dist(w[0], w[1])
    u = ((w[1][0] - w[0][0]) / L, (w[1][1] - w[0][1]) / L)
    s = (p[0] - w[0][0]) * u[0] + (p[1] - w[0][1]) * u[1]
    return abs((p[1] - w[0][1]) * u[0] - (p[0] - w[0][0]) * u[1]) if -0.9 <= s <= L + 0.9 else math.inf


def turn(a, b, c, d):
    """Sine of the angle between two lines: 0 when they run the same way."""
    return abs(math.sin(math.atan2(b[1] - a[1], b[0] - a[0]) - math.atan2(d[1] - c[1], d[0] - c[0])))


def find_doors(sw, walls, segs):
    """[(jamb, jamb, tip, double)]: each swing shut against the wall it stands in; two swings that meet are one double door.
    A single door's first jamb is its hinge; the tip is where an open leaf ends. And the hinges of the swings that stand in no wall."""
    doors, used, lost = [], set(), []
    for i, (C, e1, e2, r) in enumerate(sw):
        for j in range(i + 1, len(sw)):
            D, f1, f2, q = sw[j]
            meet = min((e1, e2), key=lambda e: min(math.dist(e, f1), math.dist(e, f2)))
            if abs(math.dist(C, D) - r - q) < 0.15 and min(math.dist(meet, f1), math.dist(meet, f2)) < 0.15:
                doors.append((C, D, e2 if meet == e1 else e1, True)); used |= {i, j}
    for i, (C, e1, e2, r) in enumerate(sw):
        if i in used:
            continue
        best = None
        for shut, tip in ((e1, e2), (e2, e1)):  # the leaf is drawn open; the other end of the swing is where it shuts
            mid = ((C[0] + shut[0]) / 2, (C[1] + shut[1]) / 2)
            leaf = any(is_leaf(a, b, [(C, tip, tip, r)]) for a, b, *_ in segs)
            for w in walls:
                off = in_line(mid, w)
                if off <= 0.35 and turn(C, shut, w[0], w[1]) < 0.17 and (best is None or (not leaf, off) < best[0]):
                    best = ((not leaf, off), shut, tip)
        if best:
            doors.append((C, best[1], best[2], False))
        else:
            lost.append(C)
    return doors, lost


def hang(openings, lines, doors):
    """Write on each door how it opens, from the swing that stands in it: single or double, the jamb it hangs on and the side
    of its wall it opens to, seen along the wall from its start. A door with no swing drawn keeps none of these: not known."""
    for o in openings:
        if o['kind'] != 'door':
            continue
        a, b = lines[o['wall']][:2]
        L = math.dist(a, b)
        u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
        along = lambda p: (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]
        left = lambda p: (p[1] - a[1]) * u[0] - (p[0] - a[0]) * u[1]
        at = o['at'] + o['width'] / 2
        fits = [(abs((along(h) + along(j)) / 2 - at), h, j, tip, double) for h, j, tip, double in doors
                if turn(h, j, a, b) < 0.17 and max(abs(left(h)), abs(left(j))) < 0.6 and abs((along(h) + along(j)) / 2 - at) < 0.3 * o['width'] + 0.1]
        if fits:
            _, h, j, tip, double = min(fits)
            o.update(door='double' if double else 'single', opens='left' if left(tip) > left(h) else 'right')
            if not double:
                o['hinge'] = 'start' if along(h) < along(j) else 'end'


def seen_from(a, b, segs, t):
    """What is drawn in and along a wall from a to b: where each line across it stands, where its faces run, and what runs between them."""
    L = math.dist(a, b)
    u, n = ((b[0] - a[0]) / L, (b[1] - a[1]) / L), (-(b[1] - a[1]) / L, (b[0] - a[0]) / L)
    jambs, faces, between = [], [], []
    for p, q, *_ in segs:
        (s0, d0), (s1, d1) = (((v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1], (v[0] - a[0]) * n[0] + (v[1] - a[1]) * n[1]) for v in (p, q))
        if max(abs(d0), abs(d1)) > t / 2 + 0.04 or max(s0, s1) < -0.1 or min(s0, s1) > L + 0.1:
            continue
        if abs(s1 - s0) < 0.02 and abs(d1 - d0) >= 0.8 * t:
            jambs.append((s0 + s1) / 2)
        elif abs(d1 - d0) < 0.02 * abs(s1 - s0):
            (faces if min(abs(d0), abs(d1)) > t / 2 - 0.04 else between).append((min(s0, s1), max(s0, s1)))
    return jambs, faces, between


def gaps(a, b, t, segs):
    """[(from, to)] along a wall where it is cut clean through, closed off at both ends, with nothing drawn in the cut: a door whose swing is not drawn."""
    jambs, faces, between = seen_from(a, b, segs, t)
    jambs = sorted(jambs)
    free = lambda s0, s1: all(min(s1, hi) - max(s0, lo) < 0.05 for lo, hi in faces + between)
    out = []
    for i, s0 in enumerate(jambs):
        s1 = next((s for s in jambs[i + 1:] if s - s0 > 0.1), None)
        if s1 and GAP[0] <= s1 - s0 <= GAP[1] and free(s0, s1) and any(abs(hi - s0) < 0.1 for _, hi in faces) and any(abs(lo - s1) < 0.1 for lo, _ in faces):
            out.append((s0, s1))
    return out


def bridges(walls, doors, segs):
    """The stretches between two pieces of one wall where a window's line or a door is drawn: [(a, b, thickness, the two pieces, is it a door)]."""
    out = []
    for i, v in enumerate(walls):
        L = math.dist(v[0], v[1])
        u = ((v[1][0] - v[0][0]) / L, (v[1][1] - v[0][1]) / L)
        along = lambda p: (p[0] - v[0][0]) * u[0] + (p[1] - v[0][1]) * u[1]
        off = lambda p: abs((p[1] - v[0][1]) * u[0] - (p[0] - v[0][0]) * u[1])
        ahead = [(min(along(w[0]), along(w[1])), j) for j, w in enumerate(walls) if j != i and turn(*v[:2], *w[:2]) < 0.03 and max(off(w[0]), off(w[1])) < 0.08]
        ahead = [(s, j) for s, j in ahead if 0 < s - L <= OPEN]
        if not ahead:
            continue
        s, j = min(ahead)
        w = walls[j]
        gap, t = s - L, max(v[2], w[2])
        shut = any(off(d[0]) < 0.35 and off(d[1]) < 0.35 and min(map(along, d[:2])) > L - 0.3 and max(map(along, d[:2])) < s + 0.3 and math.dist(*d[:2]) > 0.5 * gap for d in doors)
        drawn = sum(max(0, min(max(along(p), along(q)), s) - max(min(along(p), along(q)), L)) >= 0.8 * gap for p, q, *_ in segs if max(off(p), off(q)) <= t / 2 + 0.03)
        at0 = lambda x: (v[0][0] + u[0] * x, v[0][1] + u[1] * x)
        cut = GAP[0] <= gap <= GAP[1] and any(abs(s0 - 0.5) < 0.1 and abs(s1 - 0.5 - gap) < 0.1 for s0, s1 in gaps(at0(L - 0.5), at0(s + 0.5), t, segs))
        if shut or drawn or cut:
            at = lambda x: (v[0][0] + u[0] * x, v[0][1] + u[1] * x)
            out.append((at(L), at(s), t, i, j, shut or cut))
    return out


def carried(walls, doors, segs):
    """A wall with a wide door in it is drawn as two: here they are one again, since a door needs a wall to stand in."""
    walls = list(walls)
    while join := next((b for b in bridges(walls, doors, segs) if b[5] and abs(walls[b[3]][2] - walls[b[4]][2]) < 0.05), None):
        v, w = walls[join[3]], walls[join[4]]
        ends = max(((p, q) for p in v[:2] for q in w[:2]), key=lambda e: math.dist(*e))
        walls = [x for k, x in enumerate(walls) if k not in join[3:5]] + [[list(ends[0]), list(ends[1]), max(v[2], w[2])]]
    return walls


def find_outline(walls, close=CLOSE):
    """The outside faces of the building, as a polygon with square-ish corners, or None."""
    def solid(a, b, t):  # a wall is drawn up to the inner face of the one it meets: running on by its thickness fills the corner
        e = t / math.dist(a, b)
        return LineString([(a[0] - (b[0] - a[0]) * e, a[1] - (b[1] - a[1]) * e), (b[0] + (b[0] - a[0]) * e, b[1] + (b[1] - a[1]) * e)]).buffer(t / 2, cap_style='flat')
    body = unary_union([solid(*w) for w in walls if math.dist(w[0], w[1]) > 0.01])
    biggest = lambda g: max(getattr(g, 'geoms', [g]), key=lambda p: Polygon(p.exterior).area)
    if body.is_empty:
        return None
    ring = Polygon(biggest(body.buffer(close, join_style='mitre').buffer(-close, join_style='mitre')).exterior)
    ring = ring.buffer(-1.2, join_style='mitre').buffer(1.2, join_style='mitre')  # drops walls that run on outside: ramps, stairs
    return None if ring.is_empty else biggest(ring).simplify(0.1)


def once(walls):
    """One wall per place: its core and its finishes are pairs of lines too, so of those side by side keep the longest."""
    keep = []
    for w in sorted(walls, key=lambda w: (-round(math.dist(w[0], w[1]), 1), -w[2])):
        if not any(turn(*w[:2], *v[:2]) < 0.05 and max(seg_dist(e, *v[:2]) for e in w[:2]) < (v[2] + w[2]) / 2 for v in keep):
            keep.append(w)
    return keep


def connected(walls, fixed, doors):
    """Leave out walls that hang free (furniture edges): each end must meet a wall across it, the outside, or a door."""
    while True:
        keep = []
        for w in walls:
            met = sum(any(v is not w and seg_dist(e, v[0], v[1]) <= (v[2] + w[2]) / 2 + 0.12 and turn(*w[:2], *v[:2]) > 0.5 for v in walls + fixed)
                      or any(math.dist(e, p) < 0.3 for d in doors for p in d[:2]) for e in w[:2])
            if met == 2 or (met == 1 and math.dist(w[0], w[1]) >= LONG):
                keep.append(w)
        if len(keep) == len(walls):
            return keep
        walls = keep


def filled(w, segs):
    """How many strokes a metre lie inside the wall's body: its hatching. A desk or a stair drawn as two lines has none."""
    a, b, t = w[:3]
    L = math.dist(a, b)
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
    mid = [((p[0] + q[0]) / 2 - a[0], (p[1] + q[1]) / 2 - a[1]) for p, q, *_ in segs]
    return sum(abs(y * u[0] - x * u[1]) < t / 2 - 0.01 and 0 < x * u[0] + y * u[1] < L for x, y in mid) / L


def proven(walls, sides, doors, segs):
    """[(sure, left out)]: is there more to each inside wall than two parallel lines? Where the drawing hatches its walls, a wall is
    hatched and meets another, or has a door in it; two bare lines there are more often a desk or a stair, and are left out.
    Sure means closely hatched, or with a door. Where walls are not hatched, sure means it meets another at both ends or has a door.
    On 12 hand-checked office floors (Dec 2026) 101 of 107 sure walls were right, 69 of 136 in doubt, and 35 of 199 left out."""
    fill = [filled(w, segs) for w in walls]
    length = [math.dist(*w[:2]) for w in walls]
    hatches = sum(l for l, h in zip(length, fill) if h >= 1) > 0.25 * sum(length)  # desks can outnumber the walls
    out = []
    for w, h in zip(walls, fill):
        met = sum(any(v is not w and seg_dist(e, *v[:2]) < 0.25 and turn(*w[:2], *v[:2]) > 0.5 for v in walls + sides) for e in w[:2])
        door = any(max(seg_dist(p, *w[:2]) for p in d[:2]) < w[2] / 2 + 0.15 and turn(*d[:2], *w[:2]) < 0.17 for d in doors)
        stays = door or not hatches or (h >= 0.5 and met >= 1)
        out.append((door or (h >= 4 if hatches else met == 2), not stays))
    return out


def glazing(a, b, t, segs, step=0.05):
    """[(from, to)] along the outside wall a-b where glass is drawn: a line inside the wall's thickness, no hatching."""
    L = math.dist(a, b)
    u, n = ((b[0] - a[0]) / L, (b[1] - a[1]) / L), (-(b[1] - a[1]) / L, (b[0] - a[0]) / L)
    N = int(L / step)
    glass, hatch, jambs = np.zeros(N, bool), np.zeros(N, bool), []
    for p, q, *_ in segs:
        (s0, d0), (s1, d1) = (((v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1], (v[0] - a[0]) * n[0] + (v[1] - a[1]) * n[1]) for v in (p, q))
        if min(s0, s1) < -0.5 or max(s0, s1) > L + 0.5 or min(abs(d0), abs(d1)) > t / 2 + 0.03:
            continue  # off this wall, or running on past its end as a grid line does
        lo, hi = max(0, int(min(s0, s1) / step + EPS)), max(0, int(max(s0, s1) / step + EPS) + 1)  # a line that ends before the wall starts covers none of it
        if abs(d1 - d0) < 0.02 * abs(s1 - s0):  # along the wall
            if max(abs(d0), abs(d1)) < t / 2 - 0.03 and abs(s1 - s0) >= 0.3:
                glass[lo:hi] = True
        elif abs(s1 - s0) < 0.02:  # straight across it
            if abs(d1 - d0) >= 0.6 * t:
                jambs.append((s0 + s1) / 2)
        elif max(abs(d0), abs(d1)) <= t / 2 + 0.05:
            hatch[lo:hi] = True
    out, i, open_ = [], 0, glass & ~hatch
    cuts = {int(j / step + EPS) for j in jambs}
    while i < N:
        if not open_[i]:
            i += 1; continue
        j = i + 1
        while j < N and open_[j] and not (j in cuts and j - i > 3):
            j += 1
        if (j - i) * step >= 0.4:
            out.append((i * step, j * step))
        i = j
    snap = lambda s: min(jambs, key=lambda j: abs(j - s), default=s)
    return [tuple(snap(s) if abs(snap(s) - s) < 0.12 else s for s in w) for w in out]


SAME = 0.006  # two walls whose thickness differs by no more than this are one wall type: a line on paper is no surer


def wall_types(levels, thick):
    """Give the walls of a building the few thicknesses it was drawn with: 119, 120 and 122 mm become one type, by the most length.
    Changes the levels in place, `maybe` walls too, and returns the building's own thickness as its type."""
    length = {}
    for lv in levels:
        o = lv['outline']
        for a, b, t in [(o[i], o[(i + 1) % len(o)], (lv.get('sides') or {i: thick})[i]) for i in range(len(o))] + [(w[0], w[1], w[2] if len(w) > 2 else thick) for w in lv['walls']]:
            length[round(t, 3)] = length.get(round(t, 3), 0) + math.dist(a, b)
    left, kind = dict(length), {}
    while left:
        near = lambda t: [k for k in left if abs(k - t) <= SAME + EPS]
        best = max(sorted(left), key=lambda t: (sum(left[k] for k in near(t)), left[t]))  # the thickness with the most wall round it
        group, top = near(best), max(left[k] for k in near(best))
        # the one most walls have; when no one stands out, as in a drawing with rough lines, the middle, to 5 mm
        own = next(k for k in group if left[k] == top)
        if top < 0.5 * sum(left[k] for k in group):
            own = round(round(sum(k * left[k] for k in group) / sum(left[k] for k in group) / 0.005) * 0.005, 3)
        for k in group:
            kind[k] = own
            del left[k]
    snap = lambda t: kind.get(round(t, 3)) or min(set(kind.values()), key=lambda k: abs(k - t))
    for lv in levels:
        lv['walls'] = [[*w[:2], snap(w[2]), *w[3:]] if len(w) > 2 else w for w in lv['walls']]
        if lv.get('sides'):
            lv['sides'] = [snap(t) for t in lv['sides']]
            if all(t == snap(thick) for t in lv['sides']):
                del lv['sides']
    return snap(thick)


def uneven(outline, bands, t):
    """The outline and each side's own thickness, when some outside wall is thicker or thinner than the rest: the outside faces stay, the middles move."""
    n, sides = len(outline), []
    for i in range(n):
        e = (outline[i], outline[(i + 1) % n])
        L = math.dist(*e)
        u = ((e[1][0] - e[0][0]) / L, (e[1][1] - e[0][1]) / L)
        s = lambda p: (p[0] - e[0][0]) * u[0] + (p[1] - e[0][1]) * u[1]
        on = [(w[2], LineString([(s(w[0]), 0), (s(w[1]), 0)])) for w in bands if turn(*w[:2], *e) < 0.05 and max(seg_dist(w[0], *e), seg_dist(w[1], *e)) <= abs(w[2] - t) / 2 + 0.05]
        # how much of the side each thickness runs along; two thin bands side by side are the halves of a window, not a thin wall
        runs = {k: unary_union([l for v, l in on if abs(v - k) <= SAME]).length for k, _ in on}
        own = max(sorted(runs), key=runs.get, default=t)
        other = unary_union([l for v, l in on if abs(v - own) > SAME]).length if runs else 0
        sides.append(own if abs(own - t) > SAME and runs[own] >= 0.4 * L and other < 0.15 * L else t)
    if all(s == t for s in sides):
        return outline, None
    lines = []  # each side's line, moved in or out so that its outside face stays where it was drawn
    for i in range(n):
        a, b = outline[i], outline[(i + 1) % n]
        L = math.dist(a, b)
        u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
        out = Polygon(outline).exterior.is_ccw and 1 or -1
        d = (t - sides[i]) / 2 * out  # to the right of a side that runs anticlockwise is outside
        lines.append(((a[0] + u[1] * d, a[1] - u[0] * d), u))
    moved = []
    for i in range(n):
        (p, u), (q, v) = lines[i - 1], lines[i]
        cross = u[0] * v[1] - u[1] * v[0]
        if abs(cross) < 0.05:
            return outline, None  # two sides in one line with different thickness: a step this does not draw
        s = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / cross
        moved.append([round(p[0] + u[0] * s, 3), round(p[1] + u[1] * s, 3)])
    return moved, [round(s, 3) for s in sides]


def colour(c):
    """A stroke's colour to two decimals, or None."""
    return tuple(round(float(v), 2) for v in (c if isinstance(c, (tuple, list)) else (c,))) if c is not None and not isinstance(c, str) else None


def in_colour(page, box, X0, Y0, ppm, sw, dark):
    """For a plan printed in the colours of its layers: the lines of the colour that its walls are drawn in, and the pairs they make, or None when
    the dark lines carry the walls. That colour is told by how many metres of its pairs are of one thickness, and by the door swings that stand in them."""
    def weigh(pairs, segs):
        body = [w for w in pairs if 0.08 <= w[2] and math.dist(w[0], w[1]) < 30]  # not the frame of the sheet
        long = {}
        for w in body:
            for k in {round(w[2] / 0.02), round(w[2] / 0.02 + 0.5)}:
                long[k] = long.get(k, 0) + math.dist(w[0], w[1])
        doors = find_doors(sw, body, segs)[0] if body else []
        hung = sum(not d[3] for d in doors)  # a double door is told by its two swings, whatever wall it stands in
        return hung, (1 + hung) * sum(sorted(long.values())[-2:])
    ours = weigh(dark, [])
    if ours[0] and ours[0] * 2 >= len(sw):  # most doors stand in dark walls: nothing to look for
        return None
    count = {}
    for kind in ('line', 'curve', 'rect'):
        for o in page.crop(box).objects.get(kind, []):
            c = colour(o.get('stroking_color')) if o.get('stroke') else None
            if c and not pdf_walls.dark(c):
                count[c] = count.get(c, 0) + 1
    best = None
    for c in sorted(count, key=lambda c: (-count[c], c))[:16]:
        segs = [s for s in pdf_walls.strokes(page, box, X0, Y0, ppm, colours=lambda q, c=c: colour(q) == c) if not is_leaf(s[0], s[1], sw)]
        pairs = [w[:3] for w in pdf_walls.pair_walls(segs, min_w=0)]
        got = weigh(pairs, segs)
        if got[1] >= max(10, 3 * ours[1]) and (best is None or got[1] > best[0]):
            best = got[1], segs, pairs
    return best and best[1:]


def outside(page, box, X0, Y0, ppm):
    """The first look at a plan: its door swings, its walls' lines, all its lines, the pairs of them that may be walls, the lines that would fill a gap in one, and the building's outer face, or None."""
    sw = swings(page, box, X0, Y0, ppm)
    segs = [s for s in pdf_walls.strokes(page, box, X0, Y0, ppm) if not is_leaf(s[0], s[1], sw)]
    glass = pdf_walls.strokes(page, box, X0, Y0, ppm, colours=lambda c: True)  # glass is often drawn in a colour; walls are not
    for least in (pdf_walls.MIN_W, 0):  # hairlines are left out, unless the whole plan is drawn in them
        pairs = [w[:3] for w in pdf_walls.pair_walls(segs, min_w=least)]
        face = find_outline(pairs + [b[:3] for b in bridges(pairs, find_doors(sw, pairs, segs)[0], glass)])
        if face:
            break
    other = in_colour(page, box, X0, Y0, ppm, sw, pairs)
    if other:
        segs, pairs = other
        full = pairs + [b[:3] for b in bridges(pairs, find_doors(sw, pairs, segs)[0], glass)]
        parts = unary_union([LineString(w[:2]).buffer(1.5) for w in full])
        x0, y0, x1, y1 = max(getattr(parts, 'geoms', [parts]), key=lambda g: g.area).buffer(-1.5).bounds
        thin = [w[:3] for w in pdf_walls.pair_walls([s for s in glass if s not in set(segs)], min_w=0) if w[2] < 0.12 and all(x0 - 1 < p[0] < x1 + 1 and y0 - 1 < p[1] < y1 + 1 for p in w[:2])]
        for more, close in ((full, CLOSE), (full, 1), (full + thin, CLOSE), (full + thin, 1), (full + thin, 1.5), (full + thin, 2.5)):  # window frames and glass fronts have colours of their own
            face = find_outline(more, close)
            if face and face.bounds[2] - face.bounds[0] > 0.9 * (x1 - x0) and face.bounds[3] - face.bounds[1] > 0.9 * (y1 - y0):
                break
    return sw, segs, glass, pairs, segs if not other else glass, face


def clusters(page, box, ppm):
    """Where walls hang together on a sheet with no grid to say it: the bounds of each group at least 3 m wide and deep, in metres
    from the sheet's top left corner, y up."""
    for least in (pdf_walls.MIN_W, 0):
        pairs = [LineString(w[:2]).buffer(1) for w in pdf_walls.pair_walls(pdf_walls.strokes(page, box, 0, 0, ppm), min_w=least)]
        groups = unary_union(pairs) if pairs else Polygon()
        out = [g.buffer(-1).bounds for g in getattr(groups, 'geoms', [groups]) if not g.buffer(-1).is_empty]
        out = [b for b in out if b[2] - b[0] >= 3 and b[3] - b[1] >= 3]
        if out:
            return out
    return []


def read(page, box, X0, Y0, ppm, span=None):
    """The floor as the reader's level (outline, walls, openings), the outside wall's thickness, and what is doubtful.
    span: the outermost grid lines (left, bottom, right, top), read from the drawing's text, to check the outline against."""
    sw, segs, glass, pairs, seen, face = outside(page, box, X0, Y0, ppm)
    # a DXF says which lines lie on a layer named for walls. Its word is taken only when those lines alone close the same outside
    named = [w[:3] for w in pdf_walls.pair_walls(pdf_walls.strokes(page, box, X0, Y0, ppm, tag='Wall'), min_w=0)]
    own = named and find_outline(named + [b[:3] for b in bridges(named, find_doors(sw, named, segs)[0], glass)])
    if own and face and own.intersection(face).area < 0.9 * max(own.area, face.area):
        named = []
    elif own:  # with the layer's pairs in place of those that a grid line or a cupboard beside the wall made
        face, pairs = own, named + [w for w in pairs if pdf_walls._cover(*w[:2], [v[:2] for v in named], 0.2) < 0.5]
    else:
        named = []
    if face is None:
        raise ValueError('no walls found in the lines')
    ring = [tuple(p) for p in face.exterior.coords]
    edges = list(zip(ring, ring[1:]))
    outer = sorted((w[2], math.dist(w[0], w[1])) for w in pairs for e in edges
                   if turn(*w[:2], *e) < 0.05 and max(seg_dist(w[0], *e), seg_dist(w[1], *e)) <= w[2] / 2 + 0.1)
    half = sum(l for _, l in outer) / 2
    t = next((th for i, (th, _) in enumerate(outer) if sum(l for _, l in outer[:i + 1]) >= half), 0.2)  # the median, by length
    inner = face.buffer(-t / 2, join_style='mitre')
    outline = [[round(float(v), 3) for v in p] for p in Polygon(inner.exterior).simplify(0.02).exterior.coords][:-1]
    low = min(range(len(outline)), key=lambda i: (round(sum(outline[i]), 1), outline[i][0]))
    outline = outline[low:] + outline[:low]  # always from the same corner, the lower left one: walls are numbered from it, and shapely may start anywhere
    outline, own = uneven(outline, pairs, t)
    sides = [(outline[i], outline[(i + 1) % len(outline)], (own or {i: t})[i]) for i in range(len(outline))]
    inside = [w for w in carried(pairs, find_doors(sw, pairs, segs)[0], segs) if pdf_walls._cover(w[0], w[1], [s[:2] for s in sides], 0.25) < 0.6 and inner.buffer(0.3).contains(LineString(w[:2]))]
    doors, lost = find_doors(sw, inside + sides, segs)
    walls = connected(once(inside), sides, doors)
    ok = proven(walls, sides, doors, segs)
    if named:  # on a wall layer it is a wall; two lines on another are not, unless a door stands in them, and then only perhaps
        on = [pdf_walls._cover(*w[:2], [v[:2] for v in named], 0.1) >= 0.5 for w in walls]
        doored = [any(max(seg_dist(p, *w[:2]) for p in d[:2]) < w[2] / 2 + 0.15 and turn(*d[:2], *w[:2]) < 0.17 for d in doors) for w in walls]
        ok = [(True, False) if o else (False, not d) for o, d in zip(on, doored)]
    maybe = [w for w, (_, out) in zip(walls, ok) if out]  # not built; the page can show them for a person to decide
    walls, sure = [w for w in walls if w not in maybe], [p for p, out in ok if not out]
    lines, openings, doubts = sides + walls, [], []
    short = [side for side, off in zip(('left', 'bottom', 'right', 'top'), (abs(g - o) for g, o in zip(span or face.bounds, face.bounds))) if off > REACH]
    if short:
        doubts.append(f"the outline: it does not match the outer grid lines ({', '.join(short)})")
    doubts += [f'a door at {x:.1f}, {y:.1f}: its swing stands in no wall' for x, y in lost if face.buffer(0.5).contains(Point(x, y))]

    def opening(a, b, kind, **size):
        mid, wide = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), math.dist(a, b)
        at = [(seg_dist(mid, *w[:2]), i) for i, w in enumerate(lines) if turn(a, b, *w[:2]) < 0.17]
        if not at or min(at)[0] > 0.6:
            doubts.append(f'a {kind} at {mid[0]:.1f}, {mid[1]:.1f}: its wall was not found')
            return
        w = lines[min(at)[1]]
        L = math.dist(*w[:2])
        s = sum((mid[k] - w[0][k]) * (w[1][k] - w[0][k]) for k in (0, 1)) / L
        lo, hi = max(0, s - wide / 2), min(L, s + wide / 2)
        if hi - lo >= 0.3:
            openings.append({'wall': min(at)[1], 'at': round(lo, 3), 'width': round(hi - lo, 3), 'kind': kind, **size})
    for a, b, *_ in doors:
        opening(a, b, 'door', height=2.1)
    for i, (a, b, th) in enumerate(lines):  # a door drawn as a gap and no more: never sure
        for s0, s1 in gaps(a, b, th, seen):
            if not any(o['wall'] == i and o['at'] < s1 - 0.1 and o['at'] + o['width'] > s0 + 0.1 for o in openings):
                openings.append({'wall': i, 'at': round(max(0, s0), 3), 'width': round(min(math.dist(a, b), s1) - max(0, s0), 3), 'height': 2.1, 'kind': 'door'})
    for i, (a, b, th) in enumerate(sides):
        for s0, s1 in glazing(a, b, th, glass):
            if not any(o['wall'] == i and o['at'] < s1 - 0.1 and o['at'] + o['width'] > s0 + 0.1 for o in openings):
                openings.append({'wall': i, 'at': round(max(0, s0), 3), 'width': round(min(math.dist(a, b), s1) - max(0, s0), 3), 'height': 1.5, 'sill': 0.9, 'kind': 'window'})
    hang(openings, lines, doors)
    return {'outline': outline, **({'sides': own} if own else {}), 'walls': [[list(w[0]), list(w[1]), w[2], {'from': 'lines', 'sure': bool(p)}] for w, p in zip(walls, sure)],
            'openings': [{**o, 'from': 'lines', 'sure': 'door' in o} for o in openings], 'maybe': [[list(w[0]), list(w[1]), w[2]] for w in maybe]}, round(t, 3), doubts
