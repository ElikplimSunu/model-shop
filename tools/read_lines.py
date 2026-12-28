"""One floor of a building from a CAD PDF's own lines, with no AI model: for tools/read_drawing.py.

Walls are pairs of parallel lines (pdf_walls.py). A door is a quarter circle, its swing, whose centre is the hinge.
The outline is the outside of all the walls once their gaps are closed. A window is a stretch of outside wall with
glass drawn along it and no hatching. Frame as the reader's: metres, x = (px - X0) / ppm, y = (Y0 - top) / ppm.

    uv run --quiet tools/test_drawings.py      # checked on the demo clinic, whose exact numbers are known
"""
import bisect
import math
import re
from functools import cached_property

import numpy as np
from shapely import STRtree, box as bounds, unary_union
from shapely.geometry import LineString, Point, Polygon

import pdf_walls
import scale
from curves import Curve
from pdf_walls import seg_dist

CLOSE = 0.5  # gaps in the wall bodies up to twice this are closed to find the outline
GAP = 0.6, 1.9  # how wide a door is that shows only as a gap in its wall
SLIM = 0.55  # m: a swing in no wall that is narrower than this is no door, but the curl of a hand-drawn arrow or a letter
POST = 0.15  # m: the widest post between the panes of one window
EPS = 1e-4  # what lands on a line between two steps counts as past it, on every computer
OPEN = 4.0  # the widest window or door that joins two pieces of one wall
SIDES = 'left', 'bottom', 'right', 'top'
SHORT = 'the outline: it does not reach the outer grid lines'
REACH = 1.5  # an outline further than this from the outermost grid lines is doubtful
FULL = 8.0  # m of walls blacked in, from which a drawing is taken to black in its walls
FILLED = 'Solid', 'Hole', 'Hatched', 'Clear'  # the marks of tools/scans.py: ink and the holes in it, hatched ground and the holes in that
LONG = 2.0  # an inside wall this long may end in the open; a shorter one must meet something at both ends


def rounds(page, box, X0, Y0, ppm):
    """[(points, the shape they are from)] for every bent line inside the box, in metres: a curve, or a fine chain of short lines."""
    M = lambda p: ((p[0] - X0) / ppm, (Y0 - p[1]) / ppm)
    out = []
    for o in page.crop(box).objects.get('curve', []):
        if o.get('tag') in FILLED:  # what is filled in on a scan: its edges are lines of their own
            continue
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
        out += [(np.array([M(p) for p in r]), o) for r in runs if len(r) >= 5]
    return out


def circle(P):
    """The circle that fits some points best: its middle, its radius and how far the worst point is off it."""
    at = P.mean(0)
    Q = P - at
    fit = np.linalg.lstsq(np.c_[2 * Q, np.ones(len(Q))], (Q ** 2).sum(1), rcond=None)[0]
    r = math.sqrt(max(0, fit[2] + fit[:2] @ fit[:2]))
    return fit[:2] + at, r, float(np.abs(np.hypot(*(Q - fit[:2]).T) - r).max())


def scanned(page):
    """Whether the page is a picture whose lines were traced (tools/scans.py)."""
    return any(o.get('tag') in ('Scan', *FILLED) for k in ('image', 'curve', 'rect') for o in page.objects.get(k, []))


def by_hand(arcs):
    """The door swings among the traced bits of circles of a scanned sheet: [(hinge, end, end, radius)]. A swing drawn by hand is not quite round and may come
    in pieces, and where it meets the wall it is often lost. A door opens square to its wall, and walls stand level or upright: the quarter is made whole by that."""
    arcs, out = sorted(arcs, key=lambda q: q[2] - q[3]), []
    while arcs:
        C, r, a, z = arcs.pop(0)
        for q in list(arcs):
            for turn_ in (-360, 0, 360):
                lo, hi = q[2] + turn_, q[3] + turn_
                if math.dist(C, q[0]) < 0.25 and abs(q[1] / r - 1) < 0.25 and lo < z + 15 and hi > a - 15 and max(z, hi) - min(a, lo) <= 110:
                    a, z = min(a, lo), max(z, hi)
                    arcs.remove(q)
                    break
        if not 50 <= z - a <= 110:
            continue
        first, last = (round(v / 90) * 90 for v in (a, z))
        if last - first != 90:  # one end is a piece short of the wall, or of the leaf
            first, last = (first, first + 90) if abs(a - first) < abs(z - last) else (last - 90, last)
        if max(first - a, z - last) < 20 and min(abs(a - first), abs(z - last)) < 15:
            out.append((C, *((C[0] + r * math.cos(math.radians(v)), C[1] + r * math.sin(math.radians(v))) for v in (first, last)), r))
    return out


def swings(page, box, X0, Y0, ppm):
    """[(hinge, end, end, radius)] for every quarter circle of a door's size."""
    if scanned(page):
        arcs = []
        for P, _ in rounds(page, box, X0, Y0, ppm):
            C, r, off = circle(P)
            a = np.degrees(np.unwrap(np.arctan2(P[:, 1] - C[1], P[:, 0] - C[0])))
            if 0.4 <= r <= 1.4 and off <= 0.03 * r:
                arcs.append((tuple(map(float, C)), r, *map(float, sorted((a[0], a[-1])))))
        return by_hand(arcs)
    out, turned = [], []
    for P, _ in rounds(page, box, X0, Y0, ppm):
        C, rad, off = circle(P)
        if not 0.5 <= rad <= 1.4 or off > 0.03 * rad:
            continue
        a = np.unwrap(np.arctan2(P[:, 1] - C[1], P[:, 0] - C[0]))
        turned.append((*C, rad, abs(math.degrees(a[-1] - a[0]))))
        if 60 <= turned[-1][3] <= 110:
            out.append((tuple(map(float, C)), tuple(map(float, P[0])), tuple(map(float, P[-1])), rad))
    if not out:
        return out
    T = np.array(turned)  # pieces that make up most of a circle between them are a round column or a table, however it was drawn
    return [q for q in out if T[(np.hypot(T[:, 0] - q[0][0], T[:, 1] - q[0][1]) < 0.02) & (abs(T[:, 2] - q[3]) < 0.02), 3].sum() < 300]


BENT = 0.9  # m: the middle of a curved wall lies on a circle at least this wide


def curved_by_hand(lines, solid, straight=()):
    """The curved walls of a scanned sheet, as `curved` gives them: [(Curve, thickness)]. An arc drawn by hand and traced from a picture says only roughly
    where its middle is, so those of one circle are found together and measured as one; and how far the wall runs is told by what is filled in between its two faces.
    straight: the straight walls, into which a curved one may run without a corner."""
    left, rings = sorted((P for P in lines if BENT - 0.3 <= circle(P)[1] <= 30), key=lambda P: -math.dist(P[0], P[-1])), []
    even = lambda P: np.concatenate([P[i] + np.linspace(0, 1, max(2, round(math.dist(P[i], P[i + 1]) / 0.05)))[:, None] * (P[i + 1] - P[i]) for i in range(len(P) - 1)])
    while left:
        one = even(left.pop(0))
        more = True
        while more:
            C, r, _ = circle(one)
            more = False
            for k, P in enumerate(left):
                if np.abs(np.hypot(*(P - C).T) - r).max() < 0.15:
                    both = np.concatenate([one, even(P)])
                    if circle(both)[2] < 0.04:
                        one, more = both, True
                        left.pop(k)
                        break
        C, r, _ = circle(one)
        a = np.unwrap(np.sort(np.arctan2(one[:, 1] - C[1], one[:, 0] - C[0])))
        if r * (a[-1] - a[0]) >= 0.6 and a[-1] - a[0] > 0.25 and r >= BENT - 0.3:
            rings.append((C, r, a[0] % (2 * math.pi), a[0] % (2 * math.pi) + a[-1] - a[0]))
    found = []
    for c, r, first, last in rings:
        seen = []
        for look in range(5):  # what the pieces of a face say of the circle can be rough, and then the wall comes out smeared, thicker than it is anywhere: the ink itself says it better
            if look == 4:
                _, c, r, first, last = min(seen, key=lambda q: q[0])
            turn_ = np.arange(0, 4 * math.pi, 0.03 / r)  # twice round, so that no wall is cut in two where the count begins
            out = np.arange(-0.8, 0.8, 0.02) + r
            out = out[out > BENT - 0.3]
            x, y = c[0] + out[:, None] * np.cos(turn_), c[1] + out[:, None] * np.sin(turn_)
            ink = solid.there(x, y)
            for a, b, k in straight:  # not where it lies in one of those, going the same way
                L = math.dist(a, b)
                if L < 1.5 and max(abs(math.dist(e, c) - r) for e in (a, b)) < k / 2 + 0.1:  # a flat stretch of this very curve
                    continue
                ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
                ink &= ~((abs((y - a[1]) * ux - (x - a[0]) * uy) < k / 2 + 0.1) & ((x - a[0]) * ux + (y - a[1]) * uy > 0) & ((x - a[0]) * ux + (y - a[1]) * uy < L) & (abs(uy * np.cos(turn_) - ux * np.sin(turn_)) > 0.94))
            here = (turn_ > first - 0.3) & (turn_ < last + 0.3)
            full = ink[:, here].sum(1) * 0.03  # m filled in at each distance from the middle: the wall is where that is most
            best = int(full.argmax())
            lo, hi = best, best
            while lo > 0 and full[lo - 1] > 0.5 * full[best]:
                lo -= 1
            while hi < len(full) - 1 and full[hi + 1] > 0.5 * full[best]:
                hi += 1
            t, mid = float(out[hi] - out[lo]) + 0.02, float(out[hi] + out[lo]) / 2
            if look == 4:
                break
            rows = np.arange(len(out))[:, None]
            band = ink & (abs(out[:, None] - mid) < max(0.25, t)) & here
            thick = band.sum(0) * 0.02
            some = (thick > 0.06) & (thick < 1.5 * max(np.median(thick[thick > 0.06]), 0.08) if (thick > 0.06).any() else False) & ((np.where(band, rows, -1).max(0) - np.where(band, rows, 999).min(0) + 1) * 0.02 < thick + 0.03)  # one piece, and no other wall that it runs into
            seen.append((t / np.median(thick[some]) if some.any() else 9, c, r, first, last))
            if seen[-1][0] < 1.8 or some.sum() * 0.03 < 0.6:
                continue
            far = (band * out[:, None]).sum(0)[some] / band.sum(0)[some]
            pts = np.stack([c[0] + far * np.cos(turn_[some]), c[1] + far * np.sin(turn_[some])], 1)
            for _ in range(3):
                d, q, _ = circle(pts)
                off = np.abs(np.hypot(*(pts - d).T) - q)
                pts = pts[off <= max(0.02, 2.5 * np.median(off))]
            if not BENT - 0.3 <= q <= 30 or math.dist(d, c) > 0.5 or abs(q - mid) > 0.5:
                continue
            a = [float(v) for v in (first, last)]
            ends = [math.atan2(c[1] + r * math.sin(v) - d[1], c[0] + r * math.cos(v) - d[0]) for v in a]
            first = ends[0] % (2 * math.pi)
            last, c, r = first + (ends[1] - ends[0]) % (2 * math.pi), d, q
        if full[best] >= max(0.8, 0.25 * (last - first) * r) and 0.08 <= t <= pdf_walls.MAX_T + 0.05 and mid >= BENT:
            on = (ink[lo:hi + 1].mean(0) > 0.7) & (((turn_ > first - 0.7) & (turn_ < last + 0.7)) | ((turn_ > first - 0.7 + 2 * math.pi) & (turn_ < last + 0.7 + 2 * math.pi)))
            runs = []
            for k in np.flatnonzero(on):
                if runs and (turn_[k] - runs[-1][1]) * mid <= 2.5:  # a window, or a door
                    runs[-1][1] = turn_[k]; runs[-1][2] += 1
                else:
                    runs.append([turn_[k], turn_[k], 1])
            for lo, hi, n in runs:
                bits = np.split(np.flatnonzero(on & (turn_ >= lo) & (turn_ <= hi)), np.flatnonzero(np.diff(np.flatnonzero(on & (turn_ >= lo) & (turn_ <= hi))) > 1) + 1)
                while len(bits) > 1 and len(bits[0]) * 0.03 < 0.8 * t:  # where it only crosses another wall
                    bits.pop(0)
                while len(bits) > 1 and len(bits[-1]) * 0.03 < 0.8 * t:
                    bits.pop()
                lo, hi, n = turn_[bits[0][0]], turn_[bits[-1][-1]], sum(map(len, bits))
                if 0 < lo <= 2 * math.pi and hi < 4 * math.pi - 0.03 / r and 0.5 < hi - lo < 1.9 * math.pi and n * 0.03 >= max(0.8, 0.25 * (hi - lo) * mid):
                    P = lambda k: (float(c[0] + mid * math.cos(k)), float(c[1] + mid * math.sin(k)))
                    found.append((n, Curve(P(lo), P(hi), -mid * (1 - math.cos((hi - lo) / 2))), round(t, 3)))
    keep = []
    for _, w, t in sorted(found, key=lambda f: -f[0]):
        there = np.array(w.points(step=0.1))
        if not any(np.mean(np.abs(np.hypot(*(there - v.c).T) - v.r) < (t + u) / 2) > 0.5 for v, u in keep):  # the same one, measured from another of its pieces
            keep.append((w, t))
    return keep


def curved(page, box, X0, Y0, ppm, sw, solid=None, straight=()):
    """[(Curve, thickness)] for every pair of arcs round one middle, a wall's thickness apart, and every arc on the drawing as (middle, radius, points).
    A curved wall is found as a straight one is: by its two faces. Doors and windows cut the faces, so the pieces of one circle count together."""
    lines = [(P, pdf_walls.dark(o.get('stroking_color')), o.get('linewidth') or 0) for P, o in rounds(page, box, X0, Y0, ppm) if o.get('stroke')]
    if solid:
        return curved_by_hand([P for P, *_ in lines] + solid.rims(), solid, straight), [(C, r, P) for P, *_ in lines for C, r, off in [circle(P)] if off < 0.02]
    hinges = {(round(C[0], 2), round(C[1], 2)) for C, *_ in sw}
    bent = lambda P: float(np.abs((P - P[0]) @ np.array([-(P[-1] - P[0])[1], (P[-1] - P[0])[0]]) / max(np.hypot(*(P[-1] - P[0])), 1e-9)).max())
    everything = [(*circle(P), P) for P, *_ in lines]
    for ink in (True, False):  # walls are dark; in a plan printed in its layers' colours they may not be
        rings = []  # [middle, radius, [points of each piece]]
        for P, dark, _ in lines:
            C, r, off = circle(P)
            if dark == ink and bent(P) >= 0.03 and off < 0.01 and BENT - 0.3 <= r <= 60 and (round(C[0], 2), round(C[1], 2)) not in hinges and not any(math.dist(C, R[0]) < 0.03 and abs(r - R[1]) < 0.015 for R in rings):
                rings.append([C, r, []])
        for R in rings:  # a short piece says little about its circle, so it is asked whether it lies on one that is known
            R[2] = [P for P, dark, _ in lines if dark == ink and np.abs(np.hypot(*(P - R[0]).T) - R[1]).max() < 0.01]
        found = []
        for i, (C, r, one) in enumerate(rings):
            for D, q, two in rings[i + 1:]:
                if math.dist(C, D) > 0.05 or not pdf_walls.MIN_T <= abs(r - q) <= pdf_walls.MAX_T:
                    continue
                c, spans = (C + D) / 2, []
                for pieces in (one, two):
                    turns = []
                    for P in pieces:
                        a = np.unwrap(np.arctan2(P[:, 1] - c[1], P[:, 0] - c[0]))
                        turns.append(LineString([(a.min(), 0), (a.max(), 0)]))
                    spans.append(unary_union([LineString([(x + k * 2 * math.pi, 0) for x, _ in t.coords]) for t in turns for k in (-1, 0, 1)]))
                both = [g.bounds for g in getattr(spans[0].intersection(spans[1]), 'geoms', [spans[0].intersection(spans[1])]) if g.length > 0]
                mid, runs = (r + q) / 2, []
                for lo, _, hi, _ in sorted(both):
                    between = lambda a, z: any(math.dist(E, c) < 0.05 and min(r, q) - 0.01 < e < max(r, q) + 0.01 and any(a < (math.atan2(y - c[1], x - c[0]) - a) % (2 * math.pi) + a < z for x, y in P[1:-1]) for E, e, _, P in everything)
                    if runs and (lo - runs[-1][1]) * mid <= (OPEN if between(runs[-1][1], lo) else pdf_walls.GAP):
                        runs[-1][1] = max(hi, runs[-1][1])
                    else:
                        runs.append([lo, hi])
                for lo, hi in runs:
                    if -math.pi <= (lo + hi) / 2 < math.pi and (hi - lo) * mid >= 0.6 and hi - lo < 1.9 * math.pi and mid >= BENT:
                        drawn = sum(max(0, min(hi, b) - max(lo, a)) for a, _, b, _ in both) * mid
                        P = lambda k: (float(c[0] + mid * math.cos(k)), float(c[1] + mid * math.sin(k)))
                        found.append((drawn, Curve(P(lo), P(hi), -mid * (1 - math.cos((hi - lo) / 2))), round(abs(r - q), 3)))
        keep = []
        for _, w, t in sorted(found, key=lambda f: -f[0]):  # the two faces run furthest together; a face and the glass beside it do not
            if not any(math.dist(w.c, v.c) < 0.05 and abs(w.r - v.r) < (t + u) / 2 and min(v.length + 0.1, max(v.along(w.a)[0], v.along(w.z)[0])) - max(-0.1, min(v.along(w.a)[0], v.along(w.z)[0])) > 0.2 for v, u in keep):
                keep.append((w, t))
        if keep:
            break
    return keep, [(C, r, P) for C, r, off, P in everything if off < 0.02]


def chords(w, t):
    """A curved wall as short straight ones, for what looks only at straight walls."""
    p = w.points(step=0.35)
    return [(a, b, t) for a, b in zip(p, p[1:])]


def run_in(w, t, walls):
    """A curved inside wall with its ends in the middle of the walls it runs into: it is drawn up to their faces."""
    ends = []
    for e in (w.a, w.z):
        hits = [e]
        for a, b, k in (v[:3] for v in walls if seg_dist(e, *v[:2]) <= (v[2] + t) / 2 + 0.12):
            u = (b[0] - a[0]) / math.dist(a, b), (b[1] - a[1]) / math.dist(a, b)
            m = (w.c[0] - a[0]) * u[0] + (w.c[1] - a[1]) * u[1]  # where the circle's middle is along that wall, and from there to where they cross
            if (under := w.r ** 2 - math.dist(w.c, (a[0] + u[0] * m, a[1] + u[1] * m)) ** 2) > 0:
                hits += [p for h in (-math.sqrt(under), math.sqrt(under)) for p in [(a[0] + u[0] * (m + h), a[1] + u[1] * (m + h))] if math.dist(p, e) < k + t and seg_dist(p, a, b) < k]
        ends.append(min(hits[1:], key=lambda p: math.dist(p, e), default=e))
    s0, s1 = w.along(ends[0])[0], w.along(ends[1])[0]
    return Curve(*ends, w.r * (1 - math.cos((s1 - s0) / w.r / 2)) * w.side) if ends != [w.a, w.z] else w


def on_curve(w, curves):
    """Whether a short straight wall is only a flat stretch of a curved one."""
    return math.dist(*w[:2]) < 1.5 and any(max(abs(c.along(p)[1]) for p in w[:2]) < t / 2 + 0.05 and all(-0.3 < c.along(p)[0] < c.length + 0.3 for p in w[:2]) for c, t in curves)


def bend(outline, curves, walls):
    """The outline with one curved side wherever its corners run along a curved wall: (outline, {side: bow}, which curves it took)."""
    bows, took = {}, {}
    for w, t in curves:
        n = len(outline)
        on = [abs(d) < 0.25 and -0.3 < s < w.length + 0.3 for s, d in map(w.along, outline)]
        if all(on) or not any(on):
            continue
        first = next(i for i in range(n) if on[i] and not on[i - 1])
        ring, on = [(first + i) % n for i in range(n)], [on[(first + i) % n] for i in range(n)]
        runs = []  # [from, to] along the ring, corners on this curve in a row
        for i in range(n):
            if on[i]:
                if i and on[i - 1]:
                    runs[-1][1] = i
                else:
                    runs.append([i, i])
        reach = lambda r: abs(w.along(outline[ring[r[0]]])[0] - w.along(outline[ring[r[1]]])[0])
        i, j = max(runs, key=reach)
        if reach([i, j]) < 0.6 * w.length:
            continue
        back = w.along(outline[ring[i]])[0] > w.along(outline[ring[j]])[0]

        def corner(p, q, end):  # where the straight side from q comes in to p: on the curve, or at its end when it runs on from it smoothly
            s, r = w.along(p)[0], w.r
            # the wall drawn there says better which way it runs than two corners do
            for v in sorted((v for v in walls if math.dist(*v[:2]) >= 0.5 and turn(p, q, *v[:2]) < 0.05 and max(seg_dist(e, p, q) for e in v[:2]) < 0.12), key=lambda v: math.dist(*v[:2]))[-1:]:
                p, q = sorted(v[:2], key=lambda e: math.dist(e, q), reverse=True)
            tip, u = w.at(s), ((p[0] - q[0]) / math.dist(p, q), (p[1] - q[1]) / math.dist(p, q))
            out = ((tip[0] - w.c[0]) / r, (tip[1] - w.c[1]) / r)
            if abs(u[0] * out[0] + u[1] * out[1]) < 0.26:
                k = (w.c[0] - q[0]) * u[0] + (w.c[1] - q[1]) * u[1]
                foot = q[0] + u[0] * k, q[1] + u[1] * k  # where the straight side touches the circle
                return foot if abs(math.dist(foot, w.c) - r) < 0.05 and math.dist(foot, end) < 0.5 else end
            m = (q[0] - w.c[0]) * u[0] + (q[1] - w.c[1]) * u[1]
            under = m * m - math.dist(q, w.c) ** 2 + r * r
            hits = [(q[0] + u[0] * k, q[1] + u[1] * k) for k in (-m - math.sqrt(under), -m + math.sqrt(under))] if under >= 0 else []
            hit = min(hits, key=lambda h: math.dist(h, tip), default=tip)
            return hit if math.dist(hit, tip) < 0.4 else tip
        spare, h, k = n - (j - i + 1) - 1, i, j  # a sharp corner can come out as two: the side that comes in is the one behind them
        if spare > 1 and math.dist(outline[ring[i]], outline[ring[i - 1]]) < 0.4:
            h, spare = i - 1, spare - 1
        if spare > 1 and math.dist(outline[ring[j]], outline[ring[(j + 1) % n]]) < 0.4:
            k = j + 1
        a = corner(outline[ring[h]], outline[ring[h - 1]], w.z if back else w.a)
        z = corner(outline[ring[k % n]], outline[ring[(k + 1) % n]], w.a if back else w.z)
        bow = w.r * (1 - math.cos(abs(w.along(a)[0] - w.along(z)[0]) / w.r / 2)) * w.side * (-1 if back else 1)
        gone = {q % n for q in (*range(i + 1, j), *range(h, i), *range(j + 1, k + 1))}
        order = [g for q, g in enumerate(ring) if q not in gone]
        outline, bows = [a if k == ring[i] else z if k == ring[j] else outline[k] for k in order], {order.index(q): b for q, b in bows.items() if q in order}
        at = order.index(ring[i])
        bows[at] = round(bow, 3)
        took = {order.index(q): v for q, v in took.items() if q in order} | {at: (w, t)}
    low = min(range(len(outline)), key=lambda i: (round(sum(outline[i]), 1), outline[i][0]))
    shift = lambda d: {(k - low) % len(outline): v for k, v in d.items()}
    return [[round(float(v), 3) for v in p] for p in outline[low:] + outline[:low]], shift(bows), shift(took)


NEAR = 0.6  # m: how far from what a model read an end of a measured curved wall may be


def curved_too(lv, lines):
    """What a model read, with the curved walls that the lines give (`lines`, from read) where it has straight ones: (the level, [(curved inside wall, its openings)], what to check).
    A model gives a curved side as one straight side or as several short ones. Everything from one end of the curve to the other is taken out for it, and what
    was read in there goes to the same place along the curve. Its doors and windows are the measured ones, and those of the model that the lines do not show."""
    o, n = lines['outline'], len(lines['outline'])
    there = [(o[i], o[(i + 1) % n], (lines.get('sides') or [None] * n)[i]) for i in range(n)] + lines['walls']
    curves = [(c['wall'], Curve(*there[c['wall']][:2], c['bow'])) for c in lines['curves']]
    ring, doubts = [(tuple(p), None) for p in lv['outline']], []  # (corner, the curve that starts there)
    sides = lambda: [(p, q, c) for (p, c), (q, _) in zip(ring, ring[1:] + ring[:1])]
    path = lambda P: [p for i, (p, c) in enumerate(P) for p in (c[1].points(step=0.1)[:-1] if c and i + 1 < len(P) else [p])]
    old = [*zip(lv['outline'], lv['outline'][1:] + lv['outline'][:1]), *(w[:2] for w in lv['walls'])]
    ops = []  # [the opening, its middle, the curve it is on now]
    for op in lv['openings']:
        (ax, ay), (bx, by) = old[op['wall']]
        k = (op['at'] + op['width'] / 2) / math.dist((ax, ay), (bx, by))
        ops.append([op, (ax + (bx - ax) * k, ay + (by - ay) * k), None])
    laid = set()
    for i, w in [c for c in curves if c[0] < n]:
        def foot(p):  # (how far off, on which straight side)
            return min((seg_dist(p, a, b), k) for k, (a, b, c) in enumerate(sides()) if c is None)
        if all(c for _, c in ring) or max(foot(w.a)[0], foot(w.z)[0]) > NEAR:
            doubts.append(f"a curved outside wall at {w.at(w.length / 2)[0]:.1f}, {w.at(w.length / 2)[1]:.1f}: the lines show it, and the outline that was read is not near its ends")
            continue
        ia, iz = foot(w.a)[1], foot(w.z)[1]
        turned = ring[ia + 1:] + ring[:ia + 1]  # the corners from the one after its start, all the way round
        fore = turned[:(iz - ia) % len(ring)] if ia != iz else [] if math.dist(w.a, ring[ia][0]) < math.dist(w.z, ring[ia][0]) else turned
        back = turned[len(fore):]
        off = lambda P: min(seg_dist(w.at(w.length / 2), *e) for e in zip(P, P[1:]))
        ways = [((w.a, None), fore, (w.z, None), back, w), ((w.z, None), back, (w.a, None), fore, Curve(w.z, w.a, -w.bow))]
        first, gone, last, kept, c = min(ways, key=lambda v: off(path([v[0], *v[1], v[2]])))
        was = path([first, *gone, last])
        for op in ops:
            if op[0]['wall'] < len(lv['outline']) and min(seg_dist(op[1], *e) for e in zip(was, was[1:])) < 0.02:
                op[2] = i
        kept = [p for p in kept if p[1] or len(kept) < 2 or min(math.dist(p[0], w.a), math.dist(p[0], w.z)) > 0.3]  # its own idea of where the curve ends
        ring = [(first[0], (i, c)), last, *kept]
        laid.add(i)
    if laid:  # beside a measured end, a side runs as it was measured
        ring = [(next((tuple(q) for q in o if math.dist(p, q) < 0.3), p) if c is None else p, c) for p, c in ring]
    curves = [(i, next((c[1] for _, c in ring if c and c[0] == i), w)) for i, w in curves if i in laid or i >= n]
    walls, at = [], {}
    for k, v in enumerate(lv['walls']):
        on = next((i for i, w in curves for s, e in [map(w.along, v[:2])] if max(abs(s[1]), abs(e[1])) < 0.35 and -NEAR < min(s[0], e[0]) and max(s[0], e[0]) < w.length + NEAR), None)
        if on is None:
            at[len(lv['outline']) + k] = len(ring) + len(walls)
            walls.append(v)
        else:
            for op in ops:
                if op[0]['wall'] == len(lv['outline']) + k:
                    op[2] = on
    out, held = [], {i: [{**op} for op in lines['openings'] if op['wall'] == i] for i, _ in curves}
    other = {'start': 'end', 'end': 'start', 'left': 'right', 'right': 'left'}
    for i, w in curves:
        if math.dist(w.a, there[i][0]) > 0.01:  # the outline that was read goes round the other way
            held[i] = [{**op, 'at': round(w.length - op['at'] - op['width'], 3), **{k: other[op[k]] for k in ('hinge', 'opens') if k in op}} for op in held[i]]
    for op, mid, i in ops:
        if i is not None:
            w = dict(curves)[i]
            s = min(max(0, w.along(mid)[0] - op['width'] / 2), w.length - op['width'])
            if s >= 0 and not any(q['at'] < s + op['width'] - 0.2 and q['at'] + q['width'] > s + 0.2 for q in held[i]):
                held[i].append({**op, 'at': round(s, 3), 'from': 'ai', 'sure': False})
        elif op['wall'] < len(lv['outline']):
            off, k = min((seg_dist(mid, a, b), k) for k, (a, b, c) in enumerate(sides()) if c is None)
            a, b, _ = sides()[k]
            L = math.dist(a, b)
            s = sum((mid[j] - a[j]) * (b[j] - a[j]) for j in (0, 1)) / L - op['width'] / 2
            if off < NEAR and op['width'] <= L:
                out.append({**op, 'wall': k, 'at': round(min(max(0, s), L - op['width']), 3)})
            else:
                doubts.append(f"a {op.get('kind', 'door')} at {mid[0]:.1f}, {mid[1]:.1f}: it no longer fits its wall, which a curved one took the place of")
        else:
            out.append({**op, 'wall': at[op['wall']]})
    bows = [{'wall': k, 'bow': round(c[1].bow, 3)} for k, (_, c) in enumerate(ring) if c]
    out += [{**op, 'wall': k} for k, (_, c) in enumerate(ring) if c for op in held[c[0]]]
    inner = [([*there[i][:3], w.bow, there[i][3]], held[i]) for i, w in curves if i >= n]
    return {**lv, 'outline': [[round(v, 3) for v in p] for p, _ in ring], 'walls': walls, 'openings': out, **({'curves': bows} if bows else {})}, inner, doubts


def in_curve(w, t, sw, segs, glass, seen, rings, outer, solid=None):
    """The doors and windows of a curved wall, found as in a straight one once the wall and what is drawn round it are laid out straight."""
    close = lambda p: -1.5 < w.along(p)[0] < w.length + 1.5 and abs(w.along(p)[1]) < t / 2 + 1.5
    flat = lambda lines: [(w.along(a), w.along(b), *more) for a, b, *more in lines if close(a) and close(b)]
    arcs = [(w.along(P[0]), w.along(P[-1]), 0, None) for C, r, P in rings if math.dist(C, w.c) < 0.05 and abs(r - w.r) < t / 2 + 0.05]
    line = (0.0, 0.0), (w.length, 0.0), t
    swung = [(w.along(C), w.along(a), w.along(b), r) for C, a, b, r in sw]
    doors, _ = find_doors(swung, [line], flat(segs))
    out = []
    add = lambda s0, s1, **more: s1 - s0 >= 0.3 and not any(o['at'] < s1 - 0.1 and o['at'] + o['width'] > s0 + 0.1 for o in out) and out.append({'wall': 0, 'at': round(max(0, s0), 3), 'width': round(min(w.length, s1) - max(0, s0), 3), **more})
    for a, b, *_ in doors:
        add(*sorted((a[0], b[0])), kind='door', height=2.1)
    for s0, s1 in gaps(*line, flat(seen) + arcs):
        add(s0, s1, height=2.1, kind='door')
    for s0, s1, _ in glazing(*line, flat(glass) + arcs) if outer else []:
        add(s0, s1, height=1.5, sill=0.9, kind='window')
    if solid and outer:  # where a wall that is blacked in is left white across all its thickness, with no door in it, there is glass
        steps = np.arange(0.025, w.length, 0.05)
        x, y = np.array([w.at(s) for s in steps]).T
        white = np.concatenate([[False], ~np.any([solid.there(w.c[0] + (x - w.c[0]) * k, w.c[1] + (y - w.c[1]) * k) for d in (-0.3, -0.15, 0.15, 0.3) for k in [1 + d * t / w.r]], 0), [False]]).astype(int)
        for i, j in zip(np.flatnonzero(np.diff(white) == 1), np.flatnonzero(np.diff(white) == -1)):
            if 0.4 <= (j - i) * 0.05 <= 4 and i and j < len(steps):
                add(i * 0.05, j * 0.05, height=1.5, sill=0.9, kind='window')
    hang(out, [line], doors)
    return out


class Lines(list):
    """The lines of a drawing, with their ends as one array too: a plan with every tile and letter drawn in lines has tens of thousands."""
    @cached_property
    def ends(self):
        return np.array([(*p, *q) for p, q, *_ in self], float).reshape(-1, 4)

    @cached_property
    def tree(self):
        E = self.ends
        return STRtree(bounds(np.minimum(E[:, 0], E[:, 2]), np.minimum(E[:, 1], E[:, 3]), np.maximum(E[:, 0], E[:, 2]), np.maximum(E[:, 1], E[:, 3])))

    def by(self, x0, y0, x1, y1):
        """Where in the list those stand whose own bounds meet these: the few that are worth measuring, on a plan with tens of thousands."""
        return np.sort(self.tree.query(bounds(x0, y0, x1, y1))) if len(self) else np.zeros(0, int)


class Ink:
    """What is filled in on a scanned sheet, as tools/scans.py marks it, on a grid of 1 cm: draughtsmen black in the walls they cut through."""
    STEP = 0.01

    def __init__(self, page, box, X0, Y0, ppm):
        self.at = (box[0] - X0) / ppm, (Y0 - box[3]) / ppm  # of its lower left corner
        size = math.ceil((box[3] - box[1]) / ppm / self.STEP) + 1, math.ceil((box[2] - box[0]) / ppm / self.STEP) + 1
        shapes = [(o['tag'], np.array([((x - X0) / ppm - self.at[0], (Y0 - y) / ppm - self.at[1]) for x, y in o['pts']]) / self.STEP)
                  for o in page.objects.get('curve', []) + page.objects.get('rect', []) if o.get('tag') in FILLED and len(o.get('pts') or []) >= 3]
        self.on = np.zeros(size if shapes and max(size) < 12000 else (1, 1), np.uint8)  # what is black, or hatched
        self.black = self.on
        if shapes and max(size) < 12000:
            import cv2
            large = lambda P: abs(np.dot(P[:, 0], np.roll(P[:, 1], 1)) - np.dot(P[:, 1], np.roll(P[:, 0], 1)))
            self.black = np.zeros_like(self.on)
            hatched_ = np.zeros_like(self.on)
            for name, P in sorted(shapes, key=lambda q: -large(q[1])):  # a hole lies in a larger shape, and may hold a smaller one
                cv2.fillPoly(self.black if name in FILLED[:2] else hatched_, [np.round(P * 16).astype(np.int32)], int(name in ('Solid', 'Hatched')), shift=4)
            self.on = self.black | hatched_
            for x0, top, x1, low in rulers(page):
                (x0, y0), (x1, y1) = (np.maximum(((x - X0) / ppm - self.at[0], (Y0 - y) / ppm - self.at[1]), 0) / self.STEP for x, y in ((x0, low), (x1, top)))
                self.on[int(y0):int(y1), int(x0):int(x1)] = 0

    def along(self, w, on=None):
        """How much of a wall's length is filled in from face to face."""
        a, b, t = w[:3]
        L = math.dist(a, b)
        s, d = np.meshgrid(np.arange(0.025, L, 0.05), (-0.35 * t, 0, 0.35 * t))
        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        return float(self.there(a[0] + ux * s - uy * d, a[1] + uy * s + ux * d, on).all(0).mean()) if s.size else 0

    def there(self, x, y, on=None):
        """Whether it is filled in at each of some places."""
        on = self.on if on is None else on
        x, y = (np.round((v - o) / self.STEP).astype(int) for v, o in zip((x, y), self.at))
        ok = (x >= 0) & (y >= 0) & (x < on.shape[1]) & (y < on.shape[0])
        return ok & (on[np.where(ok, y, 0), np.where(ok, x, 0)] > 0)

    def at_all(self, a, b, t, n, step):
        """For each of n steps along a line, whether anything is filled in there within t of thickness."""
        L, s = math.dist(a, b), (np.arange(n) + 0.5) * step
        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        return np.any([self.there(a[0] + ux * s - uy * d, a[1] + uy * s + ux * d) for d in (-0.35 * t, 0, 0.35 * t)], axis=0)

    def walls(self):
        """[(start, end, thickness)] of what is filled in and longer than it is thick: level and upright, as nearly all are, and the pairs of its sides that run aslant."""
        import cv2
        out, least, most = [], round(0.3 / self.STEP), round(0.75 / self.STEP)
        for turned in (False, True):
            on = np.ascontiguousarray(self.on.T if turned else self.on)
            long = cv2.morphologyEx(on, cv2.MORPH_OPEN, np.ones((1, least), np.uint8))
            long[cv2.morphologyEx(on, cv2.MORPH_OPEN, np.ones((most, least), np.uint8)) > 0] = 0  # a chimney is no wall
            n, label, stats, _ = cv2.connectedComponentsWithStats(long, connectivity=4)
            for k in range(1, n):
                x, y, wide, high = stats[k][:4]
                part = label[y:y + high, x:x + wide] == k
                top, low = part.argmax(0), high - 1 - part[::-1].argmax(0)
                i = 0
                while i < wide:  # stretches of one thickness in one line
                    j = i + 1
                    while j < wide and abs(top[j] - np.median(top[i:j][-40:])) <= 3 and abs(low[j] - np.median(low[i:j][-40:])) <= 3:
                        j += 1
                    y0, y1 = np.median(top[i:j]), np.median(low[i:j]) + 1
                    p, q = i, j
                    while p > 0 and top[p - 1] <= y0 + 2 and low[p - 1] >= y1 - 3:  # it runs on through what stands thicker: a pier, a corner
                        p -= 1
                    while q < wide and top[q] <= y0 + 2 and low[q] >= y1 - 3:
                        q += 1
                    if j - i >= 10 and max(least, 1.2 * (y1 - y0)) <= q - p < 0.95 * on.shape[1] and y1 - y0 >= 0.04 / self.STEP:  # no pen line is that thick, and a line right across is the sheet's own
                        c, ends = y + (y0 + y1) / 2, (x + p, x + q)
                        P = [[self.at[0] + v * self.STEP, self.at[1] + c * self.STEP] if not turned else [self.at[0] + c * self.STEP, self.at[1] + v * self.STEP] for v in ends]
                        out.append([[round(float(v), 3) for v in P[0]], [round(float(v), 3) for v in P[1]], round(float(y1 - y0) * self.STEP, 3)])
                    i = j
        return once([w for w in out if w[2] >= BOARD]) + once([w for w in out if w[2] < BOARD])

    def rims(self):
        """The stretches of its edges that bend steadily: the faces of curved walls, where they are blacked in and have no lines of their own."""
        import cv2
        n, near, out = round(BOARD / self.STEP), round(0.12 / self.STEP), []
        on = cv2.morphologyEx(self.on, cv2.MORPH_OPEN, np.ones((n, n), np.uint8))
        for C in cv2.findContours(on, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]:
            P = C.reshape(-1, 2) * self.STEP + self.at
            if len(P) < 8 * near:
                continue
            P = np.stack([np.convolve(np.r_[v[-4:], v, v[:4]], np.ones(9) / 9, 'valid') for v in P.T], 1)
            ahead = np.roll(P, -near, 0) - np.roll(P, near, 0)
            way = np.arctan2(ahead[:, 1], ahead[:, 0])
            bend_ = (np.roll(way, -near) - np.roll(way, near) + math.pi) % (2 * math.pi) - math.pi
            bend_ /= np.linalg.norm(np.roll(P, -near, 0) - P, axis=1) + np.linalg.norm(np.roll(P, near, 0) - P, axis=1)
            steady = (abs(bend_) > 1 / 15) & (abs(bend_) < 1 / (BENT - 0.3))
            first = int(np.argmin(steady))  # not in the middle of one
            steady, P, bend_ = np.roll(steady, -first), np.roll(P, -first, 0), np.roll(bend_, -first)
            edge = np.flatnonzero(np.diff(np.r_[False, steady & (bend_ > 0), False].astype(int))), np.flatnonzero(np.diff(np.r_[False, steady & (bend_ < 0), False].astype(int)))
            for a, z in [(a, z) for e in edge for a, z in e.reshape(-1, 2)]:
                if math.dist(P[a], P[z - 1]) >= 0.5 and circle(P[a:z:4])[2] < 0.02:
                    out.append(P[a:z:4])
        return out

    def masses(self):
        """The outlines of all that is filled in and too thick for a line: walls, and the piers and chimneys between them."""
        import cv2
        n = round(BOARD / self.STEP)
        on = cv2.morphologyEx(self.on, cv2.MORPH_OPEN, np.ones((n, n), np.uint8))
        return [P.reshape(-1, 2) * self.STEP + self.at for P in cv2.findContours(on, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0] if len(P) >= 3 and cv2.contourArea(P) * self.STEP ** 2 > 0.03]


def close_to(a, b, lines, off, past=0.6):
    """Those of the lines that come within `off` of the line from a to b, or cross it, no further than `past` beyond its ends."""
    lines = lines if isinstance(lines, Lines) else Lines(lines)
    L = math.dist(a, b)
    u = np.array([b[0] - a[0], b[1] - a[1]]) / L
    off += 1e-6  # it only sorts out what is far off: who asks for them measures each one exactly
    at = np.arange(len(lines))
    if past < math.inf:
        (x0, x1), (y0, y1) = ((min(p, q) - past * abs(v) - off, max(p, q) + past * abs(v) + off) for p, q, v in zip(a, b, u))
        at = lines.by(x0, y0, x1, y1)
    P = lines.ends[at].reshape(-1, 2, 2) - a
    s, d = P @ u, P[:, :, 1] * u[0] - P[:, :, 0] * u[1]
    there = (d.min(1) <= off) & (d.max(1) >= -off) & (s.min(1) <= L + past) & (s.max(1) >= -past)
    return [lines[k] for k in at[there]]


def no_leaves(lines, sw):
    """The lines without those that are an open door's leaf: from a hinge to one end of its swing."""
    lines = Lines(lines)
    leaf = np.zeros(len(lines), bool)
    for C, *ends, r in sw:
        at = lines.by(C[0] - 0.3 * r, C[1] - 0.3 * r, C[0] + 0.3 * r, C[1] + 0.3 * r)
        P = lines.ends[at].reshape(-1, 2, 2)
        far = lambda p: np.hypot(P[:, :, 0] - p[0], P[:, :, 1] - p[1])
        for e in ends:
            leaf[at] |= (far(C) + far(e)[:, ::-1]).min(1) < 0.3 * r
    return Lines(s for s, no in zip(lines, leaf) if not no)


MEASURE = re.compile(r"""(?=.*\d)[\dOoIl'"\-\u2013/%.,:\u00bc-\u00be\u2019\u201d\u2032\u2033#\u00b0]{2,}""")  # what a dimension lettered by hand is made of, however badly it was read


def rulers(page):
    """Where the scale bars of a scanned sheet are drawn, in its points: black blocks between two long lines, which would pass for a bit of wall."""
    if not hasattr(page, 'rulers'):
        page.rulers = []
        for _, _, _, (x0, top, x1, low) in scale.bars(page, pdf_walls.words_on(page)) if scanned(page) else []:
            tall, wide = low - top, x1 - x0
            page.rulers.append((x0 - 0.35 * wide, top - 2.5 * tall, x1 + 0.35 * wide, low + 2.5 * tall))  # a first foot cut into inches stands before the nought
    return page.rulers


def unmeasured(page, segs, X0, Y0, ppm):
    """The lines of a scanned plan without its scale bars and its dimension lines, two of which side by side look like a wall: a line that is broken for a number, that
    has one over its middle, or that runs under a row of them. (A file from a drawing program is cleaner, and says which is which by the weight of its lines.)"""
    if not scanned(page):
        return segs
    within = lambda p: any(x0 < p[0] * ppm + X0 < x1 and top < Y0 - p[1] * ppm < low for x0, top, x1, low in rulers(page))
    out, drop = list(segs), {i for i, (a, b, *_) in enumerate(segs) if within(a) and within(b)}
    for k in (0, 1):  # those across the sheet, then those up it
        nums = []
        for w in pdf_walls.words_on(page):
            tall = w['bottom'] - w['top'] > 1.3 * (w['x1'] - w['x0'])
            if MEASURE.fullmatch(w['text']) and (tall == bool(k) or len(w['text']) < 3):
                x0, x1, y0, y1 = (w['x0'] - X0) / ppm, (w['x1'] - X0) / ppm, (Y0 - w['bottom']) / ppm, (Y0 - w['top']) / ppm
                nums.append((x0, x1, y0, y1, len(w['text'])) if not k else (y0, y1, -x1, -x0, len(w['text'])))  # turned, so that its foot is the lower side
        nums.sort()
        for i, q in enumerate(nums):  # 12'-6 and its 1/2" are one number
            j = next((j for j in range(i + 1, len(nums)) if -0.2 * (q[3] - q[2]) < nums[j][0] - q[1] < 0.9 * (q[3] - q[2]) and abs(nums[j][2] + nums[j][3] - q[2] - q[3]) < 0.8 * (q[3] - q[2])), None)
            if j:
                nums[j], nums[i] = (q[0], max(q[1], nums[j][1]), min(q[2], nums[j][2]), max(q[3], nums[j][3]), q[4] + nums[j][4]), (*q[:4], 0)
        nums = [q[:4] for q in nums if q[4] > 2]
        level = [(sum((a[1], b[1])) / 2 if not k else -sum((a[0], b[0])) / 2, *sorted((a[k], b[k])), i) for i, (a, b, *_) in enumerate(segs) if abs(a[1 - k] - b[1 - k]) < 0.03 * math.dist(a, b)]
        level.sort()
        ys = [l[0] for l in level]
        rows = {}
        for n, (x0, x1, y0, y1) in enumerate(nums):
            size, mid = y1 - y0, (y0 + y1) / 2
            near = level[bisect.bisect_left(ys, y0 - size):bisect.bisect_right(ys, y1)]
            broken = [l for l in near if abs(l[0] - mid) < 0.35 * size and (0 <= x0 - l[2] < 1.5 * size or 0 <= l[1] - x1 < 1.5 * size)]
            if any(l[2] <= x0 for l in broken) and any(l[1] >= x1 for l in broken):
                drop |= {l[3] for l in broken}
            for l in near:
                if abs((l[1] + l[2] - x0 - x1) / 2) < 0.02 * (l[2] - l[1]) and l[0] < y1:  # over the middle of its own line
                    drop.add(l[3])
                if l[0] < mid and l[1] < x1 + size and l[2] > x0 - size:
                    rows.setdefault(round(l[0] / 0.05), {}).setdefault(n, []).append(l[3])
        for r in rows:
            both = {n: v for q in (r, r + 1) for n, v in rows.get(q, {}).items()}
            if len(both) >= 2:
                drop |= {i for v in both.values() for i in v}
        found = [l for l in level if l[3] in drop]
        while found:  # what goes on from it in the same line, end to end, where a number was not made out
            y, a, b, _ = found.pop()
            for l in level[bisect.bisect_left(ys, y - 0.03):bisect.bisect_right(ys, y + 0.03)]:
                if l[3] not in drop and min(abs(l[1] - b), abs(a - l[2])) < 0.15:
                    drop.add(l[3])
                    found.append(l)
    return type(segs)(s for i, s in enumerate(out) if i not in drop)


def in_line(p, w):
    """How far p is off the line of wall w, when it is on the wall or no more than a door's half width past its end."""
    L = math.dist(w[0], w[1])
    u = ((w[1][0] - w[0][0]) / L, (w[1][1] - w[0][1]) / L)
    s = (p[0] - w[0][0]) * u[0] + (p[1] - w[0][1]) * u[1]
    return abs((p[1] - w[0][1]) * u[0] - (p[0] - w[0][0]) * u[1]) if -0.9 <= s <= L + 0.9 else math.inf


def in_reach(p, lines, off, past):
    """Those of the lines that p is no more than `off` beside and no more than `past` beyond, in their order: for who then measures each one exactly."""
    A, B = lines.ends[:, :2], lines.ends[:, 2:]
    L = np.hypot(*(B - A).T)
    u, d = (B - A) / L[:, None], np.asarray(p) - A
    s = (d * u).sum(1)
    return [lines[k] for k in np.flatnonzero((abs(d[:, 1] * u[:, 0] - d[:, 0] * u[:, 1]) <= off) & (s >= -past) & (s <= L + past))]


def turn(a, b, c, d):
    """Sine of the angle between two lines: 0 when they run the same way."""
    return abs(math.sin(math.atan2(b[1] - a[1], b[0] - a[0]) - math.atan2(d[1] - c[1], d[0] - c[0])))


def shut(swing, segs):
    """Where a swing's door may stand when it is shut: opposite its open leaf, or either way when the lines do not tell which is the leaf."""
    C, e1, e2, r = swing
    lines = segs if isinstance(segs, Lines) else Lines(segs)
    P = lines.ends[lines.by(C[0] - r, C[1] - r, C[0] + r, C[1] + r)].reshape(-1, 2, 2)  # one that ends further from the hinge than this is no leaf, nor nearly one
    far = lambda p: np.hypot(P[:, :, 0] - p[0], P[:, :, 1] - p[1])
    off = [float((far(C) + far(e)[:, ::-1]).min()) if len(P) else r for e in (e1, e2)]  # one end at the hinge, the other at the end of the swing
    leaf = [d < 0.3 * r and d <= other / 2 for d, other in zip(off, off[::-1])]
    if not any(leaf):  # a leaf with a pane in it is drawn in pieces, none from the hinge to the tip: it is the way that is drawn along, when the other is clear
        drawn = [max((math.dist(a, b) for a, b, *_ in close_to(C, e, lines, 0.06, past=0) if turn(a, b, C, e) < 0.05 and max(seg_dist(a, C, e), seg_dist(b, C, e)) < 0.06), default=0) / r for e in (e1, e2)]
        leaf = [d >= 0.5 and other < 0.1 for d, other in zip(drawn, drawn[::-1])]
    return [(C, e) for e, open_ in zip((e1, e2), leaf) if not open_ or all(leaf)]


def find_doors(sw, walls, segs, strict=False, across=()):
    """[(jamb, jamb, tip, double)]: each swing shut against the wall it stands in; two swings that meet are one double door.
    strict: not against a wall that the open leaf is drawn along, which is what a door open against the wall beside it looks like, and no
    double door without a wall either. across: more lines that may stand between two leaves, besides the walls.
    A single door's first jamb is its hinge; the tip is where an open leaf ends. And the hinges of the swings that stand in no wall."""
    doors, used, lost = [], set(), []
    hinges, wide = np.array([q[0] for q in sw], float).reshape(-1, 2), np.array([q[3] for q in sw], float)
    for i, (C, e1, e2, r) in enumerate(sw):
        apart = abs(np.hypot(*(hinges[i + 1:] - C).T) - r - wide[i + 1:]) if i + 1 < len(sw) else np.zeros(0)
        for j in (i + 1 + np.flatnonzero(apart < 0.16)).tolist():
            D, f1, f2, q = sw[j]
            meet = min((e1, e2), key=lambda e: min(math.dist(e, f1), math.dist(e, f2)))
            mid = [(C[k] * q + D[k] * r) / (r + q) for k in (0, 1)]
            # with a partition where the leaves meet, these are the doors of two cubicles side by side
            if abs(math.dist(C, D) - r - q) < 0.15 and min(math.dist(meet, f1), math.dist(meet, f2)) < 0.15 \
                    and not any(seg_dist(mid, *w[:2]) < 0.1 and turn(C, D, *w[:2]) > 0.9 for w in [*walls, *across]) \
                    and (not strict or any(in_line(mid, w) <= 0.35 and turn(C, D, *w[:2]) < 0.17 for w in walls)):
                doors.append((C, D, e2 if meet == e1 else e1, True)); used |= {i, j}
    lined = Lines(walls)
    for i, (C, e1, e2, r) in enumerate(sw):
        if i in used:
            continue
        best, ways = None, shut(sw[i], segs)
        for closed, tip in ((e1, e2), (e2, e1)):  # the leaf is drawn open; the other end of the swing is where it shuts
            mid = ((C[0] + closed[0]) / 2, (C[1] + closed[1]) / 2)
            leaf = (C, closed) in ways
            for w in in_reach(mid, lined, 0.36, 0.91) if leaf or not strict else []:
                if getattr(segs, 'rough', False) and w[2] < 0.1 and math.dist(*w[:2]) < 0.85 * r and seg_dist(C, *w[:2]) < 0.35:
                    continue  # not against what is left of its own leaf: two lines that make a thin, short wall
                off = in_line(mid, w)
                if off <= 0.35 and turn(C, closed, w[0], w[1]) < 0.17 and (best is None or (not leaf, off) < best[0]):
                    best = ((not leaf, off), closed, tip)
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
    for p, q, *_ in close_to(a, b, segs, t / 2 + 0.04):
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


def bridges(walls, doors, segs, known=None):
    """The stretches between two pieces of one wall where a window's line or a door is drawn: [(a, b, thickness, the two pieces, is it a door)].
    known: what was found between pairs of pieces before, for who asks again after joining two of them."""
    out, known = [], {} if known is None else known
    E = np.array([[*w[0], *w[1]] for w in walls], float).reshape(-1, 2, 2)
    way = np.arctan2(*(E[:, 1] - E[:, 0]).T[::-1])
    hung = np.array([[*d[0], *d[1]] for d in doors], float).reshape(-1, 2, 2)  # the doors, from jamb to jamb
    wide = np.hypot(*(hung[:, 1] - hung[:, 0]).T)
    for i, v in enumerate(walls):
        L = math.dist(v[0], v[1])
        u = ((v[1][0] - v[0][0]) / L, (v[1][1] - v[0][1]) / L)
        along = lambda p: (p[0] - v[0][0]) * u[0] + (p[1] - v[0][1]) * u[1]
        side = lambda p: (p[1] - v[0][1]) * u[0] - (p[0] - v[0][0]) * u[1]
        off = lambda p: abs(side(p))
        D = E - v[0]
        first = (D[:, :, 0] * u[0] + D[:, :, 1] * u[1]).min(1)
        ahead = (abs(np.sin(way - way[i])) < 0.03) & (abs(D[:, :, 1] * u[0] - D[:, :, 0] * u[1]).max(1) < 0.08) & (first > L) & (first <= L + OPEN)
        ahead[i] = False
        if not ahead.any():
            continue
        j = int(np.argmin(np.where(ahead, first, np.inf)))
        s, w = float(first[j]), walls[j]
        pair = (*v[0], *v[1], v[2], *w[0], *w[1], w[2])
        if pair in known:
            out += [(*known[pair][:3], i, j, known[pair][3])] if known[pair] else []
            continue
        gap, t = s - L, max(v[2], w[2])
        Q = hung - v[0]
        run, beside = Q @ np.array(u), abs(Q[:, :, 1] * u[0] - Q[:, :, 0] * u[1])
        shut = bool(((beside.max(1) < 0.35) & (run.min(1) > L - 0.3) & (run.max(1) < s + 0.3) & (wide > 0.4 * gap)).any())
        lies = {}  # lines in one line count together: posts may break the glass
        for p, q, *_ in close_to(v[0], v[1], segs, t / 2 + 0.03, past=s - L):
            if max(off(p), off(q)) <= t / 2 + 0.03 and abs(off(p) - off(q)) < 0.02 and (run := min(max(along(p), along(q)), s) - max(min(along(p), along(q)), L)) > 0:
                lies[k] = lies.get(k := round(side(p) / 0.02), 0) + run
        drawn = sum(l + lies.get(k + 1, 0) >= 0.8 * gap for k, l in lies.items())
        at0 = lambda x: (v[0][0] + u[0] * x, v[0][1] + u[1] * x)
        face = seen_from(at0(L - 0.5), at0(s + 0.5), segs, t)[1] if gap >= GAP[0] else []
        goes_on = lambda lo, hi: hi - lo < 0.1 or sum(max(0, min(hi, z) - max(lo, a)) for a, z in face) >= 0.8 * (hi - lo)  # up to the door one face may stand alone, where another wall meets the other
        cut = any(s0 > 0.4 and s1 < gap + 0.6 and goes_on(0.5, s0) and goes_on(s1, gap + 0.5) for s0, s1 in (gaps(at0(L - 0.5), at0(s + 0.5), t, segs) if face else []))
        known[pair] = (at0(L), at0(s), t, shut or cut) if shut or drawn or cut else None
        if known[pair]:
            out.append((*known[pair][:3], i, j, shut or cut))
    return out


def carried(walls, doors, segs):
    """A wall with a wide door in it is drawn as two: here they are one again, since a door needs a wall to stand in."""
    walls, known = list(walls), {}
    while True:
        used, whole_ = set(), []
        for *_, i, j, door in bridges(walls, doors, segs, known):
            v, w = walls[i], walls[j]
            if door and abs(v[2] - w[2]) < 0.05 and not used & {i, j}:  # one with a third piece is joined to it the next time round
                used |= {i, j}
                ends = max(((p, q) for p in v[:2] for q in w[:2]), key=lambda e: math.dist(*e))
                whole_.append([list(ends[0]), list(ends[1]), max(v[2], w[2])])
        if not used:
            return walls
        walls = [x for k, x in enumerate(walls) if k not in used] + whole_


def run_on(walls, doors, sides):
    """A wall may be drawn only up to a door that fills the rest of the way to the next wall, or to the next door, as along a row of toilet
    cubicles. Here such a wall runs on past the door, since a door needs a wall to stand in."""
    walls = [[list(w[0]), list(w[1]), w[2]] for w in walls]
    P, T = np.array([[*w[0], *w[1]] for w in walls], float).reshape(-1, 2, 2), np.array([w[2] for w in walls])

    def near(d):
        """Which walls end where the door begins and lie in line with it: the few that are worth measuring."""
        D = P[:, 1] - P[:, 0]
        L = np.maximum(np.hypot(*D.T), 1e-9)
        U, (p, q) = D / L[:, None], (np.array(e[:2], float) - P[:, 0] for e in d)
        s = np.sort([(p * U).sum(1), (q * U).sum(1)], 0)
        off = np.maximum(*(abs(e[:, 1] * U[:, 0] - e[:, 0] * U[:, 1]) for e in (p, q)))
        return np.flatnonzero((off <= T / 2 + 0.11) & ((s[1] > L + 0.29) & (abs(s[0] - L) < 0.26) | (s[0] < -0.29) & (abs(s[1]) < 0.26))).tolist()

    def longer(w, d):
        """The end of the wall that the door follows, and where it goes to, if it does."""
        L = math.dist(*w[:2])
        u = ((w[1][0] - w[0][0]) / L, (w[1][1] - w[0][1]) / L)
        along, off = zip(*(((p[0] - w[0][0]) * u[0] + (p[1] - w[0][1]) * u[1], (p[1] - w[0][1]) * u[0] - (p[0] - w[0][0]) * u[1]) for p in d))
        lo, hi = sorted(along)
        end = 1 if hi > L + 0.3 and abs(lo - L) < 0.25 else 0 if lo < -0.3 and abs(hi) < 0.25 else None
        if end is None or max(map(abs, off)) > w[2] / 2 + 0.1:
            return None
        far = hi if end else lo
        at = lambda s: (w[0][0] + u[0] * s, w[0][1] + u[1] * s)
        if any(v is not w and turn(*w[:2], *v[:2]) < 0.05 and seg_dist(at(far - 0.2 if end else far + 0.2), *v[:2]) < 0.1 for v in walls):
            return None  # the wall is there already, on the far side
        meets = [k * 0.05 for k in range(7) if any(turn(*w[:2], *v[:2]) > 0.9 and seg_dist(at(far + (k if end else -k) * 0.05), *v[:2]) <= 0.03 for v in walls + sides)]
        return end, [round(v, 3) for v in at(far + (min(meets, default=0) if end else -min(meets, default=0)))]
    todo = dict(enumerate(d[:2] for d in doors))
    left = {n: near(d) for n, d in todo.items()} if walls else {}  # the walls that each door has yet to be held against
    while hit := next(((n, i, new) for n in left for i in left[n] if (new := longer(walls[i], todo[n]))), None):
        n, i, (end, to) = hit
        walls[i][end] = to
        P[i, end] = to
        for m in [m for m in left if m < n]:
            left[m] = []  # they found none, and only a wall that has changed since can be another matter
        del left[n]
        for m in left:
            left[m] = sorted({*left[m], i})
    return walls


def cut_back(w, sides):
    """An inside wall that carries on in line with an outside one, where the building steps back, ends where the outside wall begins."""
    L = math.dist(*w[:2])
    u = ((w[1][0] - w[0][0]) / L, (w[1][1] - w[0][1]) / L)
    lo, hi = 0, L
    for a, b, t in sides:
        (s0, d0), (s1, d1) = (((p[0] - w[0][0]) * u[0] + (p[1] - w[0][1]) * u[1], (p[1] - w[0][1]) * u[0] - (p[0] - w[0][0]) * u[1]) for p in (a, b))
        if turn(a, b, *w[:2]) < 0.05 and max(abs(d0), abs(d1)) < 0.25:
            s0, s1 = sorted((s0, s1))
            if s0 > lo + 0.5 and s1 > hi - 0.5:
                hi = min(hi, s0)
            elif s1 < hi - 0.5 and s0 < lo + 0.5:
                lo = max(lo, s1)
    return w if (lo, hi) == (0, L) else [[round(w[0][k] + u[k] * s, 3) for k in (0, 1)] for s in (lo, hi)] + [w[2]]


def find_outline(walls, close=CLOSE):
    """The outside faces of the building, as a polygon with square-ish corners, or None."""
    def solid(a, b, t):  # a wall is drawn up to the inner face of the one it meets: running on by its thickness fills the corner
        e = t / math.dist(a, b)
        return LineString([(a[0] - (b[0] - a[0]) * e, a[1] - (b[1] - a[1]) * e), (b[0] + (b[0] - a[0]) * e, b[1] + (b[1] - a[1]) * e)]).buffer(t / 2, cap_style='flat')
    body = unary_union([solid(*w) for w in walls if math.dist(w[0], w[1]) > 0.01])
    biggest = lambda g: max(getattr(g, 'geoms', [g]), key=lambda p: Polygon(p.exterior).area)
    if body.is_empty:
        return None
    # filled in before it shrinks again: the sharp corners of the rooms inside would otherwise grow spikes, right through the outside wall
    ring = Polygon(biggest(body.buffer(close, join_style='mitre')).exterior).buffer(-close, join_style='mitre')
    if ring.is_empty:
        return None
    ring = Polygon(biggest(ring).exterior)
    ring = ring.buffer(-1.2, join_style='mitre').buffer(1.2, join_style='mitre')  # drops walls that run on outside: ramps, stairs
    return None if ring.is_empty else biggest(ring).simplify(0.1)


def with_rooms(face, walls, doors):
    """The outside with the rooms it left out: a door at a corner, or beside a wall of which only the skin was read, joins no two pieces of one wall,
    and the room behind it stays open. With every door shut and wider gaps closed such a room fills in; it is taken when walls and doors run along
    nearly all of its own outside, which they do not at a porch or a recess. The other walls stay as they were: this look at them is less exact."""
    walls = walls + [(*d[:2], 0.2) for d in doors]
    wider = find_outline(walls, 0.75)
    if not wider or wider.intersection(face).area < 0.98 * face.area:
        return face
    more = wider.difference(face).buffer(-1.2, join_style='mitre').buffer(1.25, join_style='mitre').intersection(wider)
    by = unary_union([LineString(w[:2]).buffer(w[2] / 2 + 0.15) for w in walls])
    own = lambda p: p.exterior.difference(face.buffer(0.15))
    rooms = [p for p in getattr(more, 'geoms', [more]) if p.area > 10 and own(p).intersection(by).length > 0.85 * own(p).length]  # on real floors: 92% and 94% for two rooms, 77% and 29% for two recesses
    out = unary_union([face, *rooms])
    return Polygon(max(getattr(out, 'geoms', [out]), key=lambda p: p.area).exterior).simplify(0.1) if rooms else face


def once(walls):
    """One wall per place: its core and its finishes are pairs of lines too, so of those side by side keep the longest."""
    keep = []
    for w in sorted(walls, key=lambda w: (-round(math.dist(w[0], w[1]), 1), -w[2])):
        if not any(turn(*w[:2], *v[:2]) < 0.05 and max(seg_dist(e, *v[:2]) for e in w[:2]) < (v[2] + w[2]) / 2 for v in keep):
            keep.append(w)
    return keep


def pattern(walls):
    """Those of the walls that are the bands of a pattern: four or more side by side, alike in direction and thickness, at one even step of
    less than a metre. A sloped floor, a ramp or a rug is drawn like that; walls are not."""
    out = []
    for w in walls:
        L = math.dist(*w[:2])
        u = ((w[1][0] - w[0][0]) / L, (w[1][1] - w[0][1]) / L)
        along = lambda v: sorted((p[0] - w[0][0]) * u[0] + (p[1] - w[0][1]) * u[1] for p in v[:2])
        off = sorted({round(((v[0][1] + v[1][1]) / 2 - w[0][1]) * u[0] - ((v[0][0] + v[1][0]) / 2 - w[0][0]) * u[1], 2)
                      for v in walls if v is not w and turn(*w[:2], *v[:2]) < 0.02 and abs(v[2] - w[2]) < 0.012 and min(L, along(v)[1]) - max(0, along(v)[0]) > 0.5 * L})
        for step in {abs(o) for o in off if 0.1 < abs(o) < 1}:
            run = [0]
            for way in (step, -step):
                k = 1
                while near := [o for o in off if abs(o - k * way) < 0.03]:
                    run += near[:1]
                    k += 1
            if len(run) >= 4:
                out.append(w)
                break
    return out


def connected(walls, fixed, doors, sure=()):
    """Leave out walls that hang free (furniture edges): each end must meet a wall across it, the outside, or a door. A long wall may stop short of
    the next at both ends, at a column or a lining; a door that stands in it holds it too. sure: those that are walls whatever they meet."""
    held = lambda w: any(max(seg_dist(p, *w[:2]) for p in d[:2]) < w[2] / 2 + 0.15 and turn(*d[:2], *w[:2]) < 0.17 for d in doors)
    while True:
        keep = []
        for w in walls:
            if w in sure:
                keep.append(w)
                continue
            met = sum(any(v is not w and seg_dist(e, v[0], v[1]) <= (v[2] + w[2]) / 2 + 0.12 and turn(*w[:2], *v[:2]) > 0.5 for v in walls + fixed)
                      or any(math.dist(e, p) < 0.3 for d in doors for p in d[:2]) for e in w[:2])
            if met == 2 or math.dist(w[0], w[1]) >= LONG and (met or held(w)):
                keep.append(w)
        if len(keep) == len(walls):
            return keep
        walls = keep


def filled(w, segs):
    """How many strokes a metre lie inside the wall's body: its hatching. A desk or a stair drawn as two lines has none."""
    if (solid := getattr(segs, 'solid', None)) and solid.along(w) >= 0.35:
        return 9
    a, b, t = w[:3]
    L = math.dist(a, b)
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
    mid = [((p[0] + q[0]) / 2 - a[0], (p[1] + q[1]) / 2 - a[1]) for p, q, *_ in close_to(a, b, segs, t / 2)]
    return sum(abs(y * u[0] - x * u[1]) < t / 2 - 0.01 and 0 < x * u[0] + y * u[1] < L for x, y in mid) / L


def hatched(w, segs):
    """How many strokes a metre run across the wall's body from face to face and end there: a pattern of its own, not one that runs on under it."""
    a, b, t = w[:3]
    L = math.dist(a, b)
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
    n = 0
    for p, q, *_ in close_to(a, b, segs, t / 2 + 0.015):
        (s0, d0), (s1, d1) = (((v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1], (v[1] - a[1]) * u[0] - (v[0] - a[0]) * u[1]) for v in (p, q))
        n += max(abs(d0), abs(d1)) <= t / 2 + 0.015 and abs(d1 - d0) >= 0.5 * t and 0.05 * t < abs(s1 - s0) < 3 * t and 0 < (s0 + s1) / 2 < L
    return n / L


def unhatched(w, segs):
    """How many metres of a hatched wall its windows and doors take up: closed off at both ends, with no hatching between."""
    a, b, t = w[:3]
    L = math.dist(a, b)
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
    jambs = sorted(seen_from(a, b, segs, t)[0])
    return sum(z - s for s, z in zip(jambs, jambs[1:]) if 0.3 <= z - s <= OPEN and hatched(((a[0] + u[0] * s, a[1] + u[1] * s), (a[0] + u[0] * z, a[1] + u[1] * z), t), segs) * (z - s) < 1)


def whole(w, segs):
    """How much of a wall its longest single line covers, on the side where that is most. A wall's face is drawn in long lines; a beam
    overhead, broken wherever something stands under it, is not."""
    a, b, t = w[:3]
    L = math.dist(a, b)
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
    most = 0
    for p, q, *_ in close_to(a, b, segs, t / 2 + 0.02):
        (s0, d0), (s1, d1) = (((v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1], (v[1] - a[1]) * u[0] - (v[0] - a[0]) * u[1]) for v in (p, q))
        if abs(d1 - d0) < 0.02 and abs(abs(d0) - t / 2) < 0.02:
            most = max(most, min(L, max(s0, s1)) - max(0, min(s0, s1)))
    return most / L


def proven(walls, sides, doors, segs, fronts=()):
    """[(sure, left out)]: is there more to each inside wall than two parallel lines? Where the drawing hatches its walls, a wall is
    hatched and meets another, or has a door in it; two bare lines there are more often a desk or a stair, and are left out. So are
    the lines of a beam overhead, a pier no longer than it is thick, and the bare strip beside a hatched wall: its lining, or a shaft.
    A thin partition that runs from the front of a row of cubicles (fronts) to a wall stays, for all that it is bare.
    Sure means closely hatched, or with a door. Where walls are not hatched, sure means it meets another at both ends or has a door."""
    fill = [filled(w, segs) for w in walls]
    length = [math.dist(*w[:2]) for w in walls]
    aslant = [h >= 1 and filled(w, [s for s in close_to(*w[:2], segs, w[2] / 2) if turn(*s[:2], *w[:2]) < 0.98]) >= 1 for w, h in zip(walls, fill)]  # what stands square across a wall is the end of a door or the side of a column
    hatches = getattr(segs, 'solid', None) is not None or sum(l for l, h in zip(length, aslant) if h) > 0.25 * sum(length)  # desks can outnumber the walls
    close = [w for w, h, l in zip(walls, fill, length) if h >= 4 and l >= 2 * w[2]] if hatches else []
    out = []
    for w, h, l in zip(walls, fill, length):
        met = sum(any(v is not w and seg_dist(e, *v[:2]) < 0.25 and turn(*w[:2], *v[:2]) > 0.5 for v in walls + sides) for e in w[:2])
        door = any(max(seg_dist(p, *w[:2]) for p in d[:2]) < w[2] / 2 + 0.15 and turn(*d[:2], *w[:2]) < 0.17 for d in doors)
        mid = ((w[0][0] + w[1][0]) / 2, (w[0][1] + w[1][1]) / 2)
        beside = h < 4 and any(turn(*w[:2], *v[:2]) < 0.05 and seg_dist(mid, *v[:2]) < (w[2] + v[2]) / 2 + 0.06 for v in close)
        cubicle = met == 2 and w[2] <= 0.12 and any(turn(*w[:2], *v[:2]) > 0.9 and min(seg_dist(e, *v[:2]) for e in w[:2]) < 0.12 for v in fronts) and whole(w, segs) >= 0.45
        stays = door or cubicle or not hatches or h == 9 or (l >= 1.5 * w[2] and not beside and (h >= 0.5 and met >= 1 and whole(w, segs) >= 0.45 or h >= 4 and l >= LONG))
        out.append((door or (h >= 4 if hatches else met == 2), not stays))
    return out


def twins(lines):
    """[(start, end, thickness)]: thin panels drawn as two lines of one length, side by side, with no third one like them near by: hatching and treads have those.
    Where another panel meets one of the two, that one is in two pieces."""
    ends, at, out = {}, {}, []
    for k, l in enumerate(lines):
        for p, q in (l, l[::-1]):
            ends.setdefault((round(p[0] / 0.15), round(p[1] / 0.15)), []).append((k, p, q))
    whole_ = []
    for (i, j), here in ends.items():
        for k, p, q in here:
            for n, r, s in (e for di in (-1, 0, 1) for dj in (-1, 0, 1) for e in ends.get((i + di, j + dj), ())):
                if n > k and 0.02 < math.dist(p, r) <= 0.12 and turn(p, q, r, s) < 0.02 and abs(math.dist(q, s) - math.dist(q, p) - math.dist(p, r) - math.dist(r, s)) < 0.002:
                    whole_.append((q, s))
    lines = [*lines, *whole_]
    lines = [(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), a, b) for a, b in lines if math.dist(a, b) >= 0.1]
    for k, (m, a, b) in enumerate(lines):
        at.setdefault((round(m[0] / 0.15), round(m[1] / 0.15)), []).append(k)

    def beside(k):
        m, a, b = lines[k]
        L = math.dist(a, b)
        found = []
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for n in at.get((round(m[0] / 0.15) + i, round(m[1] / 0.15) + j), ()):
                    o, c, d = lines[n]
                    off = abs((o[0] - m[0]) * (b[1] - a[1]) - (o[1] - m[1]) * (b[0] - a[0])) / L
                    if n != k and 0.02 <= off <= 0.12 and off > 0.9 * math.dist(o, m) and abs(math.dist(c, d) - L) < 0.05 and turn(a, b, c, d) < 0.02:
                        found.append((n, off))
        return found
    for k, (m, a, b) in enumerate(lines):
        if len(one := beside(k)) == 1 and one[0][0] > k and one[0][1] <= math.dist(a, b) / 2 and len(beside(one[0][0])) == 1:
            _, c, d = lines[one[0][0]]
            if math.dist(a, c) > math.dist(a, d):
                c, d = d, c
            out.append((((a[0] + c[0]) / 2, (a[1] + c[1]) / 2), ((b[0] + d[0]) / 2, (b[1] + d[1]) / 2), one[0][1]))
    return out


def fronts(sw, lost, walls, segs):
    """The walls that doors with no wall stand in, such as the front of a row of toilet cubicles: thin panels, each one closed shape, which
    pair_walls passes over, or two lines by themselves, as in a scan, or one line, as glass is drawn, or nothing at all but the doors, from one cross wall to the next. And the
    panels that part one cubicle from the next. walls: what such a front can run on to."""
    shapes, panels, out = {}, [], []
    for p, q, w, oid in segs:
        shapes.setdefault(oid, []).append((p, q))
    for lines in shapes.values():
        for i, (p, q) in enumerate(lines if len(lines) <= 8 else []):
            L = math.dist(p, q)
            for r, v in lines[i + 1:]:
                if math.dist(p, r) > math.dist(p, v):
                    r, v = v, r
                if L >= 0.1 and abs(math.dist(r, v) - L) < 0.03 and 0.02 <= math.dist(p, r) <= min(0.12, L / 2) and turn(p, q, r, v) < 0.02:
                    panels.append((((p[0] + r[0]) / 2, (p[1] + r[1]) / 2), ((q[0] + v[0]) / 2, (q[1] + v[1]) / 2), math.dist(p, r)))
    panels += twins([l[:2] for l in segs])
    ways = [shut(q, segs) for q in sw if q[0] in lost]
    for way in ways:
        found = []
        for C, e in way:
            r = math.dist(C, e)
            u = ((e[0] - C[0]) / r, (e[1] - C[1]) / r)
            along = lambda p: ((p[0] - C[0]) * u[0] + (p[1] - C[1]) * u[1], (p[1] - C[1]) * u[0] - (p[0] - C[0]) * u[1])
            line = []
            for a, b, t in panels + [(*d, 0) for other in ways if other is not way for d in other]:
                a, b = along(a), along(b)
                if max(abs(a[1]), abs(b[1])) < 0.1 and abs(a[1] - b[1]) < 0.03:
                    line.append((min(a[0], b[0]), max(a[0], b[0]), (a[1] + b[1]) / 2, t))
            # glass drawn as one line stops at the door; a grid line runs on through it
            single = [sorted(along(p)[0] for p in (a, b)) for a, b, *_ in close_to(C, e, segs, 0.03, past=math.inf) if turn(C, e, a, b) < 0.01 and max(abs(along(a)[1]), abs(along(b)[1])) < 0.03]
            single = [] if any(a < r - 0.1 and b > 0.1 for a, b in single) else [(a, b, 0, 0) for a, b in single if b - a >= 0.3]
            for line in (line, single):
                lo, hi, off, thick = 0, r, 0, 0
                while more := [p for p in line if p[0] < lo - 0.02 and p[1] > lo - 0.2 or p[1] > hi + 0.02 and p[0] < hi + 0.2]:
                    for a, b, d, t in more:
                        lo, hi = min(lo, a), max(hi, b)
                        if t:
                            off, thick = d, t
                at = lambda s: (C[0] + u[0] * s - u[1] * off, C[1] + u[1] * s + u[0] * off)
                met = [0, 0]
                for v in walls:  # and on to the walls it stands between
                    if turn(C, e, *v[:2]) > 0.9:
                        (s0, d0), (s1, d1) = along(v[0]), along(v[1])
                        s = s0 + (s1 - s0) * (off - d0) / (d1 - d0)
                        if seg_dist(at(s), *v[:2]) < 0.1:
                            for k, far in ((0, lo - s), (1, s - hi)):
                                if -v[2] / 2 - 0.1 < far < v[2] / 2 + 0.2:
                                    met[k] = met[k] or s
                if thick or all(met):
                    found.append((-sum(map(bool, met)), lo - hi, at(met[0] or lo), at(met[1] or hi), thick or 0.05))
                    break
        if found:
            _, _, a, b, t = min(found)
            if not any(max(seg_dist(a, *w[:2]), seg_dist(b, *w[:2])) < 0.1 for w in out):
                out.append([[round(v, 3) for v in a], [round(v, 3) for v in b], round(t, 3)])
    near = lambda p, a, b, walls: any(seg_dist(p, *w[:2]) <= w[2] / 2 + 0.15 and turn(a, b, *w[:2]) > 0.9 for w in walls)
    between = [p for p in panels if math.dist(*p[:2]) >= 0.6 and any(near(a, *p[:2], out) and near(b, *p[:2], walls) for a, b in (p[:2], p[1::-1]))]
    return out + [[[round(v, 3) for v in a], [round(v, 3) for v in b], round(t, 3)] for a, b, t in between]


def drawn_along(a, b, t, segs, way):
    """[(from, to, how far out, pen)] for each line that runs along the outside wall a-b within its thickness. way: 1 when out is to the left of it, -1 to the right."""
    L = math.dist(a, b)
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
    out = []
    for p, q, pen, *_ in close_to(a, b, segs, t / 2 + 0.03):
        (s0, d0), (s1, d1) = (((v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1], way * ((v[1] - a[1]) * u[0] - (v[0] - a[0]) * u[1])) for v in (p, q))
        if abs(s1 - s0) >= 0.3 and abs(d1 - d0) < 0.02 * abs(s1 - s0) and max(abs(d0), abs(d1)) <= t / 2 + 0.03:
            out.append((min(s0, s1), max(s0, s1), (d0 + d1) / 2, pen))
    return out


def below(lines, s, t):
    """The lines at one place along the wall: how far in from the outermost each lies, and its pen. And whether any runs between the two faces."""
    here = [l for l in lines if l[0] <= s <= l[1]]
    return [(max(l[2] for l in here) - d, pen) for *_, d, pen in here], any(abs(l[2]) < t / 2 - 0.03 for l in here)


def alike(p, q):
    """The same line of a wall's build-up: as far in to 4 mm, and drawn with the same pen."""
    return abs(p[0] - q[0]) < 0.004 and abs(p[1] - q[1]) <= 0.1 * max(p[1], q[1])


def layers(sides, segs, way):
    """For each outside wall, a test of whether a line along it (from, to, how far to its left, pen) is part of what the wall is built of: a line between its
    layers, brick and block and plaster, or one drawn with the heavy pen that cuts through walls. In a wall with no hatching such a line looks like glass. It is told by the corners of the building, which are solid: where most of them have such lines, what is seen at a
    wall's own ends, or at three ends or more, is how walls are built here. Where few have, it is glass that reaches a corner."""
    ends, pens = [], []
    for i, (a, b, t) in enumerate(sides):
        if (L := math.dist(a, b)) >= 1.5 and t >= 0.1:  # a side read thinner than that is its outer skin alone, with nothing between its faces to go by
            lines = drawn_along(a, b, t, segs, way)
            for s in (t / 2 + 0.2, L - t / 2 - 0.2):
                ends.append((i, *below(lines, s, t)))
                pens += [l[3] for l in lines if l[0] <= s <= l[1]]
    if len(ends) < 4 or sum(within for *_, within in ends) < 0.6 * len(ends):
        return [lambda *_: False for _ in sides]
    often = [p for _, e, _ in ends for p in e if sum(any(alike(p, q) for q in f) for _, f, _ in ends) >= 3]
    heavy = 0.9 * max(pens) if max(pens) > 1.3 * min(pens) else math.inf

    def test(i):
        a, b, t = sides[i]
        lines, known = drawn_along(a, b, t, segs, way), often + [p for j, e, _ in ends if j == i for p in e]
        out = lambda s, d: max((l[2] for l in lines if l[0] <= s <= l[1]), default=way * d)
        return lambda lo, hi, d, pen: pen >= heavy or any(alike(k, (out((lo + hi) / 2, d) - way * d, pen)) for k in known)
    return [test(i) for i in range(len(sides))]


def glazing(a, b, t, segs, step=0.05, solid=lambda *_: False):
    """[(from, to, framed)] along the outside wall a-b where glass is drawn: a line inside the wall's thickness, no hatching. Panes with
    a thin post between them are one window when one line of glass runs through them all, and so are those a chair stands in front of.
    solid: whether a line is part of the wall itself (see layers).
    framed: a line across the wall closes it at both ends, as a window is drawn."""
    L = math.dist(a, b)
    u, n = ((b[0] - a[0]) / L, (b[1] - a[1]) / L), (-(b[1] - a[1]) / L, (b[0] - a[0]) / L)
    N = int(L / step)
    glass, hatch, jambs, long, past, short = np.zeros(N, bool), np.zeros(N, bool), [], [], [], []
    for p, q, pen, *_ in close_to(a, b, segs, t / 2 + 0.03):
        (s0, d0), (s1, d1) = (((v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1], (v[0] - a[0]) * n[0] + (v[1] - a[1]) * n[1]) for v in (p, q))
        if min(s0, s1) < -0.5 or max(s0, s1) > L + 0.5 or min(abs(d0), abs(d1)) > t / 2 + 0.03:
            continue  # off this wall, or running on past its end as a grid line does
        lo, hi = max(0, int(min(s0, s1) / step + EPS)), max(0, int(max(s0, s1) / step + EPS) + 1)  # a line that ends before the wall starts covers none of it
        if abs(d1 - d0) < 0.02 * abs(s1 - s0):  # along the wall
            if max(abs(d0), abs(d1)) < t / 2 - 0.03 and abs(s1 - s0) >= 0.3 and not solid(*sorted((s0, s1)), (d0 + d1) / 2, pen):
                glass[lo:hi] = True
                long.append((min(s0, s1), max(s0, s1)))
        elif abs(s1 - s0) < 0.02:  # straight across it
            if abs(d1 - d0) >= 0.6 * t:
                jambs.append((s0 + s1) / 2)
                past += [jambs[-1]] if max(abs(d0), abs(d1)) > t / 2 + 0.05 else []
            else:
                short.append((s0 + s1) / 2)
        elif max(abs(d0), abs(d1)) <= t / 2 + 0.05:
            hatch[lo:hi] = True
    if solid_ := getattr(segs, 'solid', None):
        hatch |= solid_.at_all(a, b, t, N, step)
    end = 0  # two windows side by side: every line of glass stops, a frame's short lines stand on both sides, and it all goes on
    for s0, s1 in sorted(long):
        if end and 0.015 < s0 - end < 0.1 and all(any(abs(j - e) < 0.03 for j in short) for e in (end, s0)):
            jambs += [end, s0]
        end = max(end, s1)
    out, i, open_ = [], 0, glass & ~hatch
    cuts = {int(j / step + EPS) for j in jambs}
    while i < N:
        if not open_[i]:
            i += 1; continue
        j = i + 1
        while j < N and open_[j] and not (j in cuts and j - i > 3):
            j += 1
        out.append((i * step, j * step))
        i = j
    snap = lambda s: min(jambs, key=lambda j: abs(j - s), default=s)
    edge = lambda s: snap(s) if abs(snap(s) - s) < 0.12 else s
    bits, out, last = [(edge(lo), edge(hi), lo, hi) if hi - lo > 0.2 else (lo, hi, lo, hi) for lo, hi in out], [], 0
    for s0, s1, lo, hi in bits:
        # a line that carries on into the room is the side of a chair at the window, not a jamb
        post = 0.03 < min(s0 - out[-1][1], lo - last) <= POST + EPS or s0 - out[-1][1] <= 0.03 and any(abs(j - s0) < 0.03 for j in past) if out else False
        if post and any(a < out[-1][0] + 0.1 and b > s1 - 0.1 for a, b in long):
            out[-1] = (out[-1][0], s1)
        else:
            out.append((s0, s1))
        last = hi
    ends = [j for j in jambs if j not in past]
    framed = lambda s: any(abs(j - s) < 0.03 for j in ends)
    loose = lambda s: not framed(s) and any(abs(j - s) < 0.03 + step for j in past)
    return [(s0, s1, framed(s0) and framed(s1)) for s0, s1 in out if s1 - s0 >= 0.4 - step / 2 and not (s1 - s0 < 0.6 and (loose(s0) or loose(s1)))]  # the last: a basin against the wall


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
        segs = no_leaves(pdf_walls.strokes(page, box, X0, Y0, ppm, colours=lambda q, c=c: colour(q) == c), sw)
        pairs = [w[:3] for w in pdf_walls.pair_walls(segs, min_w=0)]
        got = weigh(pairs, segs)
        if got[1] >= max(10, 3 * ours[1]) and (best is None or got[1] > best[0]):
            best = got[1], segs, pairs
    return best and best[1:]


def windows_alone(segs):
    """[(start, end, thickness)]: windows by their own three lines, two faces and the glass midway between them, all of one length. In a front of
    glass there is no more wall than this. More lines beside them at the same step make a stair or a shelf, not a window."""
    at = {}
    for a, b, *_ in segs:
        if math.dist(a, b) >= 0.6:
            mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            at.setdefault((round(mid[0] / 0.5), round(mid[1] / 0.5)), []).append((mid, a, b))
    out = []
    for (i, j), here in at.items():
        around = [l for di in (-1, 0, 1) for dj in (-1, 0, 1) for l in at.get((i + di, j + dj), [])]
        for mid, a, b in here:
            L = math.dist(a, b)
            u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
            beside = []
            for m, c, d in around:
                x, y = m[0] - mid[0], m[1] - mid[1]
                if abs(x * u[0] + y * u[1]) < 0.02 and abs(math.dist(c, d) - L) < 0.03 and turn(a, b, c, d) < 0.02:
                    off = y * u[0] - x * u[1]
                    if abs(off) > 0.02 and not any(abs(off - o) < 0.01 for o in beside):
                        beside.append(off)
            half = max(map(abs, beside), default=0)
            if len(beside) == 2 and abs(sum(beside)) < 0.02 and 0.04 <= half <= min(0.225, L / 4) and not any(max(seg_dist(a, *w[:2]), seg_dist(b, *w[:2])) < 0.02 for w in out):
                out.append((a, b, 2 * half))
    return out


def glass_front(sw, pairs, glass, windows):
    """What closes a building where its front is glass and doors, with no wall between them to go by: the windows, and the doors in line with them."""
    front = list(windows)
    lost = find_doors(sw, pairs, glass, strict=True)[1] if front else []
    left = [d for q in sw if q[0] in lost for d in shut(q, glass)]
    off = lambda p, w: abs((w[1][0] - w[0][0]) * (p[1] - w[0][1]) - (w[1][1] - w[0][1]) * (p[0] - w[0][0])) / math.dist(*w[:2])
    while more := [d for d in left if any(turn(*d, *w[:2]) < 0.05 and max(off(p, w) for p in d) < w[2] / 2 + 0.1 and min(seg_dist(p, *w[:2]) for p in d) < 1 for w in front)]:
        front += [(*d, 0.2) for d in more]
        left = [d for d in left if d not in more]
    return front


def look_out(face, windows):
    """The building without its balconies and terraces: where windows stand in one line between two corners of the outside, what lies past
    that line is what they look out on."""
    while True:
        P = [tuple(p) for p in face.exterior.coords][:-1]
        for i, a in enumerate(P):
            for n in (3, 4, 5):
                b = P[(i + n) % len(P)]
                L = math.dist(a, b)
                if len(P) - n < 3 or L < 1.5:
                    continue
                seen = sum(math.dist(*w[:2]) for w in windows if turn(a, b, *w[:2]) < 0.03 and max(seg_dist(p, a, b) for p in w[:2]) < 0.25)
                cut = Polygon([P[(i + k) % len(P)] for k in range(n + 1)])
                rest = Polygon([p for k, p in enumerate(P) if not 0 < (k - i) % len(P) < n])
                if seen >= 0.4 * L and cut.is_valid and rest.is_valid and cut.area > 0.5 and cut.intersection(rest).area < 0.02 * cut.area and rest.area > 2 * cut.area:
                    face = rest
                    break
            else:
                continue
            break
        else:
            return face


def outline_by_ink(walls, curves, masses, close):
    """find_outline for a scanned sheet, whose walls are a little crooked and rough: on a grid of 2.5 cm, where nothing grows spikes. Its walls stand level or
    upright, so what closes the gaps between them is a square. curves: the curved walls; the bay behind one belongs to the building."""
    import cv2
    step = 0.025
    P = np.array([p for w in walls for p in w[:2]] + [p for w, _ in curves for p in w.points(step=0.35)], float)
    near = P.min(0) - 1, P.max(0) + 1
    masses = [M for M in masses if (M.min(0) > near[0]).all() and (M.max(0) < near[1]).all()]
    low = P.min(0) - close - 2
    size = np.ceil((P.max(0) + close + 2 - low) / step).astype(int)
    if max(size) > 8000:
        return None
    on = np.zeros((size[1], size[0]), np.uint8)
    draw = lambda Q: cv2.fillPoly(on, [np.round((np.array(Q) - low) / step * 16).astype(np.int32)], 1, shift=4)
    for a, b, t in (w[:3] for w in walls):
        L = math.dist(a, b)
        if L > 0.01:
            u, e = ((b[0] - a[0]) / L, (b[1] - a[1]) / L), t / 2
            draw([(p[0] + u[0] * q * e - u[1] * d * e, p[1] + u[1] * q * e + u[0] * d * e) for p, q, d in ((a, -1, -1), (b, 1, -1), (b, 1, 1), (a, -1, 1))])
    bays = [[(w.c[0] + (x - w.c[0]) * (1 + t / 2 / w.r), w.c[1] + (y - w.c[1]) * (1 + t / 2 / w.r)) for x, y in w.points(step=0.1)] for w, t in curves]
    for Q in bays + masses:
        draw(Q)
    n = 2 * round(close / step) + 1
    on = cv2.morphologyEx(on, cv2.MORPH_CLOSE, np.ones((n, n), np.uint8))
    whole_ = max(cv2.findContours(on, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], key=cv2.contourArea)
    on = cv2.drawContours(np.zeros_like(on), [whole_], -1, 1, cv2.FILLED)
    on = cv2.morphologyEx(on, cv2.MORPH_OPEN, np.ones((2 * round(1.2 / step) + 1,) * 2, np.uint8))  # drops walls that run on outside: ramps, stairs
    for Q in bays:  # a square does not reach into what is round
        draw(Q)
    found = cv2.findContours(on, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]
    ring = cv2.approxPolyDP(max(found, key=cv2.contourArea), 0.06 / step, True).reshape(-1, 2) if found else ()
    return Polygon(ring * step + low).buffer(0) if len(ring) >= 4 else None


BOARD = 0.065  # m: what is filled in and thinner than this is a wall of boards, or only a heavy line: it needs a door to be a wall


def by_ink(solid, full, boards, pairs, sw, glass, curves, face):
    """The building's outer face and its walls where the drawing blacks its walls in: those walls first, since two bare lines beside them are more often
    a step, a shelf or a hearth. Of the bare ones, and of walls as thin as boards, stay those with a door in them; and of the bare ones those round a room
    that was added to the building and drawn open."""
    bare = [w for w in pairs if w[2] <= 0.25 and pdf_walls._cover(*w[:2], [v[:2] for v in full if turn(*w[:2], *v[:2]) < 0.05], w[2] / 2 + 0.1) < 0.3]
    doors = find_doors(sw, full, glass)[0]
    closed = full + [b[:3] for b in bridges(full, doors, glass)]
    ours, masses = None, solid.masses()
    most, length = 0, sum(math.dist(*w[:2]) for w in full)
    for close in (CLOSE, 0.75, 1, 1.5, 2):  # nothing but walls here, so wide gaps may be closed too, until nearly all of them lie on the outline or inside it
        if (wider := outline_by_ink(closed, curves, masses, close)) and (held := sum(LineString(w[:2]).intersection(wider.buffer(0.2)).length for w in full)) > most + 0.03 * length:
            ours, most = wider, held
        if most > 0.97 * length:
            break
    if not ours or face and ours.area < 0.4 * face.area or most < 0.7 * length:  # only some of its walls are filled in: all that may be walls, then
        every = closed + pairs + [b[:3] for b in bridges(pairs, find_doors(sw, pairs, glass)[0], glass)]
        smooth = next((g for close in (CLOSE, 0.75, 1) for g in [outline_by_ink(every, curves, masses, close)] if g and (not face or g.area > 0.9 * face.area)), None)
        if not ours or ours.area < 0.4 * (smooth or face or ours).area or smooth and sum(LineString(w[:2]).intersection(smooth.buffer(0.2)).length for w in full) > 1.3 * most:
            return smooth or face, full + bare
    held, rest = [], sw
    for some, far in (boards, min), (bare, max):  # a door in a wall of boards is no door in the two treads beside it; and there the wall stops at the door
        hung = find_doors(rest, some, glass)[0]
        held += [w for w in some if any(far(seg_dist(p, *w[:2]) for p in d[:2]) < w[2] / 2 + 0.15 and turn(*d[:2], *w[:2]) < 0.17 for d in hung)]
        rest = [s for s in rest if not any(math.dist(s[0], p) < 0.05 for d in hung for p in d[:2])]
    if face := outline_by_ink(closed + bare + [b[:3] for b in bridges(bare, find_doors(sw, bare, glass)[0], glass)], curves, masses, CLOSE):  # a room added on
        more = face.difference(ours.buffer(0.05)).buffer(-1, join_style='mitre').buffer(1.05, join_style='mitre').intersection(face)
        for p in getattr(more, 'geoms', [more]):
            own = p.exterior.difference(ours.buffer(0.2))
            if p.area > 5 and any(p.buffer(0.3).contains(LineString(w[:2])) for w in held) and own.intersection(unary_union([LineString(w[:2]).buffer(w[2] / 2 + 0.2) for w in bare])).length > 0.7 * own.length:
                held += [w for w in bare if w not in held and p.buffer(0.3).contains(LineString(w[:2]))]
                ours = Polygon(max(getattr(u := unary_union([ours, p.buffer(0.1, join_style='mitre')]), 'geoms', [u]), key=lambda g: g.area).exterior).simplify(0.1)
    return ours, full + held


def outside(page, box, X0, Y0, ppm):
    """The first look at a plan: its door swings, its walls' lines, all its lines, the pairs of them that may be walls, the lines that would fill a gap in one, and the building's outer face, or None."""
    sw = swings(page, box, X0, Y0, ppm)
    segs = unmeasured(page, no_leaves(pdf_walls.strokes(page, box, X0, Y0, ppm), sw), X0, Y0, ppm)
    solid = Ink(page, box, X0, Y0, ppm) if scanned(page) else None
    full = solid.walls() if solid and solid.on.any() else []
    full, boards = [w for w in full if w[2] >= BOARD], [w for w in full if w[2] < BOARD]
    if sum(math.dist(*w[:2]) for w in full) < FULL:
        solid = None
    length = lambda walls: sum(math.dist(*w[:2]) for w in walls)
    look = first_look(page, box, X0, Y0, ppm, sw, segs, solid, full, boards)
    if solid and length([w for w in full if solid.along(w, solid.black) >= 0.6]) < length(full) / 2:  # hatched, not blacked in: its faces are lines too, and may say it better
        plain = first_look(page, box, X0, Y0, ppm, sw, Lines(segs), None, [], [])
        if plain[-1] and (not look[-1] or filled_in(plain[-1], solid) >= filled_in(look[-1], solid)):
            return plain
    return look


def filled_in(face, solid):
    """How many metres of a building's outer wall are hatched or black, just inside its face."""
    inside = face.buffer(-0.12, join_style='mitre')
    ring = [p for g in getattr(inside, 'geoms', [inside]) for p in zip(g.exterior.coords, g.exterior.coords[1:]) if math.dist(*p) > 0.01]
    return sum(solid.along((*p, 0.1)) * math.dist(*p) for p in ring)


def first_look(page, box, X0, Y0, ppm, sw, segs, solid, full, boards):
    """The rest of `outside`: by the ink where `solid` is given, else by the lines."""
    curves, rings = curved(page, box, X0, Y0, ppm, sw, solid, full)
    if solid and curves:
        full = [w for w in full if not on_curve(w, curves)]
    round_ = [c for w, t in curves for c in chords(w, t)]
    glass = unmeasured(page, Lines(pdf_walls.strokes(page, box, X0, Y0, ppm, colours=lambda c: True)), X0, Y0, ppm)  # glass is often drawn in a colour; walls are not
    segs.rough = glass.rough = scanned(page)
    for least in (pdf_walls.MIN_W, 0):  # hairlines are left out, unless the whole plan is drawn in them
        pairs = [w[:3] for w in pdf_walls.pair_walls(segs, min_w=least)]
        doors = find_doors(sw, pairs, glass)[0]
        closed = pairs + round_ + [b[:3] for b in bridges(pairs, doors, glass)]
        face = find_outline(closed)
        if face:
            face = with_rooms(face, closed, doors)
            break
    # a wall whose lines are partly in another colour or a grey is still a wall when it is closely hatched
    more = []
    for least in (pdf_walls.MIN_W, 0):  # without the hairlines first: a grid line down the middle of a wall would part its two faces
        grey = [w[:3] for w in pdf_walls.pair_walls(glass, min_w=least) if 0.08 <= w[2] and math.dist(*w[:2]) >= 1 and pdf_walls._cover(*w[:2], [v[:2] for v in pairs + more if v[2] > 0.6 * w[2]], 0.2) < 0.5]
        more += [w for w in grey if (h := hatched(w, glass)) >= 4 or h >= 1 and h * math.dist(*w[:2]) >= 4 * (math.dist(*w[:2]) - unhatched(w, glass))]
    pairs = pairs + more
    panes = windows_alone(glass)
    if face and (front := glass_front(sw, pairs, glass, panes) + more):
        whole_ = find_outline(pairs + round_ + front + [b[:3] for b in bridges(pairs + front, find_doors(sw, pairs, glass)[0], glass)])
        if whole_ and whole_.area > face.area + 1 and whole_.intersection(face).area > 0.98 * face.area:
            face = whole_
    face = face and look_out(face, panes)
    if solid:
        face, pairs = by_ink(solid, full, boards, pairs, sw, glass, curves, face)
        segs.solid = glass.solid = solid
    elif not face and scanned(page):  # walls drawn as two bare lines, too rough or with doorways too wide to close by their ends
        every, most = pairs + round_ + [b[:3] for b in bridges(pairs, find_doors(sw, pairs, glass)[0], glass)], 0
        for close in (CLOSE, 0.75, 1, 1.5, 2, 2.5) if pairs else ():
            if (wider := outline_by_ink(every, curves, [], close)) and (held := sum(LineString(w[:2]).intersection(wider.buffer(0.2)).length for w in pairs) / sum(math.dist(*w[:2]) for w in pairs)) > most + 0.03:
                face, most = wider, held
            if most > 0.9:
                break
        face = face if most > 0.6 else None
    other = in_colour(page, box, X0, Y0, ppm, sw, pairs)
    if other:
        segs, pairs = other
        full = pairs + [b[:3] for b in bridges(pairs, find_doors(sw, pairs, glass)[0], glass)]
        parts = unary_union([LineString(w[:2]).buffer(1.5) for w in full])
        x0, y0, x1, y1 = max(getattr(parts, 'geoms', [parts]), key=lambda g: g.area).buffer(-1.5).bounds
        ours = set(segs)
        thin = [w[:3] for w in pdf_walls.pair_walls([s for s in glass if s not in ours], min_w=0) if w[2] < 0.12 and all(x0 - 1 < p[0] < x1 + 1 and y0 - 1 < p[1] < y1 + 1 for p in w[:2])]
        for more, close in ((full, CLOSE), (full, 1), (full + thin, CLOSE), (full + thin, 1), (full + thin, 1.5), (full + thin, 2.5)):  # window frames and glass fronts have colours of their own
            face = find_outline(more + round_, close)
            if face and face.bounds[2] - face.bounds[0] > 0.9 * (x1 - x0) and face.bounds[3] - face.bounds[1] > 0.9 * (y1 - y0):
                break
    return sw, segs, glass, pairs, segs if not other else glass, (curves, rings), face


def clusters(page, box, ppm):
    """Where walls hang together on a sheet with no grid to say it: the bounds of each group at least 3 m wide and deep, in metres
    from the sheet's top left corner, y up."""
    blacked = [LineString(M).buffer(1) for M in Ink(page, box, 0, 0, ppm).masses() if max(M.max(0) - M.min(0)) >= 1] if scanned(page) else []  # curved ones too, which are no pair of lines
    for least in (pdf_walls.MIN_W, 0):
        pairs = blacked + [LineString(w[:2]).buffer(1) for w in pdf_walls.pair_walls(unmeasured(page, pdf_walls.strokes(page, box, 0, 0, ppm), 0, 0, ppm), min_w=least)]
        groups = unary_union(pairs) if pairs else Polygon()
        out = [(a + 1, b + 1, c - 1, d - 1) for g in getattr(groups, 'geoms', [groups]) if not g.is_empty for a, b, c, d in [g.bounds]]  # not by buffer(-1), which can lose a whole building
        out = [b for b in out if b[2] - b[0] >= 3 and b[3] - b[1] >= 3]
        if out:
            return out
    return []


def read(page, box, X0, Y0, ppm, span=None):
    """The floor as the reader's level (outline, walls, openings), the outside wall's thickness, and what is doubtful.
    span: the outermost grid lines (left, bottom, right, top), read from the drawing's text, to check the outline against."""
    sw, segs, glass, pairs, seen, (curves, rings), face = outside(page, box, X0, Y0, ppm)
    solid = getattr(segs, 'solid', None)
    if curves:
        pairs = [w for w in pairs if not on_curve(w, curves)]  # a flat stretch of a curve
    # a DXF says which lines lie on a layer named for walls. Its word is taken only when those lines alone close the same outside
    named = [w[:3] for w in pdf_walls.pair_walls(pdf_walls.strokes(page, box, X0, Y0, ppm, tag='Wall'), min_w=0)]
    own = named and find_outline(named + [c for w, t in curves for c in chords(w, t)] + [b[:3] for b in bridges(named, find_doors(sw, named, segs)[0], glass)])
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
    outline, bows, took = bend(outline, curves, pairs)
    outline, own = uneven(outline, pairs, t) if not bows else (outline, [took[i][1] if i in took else t for i in range(len(outline))] if any(abs(k - t) > SAME for _, k in took.values()) else None)
    sides = [(outline[i], outline[(i + 1) % len(outline)], (own or {i: t})[i]) for i in range(len(outline))]
    level_sides, n = sides, len(sides)
    sides = [s for i, s in enumerate(sides) if i not in bows] + [c for w, k in took.values() for c in chords(w, k)]
    inner_curves = [(w, k) for w, k in curves if not any(w is v for v, _ in took.values()) and inner.buffer(0.3).contains(LineString(w.points(step=0.35)))]
    round_ = [c for w, k in inner_curves for c in chords(w, k)]
    hung = {}  # the swings that stand in a curved wall, which only its own look below can place
    for w, k in [*took.values(), *inner_curves]:
        hung[id(w)] = [q for q in sw if any(0 < w.along(m)[0] < w.length and abs(w.along(q[0])[1]) < k / 2 + 0.15 and abs(w.along(e)[1]) < k / 2 + 0.2 for e in q[1:3] for m in [((q[0][0] + e[0]) / 2, (q[0][1] + e[1]) / 2)])]
    sw = [q for q in sw if not any(q in v for v in hung.values())]
    inside = [w for w in carried(pairs, find_doors(sw, pairs, glass)[0], segs) if pdf_walls._cover(w[0], w[1], [s[:2] for s in sides], 0.25) < 0.6 and inner.buffer(0.3).contains(LineString(w[:2]))]
    bands = pattern(inside)
    inside = [cut_back(w, sides) for w in inside if w not in bands]
    black = [w for w in inside if solid and solid.along(w) >= 0.6]  # filled in: a wall, however short
    beside = lambda w, walls: any(turn(*w[:2], *v[:2]) < 0.05 and max(seg_dist(e, *v[:2]) for e in w[:2]) < (w[2] + v[2]) / 2 for v in walls)
    doors, lost = find_doors(sw, inside + sides, glass)
    walls = connected(once(inside), sides + round_, doors, black)
    built = [w for w, (_, out) in zip(walls, proven(walls, sides, doors, segs)) if not out]
    longer = run_on(built, [d for q in sw for d in shut(q, glass)], sides)
    more = [w for w, v in zip(longer, built) if math.dist(*w[:2]) > math.dist(*v[:2]) + 0.1]
    if none := find_doors(sw, longer + sides, glass, strict=True, across=inside)[1]:
        more += fronts(sw, none, longer + sides + [w for w in inside if math.dist(*w[:2]) >= 0.8], glass)
    if more:  # with these in place, look again at what hangs together
        inside = [w for w in inside if not beside(w, more)] + more
        doors, lost = find_doors(sw, inside + sides, glass)
        walls = connected(once(inside), sides + round_, doors, black)
    meets = lambda e, k: any(seg_dist(e, *v[:2]) <= (v[2] + k) / 2 + 0.12 for v in walls + sides)
    inner_curves = [(w, k, met) for w, k in inner_curves for met in [sum(meets(e, k) for e in (w.a, w.z))] if met == 2 or met == 1 and w.length >= LONG or hung[id(w)]]
    inner_curves = [(q, k, met, w) for w, k, met in inner_curves for q in [run_in(w, k, walls + sides)]]
    hung |= {id(q): hung[id(w)] for q, _, _, w in inner_curves}
    ok = proven(walls, sides, doors, segs, [w for w in more if w[2] <= 0.12])
    if named:  # on a wall layer it is a wall; two lines on another are not, unless a door stands in them, and then only perhaps
        on = [pdf_walls._cover(*w[:2], [v[:2] for v in named], 0.1) >= 0.5 for w in walls]
        doored = [any(max(seg_dist(p, *w[:2]) for p in d[:2]) < w[2] / 2 + 0.15 and turn(*d[:2], *w[:2]) < 0.17 for d in doors) for w in walls]
        ok = [(True, False) if o else (False, not d) for o, d in zip(on, doored)]
    maybe = [w for w, (_, out) in zip(walls, ok) if out]  # not built; the page can show them for a person to decide
    walls, sure = [w for w in walls if w not in maybe], [p for p, out in ok if not out]
    lines, openings, doubts, own_walls = level_sides + walls, [], [], []
    past = [(side, (g - o) * way) for side, g, o, way in zip(SIDES, span or face.bounds, face.bounds, (1, 1, -1, -1))]  # how far each side stands out past its grid line
    if short := [side for side, by in past if by < -REACH]:
        doubts.append(f"{SHORT} ({', '.join(short)})")
    if wide := [side for side, by in past if by > REACH]:
        doubts.append(f"the outline: it stands out past the outer grid lines ({', '.join(wide)})")
    if solid:
        long = [(math.dist(*w[:2]), face.buffer(0.5).contains(LineString(w[:2]))) for w in solid.walls() if w[2] >= BOARD]
        if sum(l for l, there in long if not there) > 0.3 * sum(l for l, _ in long):
            doubts.append('the outline: it goes round only part of the walls that are drawn, so part of the building may be missing')
    # doors that are drawn, with no wall to put them in: each gets a short wall of its own, never sure. Most are real: on three floors of a building
    # nobody tuned on, 80 of 95 were
    doors += [(C, e, e2 if e == e1 else e1, False) for C, e1, e2, r in sw if C in lost and face.buffer(0.5).contains(Point(C)) for _, e in shut((C, e1, e2, r), glass)[:1] if math.dist(C, e) > SLIM
              if all(math.dist([(C[k] + e[k]) / 2 for k in (0, 1)], [(d[0][k] + d[1][k]) / 2 for k in (0, 1)]) > 0.5 for d in doors)]  # not a door that was read already
    holds = lambda a, b: [(seg_dist(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), *w[:2]), i) for i, w in enumerate(lines) if i not in bows and turn(a, b, *w[:2]) < 0.17]
    free = lambda a, b: min(holds(a, b), default=(1,))[0] > 0.6
    doors = [d for d in doors if math.dist(*d[:2]) > SLIM or not free(*d[:2])]  # one read in a wall that was dropped since
    for a, b, *_ in doors:
        if free(a, b):
            u = [(b[k] - a[k]) / math.dist(a, b) * 0.1 for k in (0, 1)]
            own_walls.append(len(lines))
            lines.append(((round(a[0] - u[0], 3), round(a[1] - u[1], 3)), (round(b[0] + u[0], 3), round(b[1] + u[1], 3)), 0.1))
            doubts.append(f'a door at {a[0]:.1f}, {a[1]:.1f}: its swing stands in no wall that was found, so it was given a short wall of its own')
    walls, sure = lines[len(level_sides):], sure + [False] * len(own_walls)

    def opening(a, b, kind, **size):
        mid, wide, at = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), math.dist(a, b), holds(a, b)
        w = lines[min(at)[1]]
        L = math.dist(*w[:2])
        s = sum((mid[k] - w[0][k]) * (w[1][k] - w[0][k]) for k in (0, 1)) / L
        lo, hi = max(0, s - wide / 2), min(L, s + wide / 2)
        twice = any(o['wall'] == min(at)[1] and min(hi, o['at'] + o['width']) - max(lo, o['at']) > 0.7 * min(hi - lo, o['width']) for o in openings)  # it swings both ways, or its swing is drawn twice
        if hi - lo >= 0.3 and not twice:
            openings.append({'wall': min(at)[1], 'at': round(lo, 3), 'width': round(hi - lo, 3), 'kind': kind, **size})
    for a, b, *_ in doors:
        opening(a, b, 'door', height=2.1)
    for i, (a, b, th) in [(i, w) for i, w in enumerate(lines) if i not in bows]:  # a door drawn as a gap and no more: never sure
        for s0, s1 in gaps(a, b, th, seen):
            if not any(o['wall'] == i and o['at'] < s1 - 0.1 and o['at'] + o['width'] > s0 + 0.1 for o in openings):
                openings.append({'wall': i, 'at': round(max(0, s0), 3), 'width': round(min(math.dist(a, b), s1) - max(0, s0), 3), 'height': 2.1, 'kind': 'door'})
    alone, pens = windows_alone(glass), {(p, q): pen for p, q, pen, *_ in glass}
    skins = layers(level_sides, glass, -1 if Polygon(outline).exterior.is_ccw else 1)
    for i, (a, b, th) in [(i, w) for i, w in enumerate(level_sides) if i not in bows]:
        L = math.dist(a, b)
        along = lambda p: ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L
        left = lambda p: ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L
        single = [tuple(sorted(map(along, w[:2]))) for w in alone if turn(a, b, *w[:2]) < 0.03 and max(seg_dist(p, a, b) for p in w[:2]) < 0.1 + th / 2 and abs(w[2] - th) < 0.1
                  and not skins[i](*sorted(map(along, w[:2])), left(w[0]), pens[tuple(w[:2])])]
        seen_ = glazing(a, b, th, glass, solid=skins[i])
        inside_ = lambda lo, hi: sorted(w for w in seen_ if w[0] < hi - 0.1 and w[1] > lo + 0.1)
        single = [w for w in single if not any(q[0] - p[1] > POST for p, q in zip(inside_(*w), inside_(*w)[1:]))]  # a wide post makes two windows of it
        for s0, s1, framed in [(*w, True) for w in single] + [w for w in seen_ if not any(w[0] < hi - 0.1 and w[1] > lo + 0.1 for lo, hi in single)]:
            if s1 - s0 > 3 and not framed and scanned(page):  # a wall drawn open, with a floorboard or a sill between its lines
                continue
            if not any(o['wall'] == i and o['at'] < s1 - 0.1 and o['at'] + o['width'] > s0 + 0.1 for o in openings):
                openings.append({'wall': i, 'at': round(max(0, s0), 3), 'width': round(min(math.dist(a, b), s1) - max(0, s0), 3), 'height': 1.5, 'sill': 0.9, 'kind': 'window', 'framed': framed})
    hang(openings, lines, doors)
    bent = [(i, w, k, True) for i, (w, k) in took.items()] + [(len(lines) + j, w, k, False) for j, (w, k, *_) in enumerate(inner_curves)]
    for i, w, k, outer_ in bent:
        if outer_:  # as it stands in the outline: from corner to corner, and the way round the outline goes
            w = Curve(level_sides[i][0], level_sides[i][1], bows[i])
        openings += [{**o, 'wall': i} for o in in_curve(w, k, hung.get(id(took[i][0] if outer_ else w), []), segs, glass, seen, rings, outer_, solid)]
    walls += [[[round(v, 3) for v in w.a], [round(v, 3) for v in w.z], k] for w, k, *_ in inner_curves]
    sure += [met == 2 or bool(hung[id(w)]) for w, _, met, _ in inner_curves]
    bows |= {i: round(w.bow, 3) for i, w, _, outer_ in bent if not outer_}
    return {'outline': outline, **({'sides': own} if own else {}), **({'curves': [{'wall': i, 'bow': b} for i, b in sorted(bows.items())]} if bows else {}), 'walls': [[list(w[0]), list(w[1]), w[2], {'from': 'lines', 'sure': bool(p)}] for w, p in zip(walls, sure)],
            'openings': [{**o, 'from': 'lines', 'sure': 'door' in o and o['wall'] not in own_walls} for o in openings], 'maybe': [[list(w[0]), list(w[1]), w[2]] for w in maybe]}, round(t, 3), doubts
