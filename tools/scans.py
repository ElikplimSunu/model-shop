"""Draws a scanned sheet again as lines, so that it can be measured like a drawing exported from CAD (used by tools/read_drawing.py).

A scan is a picture. Each page is straightened, its words are read on this computer (tools/see_text.py), and the rest of its ink is
thinned to the middle of each stroke and put together again as straight lines and parts of circles, each with the width it was drawn
in. The PDF this writes shows the straightened scan; the lines lie under the picture and the words over it, both unseen, and every
later step reads them as if they had been there all along. No AI model sees the drawing and nothing is sent.
"""
import io
import math

import numpy as np
import shapely

DPI = 300  # every page is worked on at this many dots per inch, whatever it was scanned at
MM = DPI / 25.4
INK, FAINT = 0.7, 0.82  # darker than the first share of the paper round it is ink, and so is anything darker than the second that hangs on to it
PALE = 10  # of 255: how much darker than the paper on both its sides a pale line is, taken over its length
LEAN = 8  # degrees: how far from straight a sheet may lie on the glass
SOLID = 0.9 * MM  # ink wider than this is a filled shape, of which the edges count and not the middle


def flat(grey):
    """The picture with its paper evenly white. Shadows and yellowed paper change slowly; a fold is narrow, but wider than a line and paler than ink."""
    import cv2

    def paper(k, wide, soft):  # the picture without anything dark that is narrower than this
        small = cv2.resize(grey, None, fx=1 / k, fy=1 / k, interpolation=cv2.INTER_AREA)
        small = cv2.GaussianBlur(cv2.morphologyEx(small, cv2.MORPH_CLOSE, np.ones((wide, wide), np.uint8)), (0, 0), soft)
        return cv2.resize(small, grey.shape[::-1], interpolation=cv2.INTER_LINEAR)
    broad, close = paper(8, 25, 6), paper(2, round(MM * 0.7) | 1, 1)
    under = np.where(close > 0.75 * broad, np.minimum(close, broad), broad)
    return cv2.divide(grey, np.maximum(under, 40).astype(np.uint8), scale=255)


def ink(white):
    """Where there is ink on a flat picture, without specks of dust."""
    import cv2
    soft = cv2.GaussianBlur(white, (0, 0), 0.7)
    on = (soft < FAINT * 255).astype(np.uint8)
    n, label, stats, _ = cv2.connectedComponentsWithStats(on, connectivity=8)
    good = np.bincount(label[soft < INK * 255], minlength=n) >= 3
    good &= np.maximum(stats[:, 2], stats[:, 3]) >= 0.6 * MM
    for way in ((round(8 * MM), 1), (1, round(8 * MM))):  # or it runs on so far that it is a line, though no dot of it is dark: a grey wall's face in the shadow of a fold
        good[label[cv2.morphologyEx(on, cv2.MORPH_OPEN, np.ones(way, np.uint8)) > 0]] = True
    good[0] = False
    return good[label].astype(np.uint8)


def pale(white, on):
    """Level and upright lines too pale to tell from the paper dot by dot, as a light grey or yellow pen leaves: along a few millimetres of one the noise of
    the scan evens out and the line does not. The dots of ink are looked past, so this finds nothing where the ink itself has been found."""
    import cv2
    free = (cv2.GaussianBlur(white, (0, 0), 0.7) >= FAINT * 255).astype(np.float32)
    free = cv2.erode(free, np.ones((9, 9), np.uint8))
    out, long = np.zeros_like(on), round(3.5 * MM) | 1
    for way in ((long, 1), (1, long)):
        share = cv2.blur(free, way)
        even = cv2.blur(white * free, way) / np.maximum(share, 0.01)
        even[share < 0.35] = 255
        off = lambda d: np.roll(even, d, 0 if way[1] == 1 else 1) - even
        near, far = (off(4) + off(-4)) / 2, (off(12) + off(-12)) / 2
        near -= np.clip(far - near, 0, None) / 3.3  # what still grows paler further off is a fold, and a line may lie in one
        line = ((near > PALE) & (np.minimum(off(4), off(-4)) > 0.4 * near) & (share >= 0.35)).astype(np.uint8)
        half = np.ones([max(1, k // 2) for k in way[::-1]], np.uint8)  # a line half as long as that still shows
        beside_ink = cv2.dilate(cv2.morphologyEx(on, cv2.MORPH_OPEN, half), np.ones([1 if k > 1 else 15 for k in way[::-1]], np.uint8))  # where a dark line's own soft edge would pass for one
        out |= cv2.morphologyEx(line, cv2.MORPH_OPEN, half) & (1 - beside_ink)
    long = [sum(int(max(b[2], b[3])) for way in ((round(15 * MM), 1), (1, round(15 * MM)))
                for b in cv2.connectedComponentsWithStats(cv2.morphologyEx(v, cv2.MORPH_OPEN, np.ones(way, np.uint8)))[2][1:]) for v in (out, on)]
    return out if long[0] > 0.25 * long[1] else np.zeros_like(on)  # a sheet with no pale pen has only stray bits of this: dashes of its grid, the edge of a fold


def clean(white, on):
    """The picture with nothing on it but its ink: a speck of dust beside a figure would make it another figure, or another size."""
    import cv2
    return np.where(cv2.dilate(on, np.ones((3, 3), np.uint8)) > 0, white, 255).astype(np.uint8)


def lean(on):
    """How many degrees the sheet lies turned, from its longest straight lines; 0 when they do not agree on it."""
    lines = []
    for P in chains(thinned(on)):
        pieces(P, lines, [])
    L = mended(lines, 7)
    a, long = (np.degrees(np.arctan2(L[:, 3] - L[:, 1], L[:, 2] - L[:, 0])) + 45) % 90 - 45, np.hypot(L[:, 2] - L[:, 0], L[:, 3] - L[:, 1])
    keep = (np.abs(a) < LEAN) & (long > 15 * MM)
    if not keep.any() or long[keep].sum() < 0.4 * long[long > 15 * MM].sum():
        return 0.0
    order = np.argsort(a[keep])
    a, long = a[keep][order], long[keep][order]
    return float(a[np.searchsorted(np.cumsum(long), long.sum() / 2)])


def straight(grey):
    """The page turned so that its lines run level, and by how many degrees."""
    import cv2
    h, w = grey.shape
    edge = int(np.median(np.r_[grey[::50, 5], grey[::50, -5], grey[5, ::50], grey[-5, ::50]]))
    turned = lambda a: cv2.warpAffine(grey, cv2.getRotationMatrix2D((w / 2, h / 2), a, 1), (w, h), flags=cv2.INTER_CUBIC, borderValue=edge)
    a = lean(ink(flat(grey)))
    if abs(a) < 0.02:
        return grey, 0.0
    out = turned(a)
    more = lean(ink(flat(out)))  # a second look, now that no line runs in steps
    return (out, a) if abs(more) < 0.02 else (turned(a + more), a + more)


def thinned(on):
    """The middle lines of the ink, one dot wide (Zhang and Suen's way, looking only at dots still there)."""
    B = np.pad(on, 1).astype(np.uint8)
    W, flat = B.shape[1], B.ravel()
    round_ = np.array([-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1])  # clockwise from the one above
    at = np.flatnonzero(flat)
    look, few = [at, at], False  # the dots each of the two steps looks at: all that are left, and once few go, those beside one that went
    while len(look[0]) or len(look[1]):
        gone = 0
        for first in (True, False):
            here = look[first] if few else at
            here = here[flat[here] == 1]
            edge = here[(flat[here - W] & flat[here + W] & flat[here - 1] & flat[here + 1]) == 0]
            P = flat[edge[None, :] + round_[:, None]]
            n, turns = P.sum(0), ((P == 0) & (np.roll(P, -1, 0) == 1)).sum(0)
            a, b, c, d = P[0], P[2], P[4], P[6]
            ends = (a & b & c, b & c & d) if first else (a & b & d, a & c & d)
            drop = edge[(n >= 2) & (n <= 6) & (turns == 1) & (ends[0] == 0) & (ends[1] == 0)]
            flat[drop] = 0
            gone += len(drop)
            if few:
                look[first] = np.unique(drop[None, :] + round_[:, None])
                look[not first] = np.union1d(look[not first], look[first])
            else:
                at = here
        if not few and gone < 0.02 * len(at):
            look, few = [at, at], True
    for a, b, others in ((-W, 1, (-1, W, W - 1)), (1, W, (-W, -1, -W - 1)), (W, -1, (1, -W, -W + 1)), (-1, -W, (W, 1, W + 1))):  # the steps of a slanted line: a dot at the inside of a corner is one too many
        at = np.flatnonzero(flat)
        flat[at[((flat[at + a] & flat[at + b]) == 1) & (sum(flat[at + o] for o in others) == 0)]] = 0
    return B[1:-1, 1:-1]


def chains(thin):
    """The middle lines cut apart where they meet: each an array of dots (x, y) from one end to the other."""
    import cv2
    near = cv2.filter2D(thin, cv2.CV_8U, np.ones((3, 3), np.float32), borderType=cv2.BORDER_CONSTANT)  # whole numbers in the kernel are counted wrongly on ARM chips (OpenCV 5.1.0)
    y, x = np.nonzero(thin & (near <= 3))  # a dot, the one before it and the one after
    alone = np.zeros_like(thin); alone[y, x] = 1
    left, out = {(int(a), int(b)) for a, b in zip(x, y)}, []
    round_ = ((1, 0), (0, 1), (-1, 0), (0, -1), (1, 1), (-1, 1), (-1, -1), (1, -1))

    def walk(p):
        line = [p]
        while True:
            q = next(((p[0] + dx, p[1] + dy) for dx, dy in round_ if (p[0] + dx, p[1] + dy) in left), None)
            if q is None:
                return line
            left.discard(q); line.append(q); p = q
    for p in zip(x.tolist(), y.tolist()):
        if p in left:
            left.discard(p)
            one = walk(p)
            out.append(np.array(walk(p)[:0:-1] + one, float))
    return out


def shorn(thin, white):
    """Take away the pale strokes that hang on dark ink by one end and stop in the open, and what goes on in line with them on the other side of it: the dashes
    of a paler grid line where it crosses a wall. Left in, they would cut the wall's own lines in two and stand in the way of a door."""
    import cv2
    soft = cv2.GaussianBlur(white, (0, 0), 0.7)
    whole, light, gone = np.pad(thin, 2), [], []
    for P in chains(thin):
        x, y = P.astype(int).T
        if 4 <= len(P) < 12 * MM and np.mean(soft[y, x] >= INK * 255) >= 0.7:  # no dash is longer; the edge of a pale fill is
            light.append((P, x, y))
    for one in list(light):
        P, x, y = one
        held = []
        for at in (0, -1):
            near = whole[y[at]:y[at] + 5, x[at]:x[at] + 5].copy()
            close = (np.abs(x - x[at]) <= 2) & (np.abs(y - y[at]) <= 2)
            near[y[close] - y[at] + 2, x[close] - x[at] + 2] = 0
            held.append(bool(near.any()))
        if not all(held):
            gone.append(one)
    way = lambda P: (P[-1] - P[0]) / max(1, math.hypot(*(P[-1] - P[0])))
    done = set()
    for first in gone:
        run = [first]
        for P, *_ in run:  # grows as it goes
            run += [one for one in light if not any(one is r for r in run) and min(math.dist(p, q) for p in (P[0], P[-1]) for q in (one[0][0], one[0][-1])) < 6 and abs(way(P) @ way(one[0])) > 0.95]
        ends = np.array([e for P, *_ in run for e in (P[0], P[-1])])
        if id(first) not in done and np.ptp(ends, axis=0).max() < 12 * MM:  # a longer run is a pale wall's face, met by its hatching
            for one in run:
                done.add(id(one))
                thin[one[2], one[1]] = 0


def ring(P):
    """The circle that fits some dots best: middle, radius, and how far the worst is off."""
    at = P.mean(0)
    Q = P - at
    fit = np.linalg.lstsq(np.c_[2 * Q, np.ones(len(Q))], (Q ** 2).sum(1), rcond=None)[0]
    r = math.sqrt(max(0, fit[2] + fit[:2] @ fit[:2]))
    return fit[:2] + at, r, float(np.abs(np.hypot(*(Q - fit[:2]).T) - r).max())


def pieces(P, lines, arcs, off=1.3):
    """A chain of dots as straight lines and parts of circles, no dot further than `off` from them."""
    if len(P) < 4:
        return
    chord = P[-1] - P[0]
    long = math.hypot(*chord)
    away = np.abs((P[:, 0] - P[0, 0]) * chord[1] - (P[:, 1] - P[0, 1]) * chord[0]) / long if long > 2 else np.hypot(*(P - P[0]).T)
    if long > 2:
        for part, near in ((P, off), (P[5:-5], 0.8)) if len(P) >= 18 else ((P, off),):  # the second: straight but for its ends, which bend to the stroke they meet
            at = part.mean(0)
            u = np.linalg.svd(part - at, full_matrices=False)[2][0]
            away_ = np.abs((P - at) @ (-u[1], u[0]))
            if away_.max() <= max(off, 4 * (part is not P)) and np.abs((part - at) @ (-u[1], u[0])).max() <= near:
                s = (P - at) @ u
                lines.append((*(at + u * s.min()), *(at + u * s.max())))
                return
    if len(P) >= 12:
        c, r, worst = ring(P)
        if worst <= (off * 1.2 if len(P) > 5 * MM else 0.8) and 0.8 * MM < r < 600 * MM:  # so short a piece round a corner would pass for a circle, and so would the corner of a wall for a tiny one
            a = np.unwrap(np.arctan2(P[:, 1] - c[1], P[:, 0] - c[0]))
            if abs(a[-1] - a[0]) > math.radians(12):
                arcs.append((c[0], c[1], r, a[0], a[-1]))
                return
    k = int(np.argmax(away))
    k = k if 2 <= k <= len(P) - 3 else len(P) // 2
    pieces(P[:k + 1], lines, arcs, off); pieces(P[k:], lines, arcs, off)


def mended(L, gap, solid=None):
    """Lines that go on in one another across a gap put together, the longest first: a stroke is cut wherever another meets it. solid: filled
    shapes, such as columns, which a line goes on behind."""
    L = np.array(L, float).reshape(-1, 4)
    L = L[np.any(L[:, :2] != L[:, 2:], axis=1)]
    size = np.hypot(L[:, 2] - L[:, 0], L[:, 3] - L[:, 1])
    L, size = L[np.argsort(-size)], np.sort(size)[::-1]
    drift = np.abs(L[:, 2:] - L[:, :2])
    reach = gap if solid is None else max(gap, 15 * MM)
    for i in np.flatnonzero((size < 20) & (drift.min(1) < 4.5) & (drift.max(1) > 2 * drift.min(1)) & (drift.max(1) > 7)):  # so short a line does not say its own direction well
        k = int(drift[i].argmin())
        L[i, [k, k + 2]] = L[i, [k, k + 2]].mean()
    free, out = np.ones(len(L), bool), []
    near = shapely.STRtree(shapely.linestrings(L.reshape(-1, 2, 2)))  # a big sheet has tens of thousands, and each is held against those by it alone
    for i in range(len(L)):
        if not free[i]:
            continue
        free[i] = False
        mine = [i]
        a, z = L[i, :2], L[i, 2:]
        while True:
            u = (z - a) / math.hypot(*(z - a))
            n = np.array([-u[1], u[0]])
            ends = a - reach * u, z + reach * u
            j = np.sort(near.query(shapely.box(*(np.minimum(*ends) - 3), *(np.maximum(*ends) + 3))))
            j = j[free[j]]
            A, Z = L[j, :2] - a, L[j, 2:] - a
            slack = 2.2
            close = (np.abs(A @ n) < slack) & (np.abs(Z @ n) < slack)
            j, A, Z = j[close], A[close], Z[close]
            s, e, far = np.minimum(A @ u, Z @ u), np.maximum(A @ u, Z @ u), math.hypot(*(z - a))
            take = (s < far + gap) & (e > -gap)
            if solid is not None:
                for i_ in np.flatnonzero(~take & (s < far + 15 * MM) & (e > -15 * MM)):
                    p, q = (far, s[i_]) if s[i_] > far else (e[i_], 0)
                    at = np.round(a + np.linspace(p + 6, q - 6, 12)[:, None] * u).astype(int)
                    take[i_] = solid[np.clip(at[:, 1], 0, solid.shape[0] - 1), np.clip(at[:, 0], 0, solid.shape[1] - 1)].all()
            if not take.any():
                break
            free[j[take]] = False
            mine += j[take].tolist()
            P, w = L[mine].reshape(-1, 2), np.repeat(size[mine], 2)
            at = (P * w[:, None]).sum(0) / w.sum()
            u = np.linalg.svd((P - at) * np.sqrt(w)[:, None], full_matrices=False)[2][0]
            t = (P - at) @ u
            a, z = at + u * t.min(), at + u * t.max()
        out.append((*a, *z))
    return np.array(out).reshape(-1, 4)


def dashed(L, on):
    """Which lines are the dashes of a broken line: four or more short ones in a row, most of which touch nothing. Pale dashes get lost, so the gaps may be wide.
    The one face of a thin panel that others meet, as in a row of toilet cubicles, is in pieces too, but has the panel's other face beside it."""
    size = np.hypot(L[:, 2] - L[:, 0], L[:, 3] - L[:, 1])
    short = (size < 9 * MM) & (size > 0.5 * MM)
    U = (L[:, 2:] - L[:, :2]) / size[:, None]
    N = np.c_[-U[:, 1], U[:, 0]]

    def blank(P):
        P = np.round(P).astype(int)
        return on[np.clip(P[:, 1], 0, on.shape[0] - 1), np.clip(P[:, 0], 0, on.shape[1] - 1)] == 0
    free = short.copy()
    for end, way in ((L[:, :2], -1), (L[:, 2:], 1)):
        for ahead, aside in ((8, 0), (7, 4), (7, -4), *((n, m) for n in (-2, 0, 2) for m in (9, -9))):
            free &= blank(end + way * ahead * U + aside * N)

    def faced(k):  # on one side only: a grid line down the middle of a wall has a face on both
        d = L[k, :2]
        off, s = np.stack([(L[:, :2] - d) @ N[k], (L[:, 2:] - d) @ N[k]]), np.sort([(L[:, :2] - d) @ U[k], (L[:, 2:] - d) @ U[k]], axis=0)
        along = (np.abs(off[0] - off[1]) < 2.5) & (np.minimum(s[1], size[k]) - np.maximum(s[0], 0) > 0.8 * size[k])
        by = [np.any(along & (way * off.mean(axis=0) > 3.5) & (way * off.mean(axis=0) < 1.2 * MM)) for way in (1, -1)]
        return by[0] != by[1]
    yes, found = np.zeros(len(L), bool), []
    for i in np.flatnonzero(short & (size > 1.5 * MM)):
        if yes[i]:
            continue
        a, u = L[i, :2], U[i]
        u = np.round(u) if np.abs(u).min() < 0.05 else u
        n = np.array([-u[1], u[0]])
        near = np.flatnonzero((np.abs((L[:, :2] - a) @ n) < 3.5) & (np.abs((L[:, 2:] - a) @ n) < 3.5) & short)
        s = np.sort(np.c_[(L[near, :2] - a) @ u, (L[near, 2:] - a) @ u], axis=1)
        order = np.argsort(s[:, 0])
        near, s = near[order], s[order]
        for run in np.split(near, np.flatnonzero(s[1:, 0] - s[:-1, 1] > 90 * MM) + 1):
            alike = len(run) >= 8 and np.median(size[run]) < 5 * MM and np.mean(np.abs(size[run] / np.median(size[run]) - 1) < 0.25) > 0.7  # what a wall's hatching leaves of one: many, touching it, each as long as the next
            if i in run and len(run) >= 4 and (free[run].mean() > 0.5 or free[run].sum() >= 6 or alike) and np.mean([faced(k) for k in run]) < 0.5:
                yes[run] = True
                found.append((a, n, 1.8 * np.percentile(size[run], 90)))
    for a, n, most in found:  # the same line where it runs on inside a wall, among the wall's hatching
        yes |= (size < most) & (np.abs((L[:, :2] - a) @ n) < 2.5) & (np.abs((L[:, 2:] - a) @ n) < 2.5)
    return yes


def squared(L, reach=8):
    """Lines that are level or upright but for a dot or two made exactly so, and their ends drawn on to the line they stop at: a stroke's
    middle line bends away and ends short where it meets another."""
    L = L.copy()
    D = np.abs(L[:, 2:] - L[:, :2])
    level, plumb = (D[:, 1] <= 3) & (D[:, 0] > 8), (D[:, 0] <= 3) & (D[:, 1] > 8)
    for which, k in ((level, 1), (plumb, 0)):
        L[which, k] = L[which, k + 2] = (L[which, k] + L[which, k + 2]) / 2
    for mine, other, k in ((level, plumb, 0), (plumb, level, 1)):  # k: the way these lines run
        O = L[other]
        if not len(O):
            continue
        lo, hi = np.minimum(O[:, 1 - k], O[:, 3 - k]) - reach, np.maximum(O[:, 1 - k], O[:, 3 - k]) + reach
        for i in np.flatnonzero(mine):
            for e in (k, k + 2):
                far = np.where((lo <= L[i, 1 - k]) & (L[i, 1 - k] <= hi), np.abs(O[:, k] - L[i, e]), 99)
                j = int(np.argmin(far))
                if far[j] <= reach and abs(O[j, k] - L[i, (k + 2) if e == k else k]) > 6:
                    L[i, e] = O[j, k]
    return L


def doubled(L, white):
    """Two lines so close together that their ink runs into one, as the glass of a window does, told apart by the paler middle: two where there was one. Beside the lines, whether each is one of two."""
    import cv2
    out, two, across = [], [], np.arange(-6, 6.01, 0.5)
    for x0, y0, x1, y1 in L:
        long = math.hypot(x1 - x0, y1 - y0) or 1
        if long > 3 * MM:
            u, v = (x1 - x0) / long, (y1 - y0) / long
            t = np.linspace(0.04, 0.96, min(400, int(long)))[None, :]
            X, Y = x0 + (x1 - x0) * t - v * across[:, None], y0 + (y1 - y0) * t + u * across[:, None]
            dark = 255 - cv2.remap(white, X.astype(np.float32), Y.astype(np.float32), cv2.INTER_LINEAR).astype(float)
            dark = np.percentile(dark, 20, axis=1)  # not the middle one: the dashes of a grid line may fill the gap for more than half of the way
            a, b = int(np.argmax(dark[:12])), 13 + int(np.argmax(dark[13:]))
            low = a + int(np.argmin(dark[a:b + 1]))
            if across[b] - across[a] >= 2.5 and dark[low] < 0.85 * min(dark[a], dark[b]) and min(dark[a], dark[b]) > 0.5 * max(dark[a], dark[b]) and 0 < a and b < len(across) - 1:
                out += [(x0 - v * d, y0 + u * d, x1 - v * d, y1 + u * d) for d in (across[a], across[b])]
                two += [True, True]
                continue
        out.append((x0, y0, x1, y1)); two.append(False)
    return np.array(out).reshape(-1, 4), two


def rejoined(arcs):
    """Parts of one circle put together again."""
    out = []
    for x, y, r, a, z in sorted(arcs, key=lambda c: -abs(c[4] - c[3]) * c[2]):
        a, z = min(a, z), max(a, z)
        for o in out:
            if math.hypot(o[0] - x, o[1] - y) < 0.06 * o[2] + 1.5 and abs(o[2] - r) < 0.05 * o[2] + 1.5:
                turn = 2 * math.pi * round(((o[3] + o[4]) - (a + z)) / 4 / math.pi)
                if a + turn < o[4] + 0.35 and z + turn > o[3] - 0.35:
                    o[3], o[4] = min(o[3], a + turn), max(o[4], z + turn)
                    break
        else:
            out.append([x, y, r, a, z])
    return [c if c[4] - c[3] < 2 * math.pi - 0.3 else [*c[:3], 0, 2 * math.pi] for c in out]


def behind(L, solid):
    """Lines that run up to a column drawn on to its far side: a wall goes on behind one, and a door may stand right beyond it."""
    import cv2
    L, caps = L.copy(), []
    boxes = [(x, y, x + w, y + h) for x, y, w, h, n in cv2.connectedComponentsWithStats(solid)[2][1:] if max(w, h) < 12 * MM and n > 0.8 * w * h]
    for x0, y0, x1, y1 in boxes:
        for k, lo, hi, a, z in ((0, x0, x1, y0, y1), (1, y0, y1, x0, x1)):  # k: the way the line runs
            stop = {lo + 4: [], hi - 4: []}
            for i in np.flatnonzero((np.abs(L[:, 1 - k] - L[:, 3 - k]) < 0.5) & (L[:, 1 - k] > a + 3) & (L[:, 1 - k] < z - 3) & (np.abs(L[:, k] - L[:, k + 2]) > 3)):
                e, f = (k, k + 2) if L[i, k] < L[i, k + 2] else (k + 2, k)  # its near end and its far one
                if lo - 5 <= L[i, e] <= hi + 5 < L[i, f]:
                    L[i, e] = lo + 4
                    stop[lo + 4].append(L[i, 1 - k])
                elif lo - 5 <= L[i, f] <= hi + 5 and L[i, e] < lo - 5:
                    L[i, f] = hi - 4
                    stop[hi - 4].append(L[i, 1 - k])
            caps += [(at, min(c), at, max(c)) if k == 0 else (min(c), at, max(c), at) for at, c in stop.items() if len(c) > 1 and max(c) - min(c) > MM]  # both faces of a wall: it may end there, at a door
    return np.array([*L, *caps], float).reshape(-1, 4)


def swung(L, there):
    """The quarter circles that open doors would have drawn, wherever nearly all of one is ink: from the free end of a line round the place where a wall's face meets it.
    Such a swing may be crossed by so much else that no piece of it says it is a circle."""
    out = []
    h, w = there.shape
    for k in (0, 1):  # k: the way the leaf runs
        leaves = L[(np.abs(L[:, 1 - k] - L[:, 3 - k]) < 0.5) & (np.abs(L[:, k] - L[:, k + 2]) > 2.5 * MM) & (np.abs(L[:, k] - L[:, k + 2]) < 36 * MM)]
        faces = L[(np.abs(L[:, k] - L[:, k + 2]) < 0.5) & (np.abs(L[:, 1 - k] - L[:, 3 - k]) > MM)]
        for leaf in leaves:
            c = leaf[1 - k]
            meets = faces[np.minimum(np.abs(faces[:, 1 - k] - c), np.abs(faces[:, 3 - k] - c)) < 5][:, k]
            for tip in (leaf[k], leaf[k + 2]):
                other = leaf[k] + leaf[k + 2] - tip
                for hinge in {float(np.round(v)) for v in meets if min(tip, other) - 5 < v < max(tip, other) + 5 and 2.5 * MM < abs(v - tip) < 28 * MM}:
                    best = (0, None)
                    for at, r in ((at, abs(tip - at) - less) for at in (hinge - 2, hinge, hinge + 2) for less in (0, 3, 6)):  # less: a line that crosses just past the tip has drawn it on
                        middle = (at, c) if k == 0 else (c, at)
                        start = (0 if tip > at else math.pi) if k == 0 else (math.pi / 2 if tip > at else -math.pi / 2)
                        for way in (1, -1):
                            t = start + way * np.linspace(0.06, math.pi / 2 - 0.06, max(12, int(r)))
                            x, y = np.round(middle[0] + r * np.cos(t)).astype(int), np.round(middle[1] + r * np.sin(t)).astype(int)
                            if x.min() < 0 or y.min() < 0 or x.max() >= w or y.max() >= h:
                                continue
                            best = max(best, (float(there[y, x].mean()), (*middle, r, *sorted((start, start + way * math.pi / 2)))), key=lambda b: b[0])
                    if best[0] > 0.9:
                        out.append(best[1])
    return out


def grown(L, arcs, thin, solid):
    """A door's swing followed along its own circle as far as there is ink, to a quarter turn at most, and what was taken for straight there given back to it: it
    starts out along the end of a wall, and may cross other lines."""
    ink_, out = np.pad(thin, 2), []
    ink_ = np.maximum.reduce([ink_[i:i + thin.shape[0], j:j + thin.shape[1]] for i in (1, 2, 3) for j in (1, 2, 3)]) | (solid > 0)
    wide = np.pad(ink_, 1)
    sure = swung(L, np.maximum.reduce([wide[i:i + thin.shape[0], j:j + thin.shape[1]] for i in range(3) for j in range(3)]))
    L = [tuple(l) for l in L]
    for x, y, r, a, z in [*sure, *sorted(arcs, key=lambda c: (c[3] - c[4]) * c[2])]:
        if not 2.5 * MM < r < 40 * MM or not math.radians(25) < z - a < math.pi / 2 + 0.01:
            out.append([x, y, r, a, z])
            continue
        ends = [a, z]
        for i, way in ((0, -1), (1, 1)):
            blank, at = 0, ends[i]
            while blank < 4 and abs(at - ends[1 - i]) < math.pi / 2:
                at += way / r
                px, py = round(x + r * math.cos(at)), round(y + r * math.sin(at))
                if 0 <= py < thin.shape[0] and 0 <= px < thin.shape[1] and ink_[py, px]:
                    blank, ends[i] = 0, at
                else:
                    blank += 1
        a, z = ends
        t = np.linspace(a, z, 20)
        same = lambda o: (np.abs(np.hypot(x + r * np.cos(t) - o[0], y + r * np.sin(t) - o[1]) - o[2]) < 3) & ((np.arctan2(y + r * np.sin(t) - o[1], x + r * np.cos(t) - o[0]) - o[3] + 0.1) % (2 * math.pi) < o[4] - o[3] + 0.2)
        if any(same(o).mean() > 0.7 for o in out):
            continue  # the rest of one that is there already
        out.append([x, y, r, a, z])
        on_it = lambda p: abs(math.dist(p, (x, y)) - r) < 2.5 and (math.atan2(p[1] - y, p[0] - x) - a + 3 / r) % (2 * math.pi) < z - a + 6 / r
        kept = []
        for l in L:
            p, q = l[:2], l[2:]
            if on_it(p) and on_it(q) and on_it(((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)):
                continue
            for p, q in ((p, q), (q, p)):
                if on_it(p) and not on_it(q):
                    long = math.dist(p, q)
                    e = min(((x + r * math.cos(k), y + r * math.sin(k)) for k in (a, z)), key=lambda e: math.dist(e, p))
                    s = ((e[0] - p[0]) * (q[0] - p[0]) + (e[1] - p[1]) * (q[1] - p[1])) / long
                    if 4 < s < long and abs((e[0] - p[0]) * (q[1] - p[1]) - (e[1] - p[1]) * (q[0] - p[0])) / long < 3:
                        l = (p[0] + (q[0] - p[0]) * s / long, p[1] + (q[1] - p[1]) * s / long, *q)
                        break
            kept.append(l)
        L = kept
    return np.array(L, float).reshape(-1, 4), out


def capped(L, white, on):
    """The ends of pale walls: where two lines side by side stop together, the short pale one across them is looked for where it must be. On its own it is too short to stand out."""
    free = np.pad(on, 1)
    free = (np.maximum.reduce([free[i:i + on.shape[0], j:j + on.shape[1]] for i in range(3) for j in range(3)]) == 0)
    out = []
    for k in (0, 1):  # k: the way the two lines run
        lines = [(l[1 - k], *sorted((l[k], l[k + 2]))) for l in L if abs(l[1 - k] - l[3 - k]) < 0.5]
        across = [(l[k], *sorted((l[1 - k], l[3 - k]))) for l in L if abs(l[k] - l[k + 2]) < 0.5]
        ends = sorted((c, e, way) for c, lo, hi in lines for e, way in ((lo, -1), (hi, 1)))
        for i, (c, e, way) in enumerate(ends):
            for d, f, other in ends[i + 1:]:
                if d - c > 8 * MM:
                    break
                if d - c < MM or other != way or abs(e - f) > 5 or any(abs(x - e) < 6 and min(hi, d) - max(lo, c) > 0.7 * (d - c) for x, lo, hi in across):
                    continue
                run, at = np.arange(round(c) + 3, round(d) - 2), np.arange(round(min(e, f)) - 3, round(max(e, f)) + 4)
                if not len(run) or at[0] < 7 or run[0] < 0 or at[-1] + 7 >= white.shape[1 - k] or run[-1] >= white.shape[k]:
                    continue

                def shade(x):
                    where = (run, np.full(len(run), x)) if k == 0 else (np.full(len(run), x), run)
                    open_ = free[where]
                    return white[where][open_].mean() if open_.mean() >= 0.35 else None
                best = max(((min(p, q) - m, x) for x in at if None not in (m := shade(x), p := shade(x - 5), q := shade(x + 5))), default=(0, 0))
                if best[0] > 0.6 * PALE:
                    out.append((best[1], c, best[1], d) if k == 0 else (c, best[1], d, best[1]))
    return np.array([*map(tuple, L), *out], float).reshape(-1, 4)


def cut(L, two):
    """The two faces of a short piece of wall cut at the sides of its window, where the wall as it was drawn stops. In one line with the window they would be as
    long as it is, and its one pane, halfway between them, would pass for a third line that parts them. So would the bit of the pane that a dash of a grid line drew on into the wall."""
    at, panes = {}, {}
    level, plumb = np.abs(L[:, 1] - L[:, 3]) < 0.5, np.abs(L[:, 0] - L[:, 2]) < 0.5
    size = np.maximum(np.abs(L[:, 2] - L[:, 0]), np.abs(L[:, 3] - L[:, 1]))
    for k, across, along in ((0, plumb, level), (1, level, plumb)):  # k: the way the wall runs
        F, J = np.flatnonzero(along & (size > 2 * MM)), np.flatnonzero(across & (size > MM) & (size < 12 * MM))
        lo, hi, off = np.minimum(L[F, k], L[F, k + 2]), np.maximum(L[F, k], L[F, k + 2]), L[F, 1 - k]
        a, z = np.minimum(L[J, 1 - k], L[J, 3 - k]), np.maximum(L[J, 1 - k], L[J, 3 - k])
        for pane, s, e, c in zip(F, lo, hi, off):
            if two[pane]:  # glass drawn as two lines is no such third one
                continue
            mine = J[(L[J, k] > s - 5) & (L[J, k] < e + 5) & (a < c - 3) & (z > c + 3)]
            if len(mine) < 2:
                continue
            i, j = mine[np.argmin(L[mine, k])], mine[np.argmax(L[mine, k])]  # a dash of a grid line may have drawn the pane on past them
            long, s, e = e - s, L[i, k], L[j, k]
            if e - s > max(2 * MM, 0.6 * long):
                ends = [(min(L[v, 1 - k], L[v, 3 - k]), max(L[v, 1 - k], L[v, 3 - k])) for v in (i, j)]
                wide = min(ends[0][0], ends[1][0]), max(ends[0][1], ends[1][1])  # one side may have lost its end to a fold in the paper
                if max(abs(ends[0][0] - ends[1][0]), abs(ends[0][1] - ends[1][1])) > 0.3 * (wide[1] - wide[0]):
                    continue
                faces = [F[(np.abs(off - x) < 2.5) & (lo < s + 5) & (hi > e - 5) & (hi - lo > e - s + 8)] for x in wide]
                if len(faces[0]) and len(faces[1]) and e - s > 0.5 * min(size[f] for v in faces for f in v):
                    for f in (*faces[0], *faces[1]):
                        at.setdefault(int(f), set()).update((float(L[i, k]), float(L[j, k])))
                    panes[int(pane)] = float(s), float(e)
    out, twos = [], []
    for i, l in enumerate(L):
        k = 0 if level[i] else 1
        s, e = panes.get(i) or sorted((l[k], l[k + 2]))
        stops = [s, *sorted(v for v in at.get(i, ()) if s + 4 < v < e - 4), e]
        parts = [(a, l[1], b, l[1]) if k == 0 else (l[0], a, l[0], b) for a, b in zip(stops, stops[1:])] if len(stops) > 2 or i in panes else [tuple(l)]
        out += parts
        twos += [two[i]] * len(parts)
    return np.array(out, float).reshape(-1, 4), twos


def parted(L, arcs):
    """A door's open leaf goes on in the end of the wall it hangs on, one line as the ink has it: cut at the hinge into the two that were drawn, and at its tip when it runs on there too."""
    out = []
    L, C = np.asarray(L, float).reshape(-1, 4), np.array([c[:2] for c in arcs], float).reshape(-1, 2)
    U = (L[:, 2:] - L[:, :2]) / np.maximum(np.hypot(L[:, 2] - L[:, 0], L[:, 3] - L[:, 1]), 1e-9)[:, None]
    for l, u in zip(L, U):
        p, q = l[:2], l[2:]
        for x, y, r, a, z, *_ in [arcs[k] for k in np.flatnonzero(np.abs((C[:, 1] - l[1]) * u[0] - (C[:, 0] - l[0]) * u[1]) < 5.01)]:  # those whose hinge it runs through
            if z - a < 1 or r < 2.5 * MM:
                continue
            c, near = np.array([x, y]), max(4, 0.05 * r)
            tips = [np.array([x + r * math.cos(k), y + r * math.sin(k)]) for k in (a, z)]
            long = math.dist(p, q)
            u = (q - p) / long
            aside = lambda v: abs((v - p) @ (-u[1], u[0]))
            tip = min(tips, key=aside)
            if aside(c) > 5 or aside(tip) > max(5, 0.2 * r) or abs(abs((tip - c) @ u) - r) > near:
                continue
            if (tip - c) @ u > 0:  # from the tip to the hinge and on
                p, q, u = q, p, -u
            s, e = (tip - p) @ u, (c - p) @ u
            if s < -near or e > long - 4 or s > 0.8 * r or long - e > 0.8 * r:
                continue
            meets = [v for m in L if abs((m[2:] - m[:2]) @ u) < 0.1 * math.dist(m[:2], m[2:]) for v in [(m[:2] - p) @ u]
                     if abs(v - e) < 7 and min(math.dist(p + v * u, w) for w in (m[:2], m[2:])) < 5]
            stops = [0, *([s] if s > near else []), min(meets, key=lambda v: abs(v - e), default=e), long]
            out += [(*(p + v * u), *(p + w * u)) for v, w in zip(stops, stops[1:])]
            break
        else:
            out.append(tuple(l))
    return np.array(out).reshape(-1, 4)


def evened(L):
    """Each line as thick as the others it is in one line with, by length: a wall's face is broken where another wall meets it, and one of its pieces may come out thinner in a scan."""
    A = np.array([l[:4] for l in L])
    size, wide = np.hypot(A[:, 2] - A[:, 0], A[:, 3] - A[:, 1]), np.array([l[4] for l in L])
    out = wide.copy()
    for k in (0, 1):  # level lines, then plumb ones
        on = np.flatnonzero((np.abs(A[:, 1 - k] - A[:, 3 - k]) < 0.5) & (size > 2 * MM))
        lo, hi, off = np.minimum(A[on, k], A[on, k + 2]), np.maximum(A[on, k], A[on, k + 2]), A[on, 1 - k]
        for i in range(len(on)):
            near = np.flatnonzero((np.abs(off - off[i]) < 2.5) & (lo < hi[i] + 8 * MM) & (hi > lo[i] - 8 * MM))
            near = on[near[np.argsort(wide[on[near]])]]
            out[on[i]] = max(wide[on[i]], wide[near[np.searchsorted(np.cumsum(size[near]), size[near].sum() / 2)]])
    return [(*l[:4], float(w)) for l, w in zip(L, out)]


def hatching(L, shape):
    """Where a page is hatched, as a picture: the ground between lines that run aslant beside each other, a few millimetres apart. They end on the faces of
    the wall they are drawn in, so that the ground between them is the wall. Three in a row at least, or it is a stair or a letter."""
    import cv2
    out = np.zeros(shape, np.uint8)
    L = np.asarray(L, float).reshape(-1, 5)[:, :4] if len(L) else np.zeros((0, 4))
    L = np.where((L[:, 3] < L[:, 1])[:, None], L[:, [2, 3, 0, 1]], L)  # all run down the page
    long = np.hypot(L[:, 2] - L[:, 0], L[:, 3] - L[:, 1])
    way = np.degrees(np.arctan2(L[:, 3] - L[:, 1], L[:, 2] - L[:, 0]))
    slant = (abs((way + 45) % 90 - 45) > 20) & (long > 1.5 * MM)
    L, long, way = L[slant], long[slant], way[slant]
    if len(L) < 3:
        return out
    mid, u = (L[:, :2] + L[:, 2:]) / 2, np.c_[L[:, 2] - L[:, 0], L[:, 3] - L[:, 1]] / long[:, None]
    links = []
    for i in range(len(L)):
        d = mid - mid[i]
        off, along = d[:, 0] * -u[i, 1] + d[:, 1] * u[i, 0], d @ u[i]
        shared = np.minimum(long[i] / 2, along + long / 2) - np.maximum(-long[i] / 2, along - long / 2)
        near = np.flatnonzero((abs(way - way[i]) < 7) & (off > 0.5 * MM) & (off < 4 * MM) & (shared > 0.25 * np.minimum(long[i], long)))
        if len(near):
            links.append((i, int(near[np.argmin(off[near])])))
    count = np.bincount(np.array(links).ravel(), minlength=len(L)) if links else np.zeros(len(L))
    for i, j in links:
        if max(count[i], count[j]) >= 2:
            cv2.fillPoly(out, [np.round([L[i, :2], L[i, 2:], L[j, 2:], L[j, :2]]).astype(np.int32)], 1)
    return cv2.morphologyEx(out, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))


def traced(white, on, words):
    """The ink of a page as (lines, arcs, edges of filled shapes, the shapes): x0, y0, x1, y1, width and x, y, radius, from, to, width, all in dots.
    A shape is its corners and what it is: Solid ink or a Hole in it, Hatched ground or what is Clear in that."""
    import cv2
    on = on.copy()
    n, label, box, _ = cv2.connectedComponentsWithStats(on, connectivity=8)
    letters = np.zeros(n, bool)
    for l, t, r, b in words:  # the letters go, and a line that runs through between them stays
        near = np.unique(label[max(0, int(t) - 1):int(b) + 2, max(0, int(l) - 1):int(r) + 2])
        x, y, w, h = box[near, :4].T
        letters[near[(x >= l - 4) & (y >= t - 4) & (x + w <= r + 5) & (y + h <= b + 5)]] = True
    letters[0] = False
    on[letters[label]] = 0
    k = int(SOLID) | 1
    solid = cv2.morphologyEx(on, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    faint = pale(white, on)
    edges, full = [], solid
    for ring_ in cv2.findContours(solid, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)[0]:
        q = cv2.approxPolyDP(ring_, 1.8, True).reshape(-1, 2).astype(float)
        if len(q) >= 3:
            edges += [(*a, *b) for a, b in zip(q, np.roll(q, -1, 0)) if math.dist(a, b) > MM]
    solid = cv2.dilate(solid, np.ones((9, 9), np.uint8))
    on[solid > 0] = faint[solid > 0] = 0
    lines, arcs, thin = [], [], thinned(on)
    if not faint.any():
        shorn(thin, white)
    for one in (thin, thinned(faint)) if faint.any() else (thin,):  # each by itself: a bit of a pale line beside a door's swing would break it in two
        for P in chains(one):
            pieces(P, lines, arcs)
    dark_ink, on = on, on | faint
    lines = mended(lines, 16 if faint.any() else 10, solid)  # a pale line is not seen near ink, so it ends further from what it meets
    lines = lines[np.hypot(lines[:, 2] - lines[:, 0], lines[:, 3] - lines[:, 1]) > 0.5 * MM]
    lines = lines[~dashed(lines, on)]  # grid lines and hidden edges: nothing is measured from them, and inside a wall they would pass for its hatching

    lines, arcs = grown(squared(lines, 16 if faint.any() else 8), [c for c in rejoined(arcs) if c[2] > 0.8 * MM], thin, solid)
    lines = parted(behind(lines, solid), arcs)
    lines, two = cut(*doubled(capped(lines, white, dark_ink) if faint.any() else lines, white))
    dark = np.clip(1 - white / 255 - 0.06, 0, None)

    def width(x, y, nx, ny):  # all the ink across the stroke, from some places along it, most of which a wall takes up even where windows break it: that stays the same however blurred it is
        d = np.arange(-4, 5)[:, None]
        q = np.clip(np.round(y + ny * d).astype(int), 0, on.shape[0] - 1), np.clip(np.round(x + nx * d).astype(int), 0, on.shape[1] - 1)
        return max(0.4, float(np.percentile(dark[q].sum(0), 75)))
    t = np.linspace(0.05, 0.95, 15)

    def of_line(x0, y0, x1, y1):
        long = math.hypot(x1 - x0, y1 - y0) or 1
        return width(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, (y0 - y1) / long, (x1 - x0) / long)

    def of_arc(x, y, r, a, z):
        c, k = np.cos(a + (z - a) * t), np.sin(a + (z - a) * t)
        return width(x + r * c, y + r * k, c, k)
    if faint.any():  # each layer in its own colour: how dark a line is says nothing of how thick it was drawn
        of_line = of_arc = lambda *_: 2.0
    lines = [(*l, of_line(*l) / (2 if b else 1)) for l, b in zip(lines, two)]  # what lies across one of two is the ink of both
    lines = evened(lines) if lines else lines
    arcs = [(*c, of_arc(*c)) for c in arcs]
    return lines, arcs, mended(edges, 3) if edges else [], filled(full, 'Solid', 'Hole') + filled(hatching(lines, full.shape), 'Hatched', 'Clear')


def filled(solid, ink_, hole):
    """The shapes of what is filled in: [(corners, the name for it, or for a hole in another)]."""
    import cv2
    rings, inside = cv2.findContours(solid, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    shapes = [(cv2.approxPolyDP(r, 1.8, True).reshape(-1, 2).astype(float), ink_ if inside[0][i][3] < 0 else hole) for i, r in enumerate(rings)]
    return [q for q in shapes if len(q[0]) >= 3 and cv2.contourArea(q[0].astype(np.float32)) > MM * MM]


def redraw(source, out, note=lambda i, words, lines, turned: None):
    """Write `out`: the scan `source` straightened, with its lines and its words in it. Gives the words found on each page."""
    import pypdfium2 as pdfium
    from PIL import Image
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    import see_text
    doc, buf, told = pdfium.PdfDocument(source), io.BytesIO(), []
    c, k = canvas.Canvas(buf), 72 / DPI
    for i in range(len(doc)):
        page = doc[i]
        scale = min(DPI / 72, see_text.MOST / max(page.get_size()))
        grey = np.asarray(page.render(scale=scale).to_pil().convert('RGB')).min(axis=2)  # a pale colour is dark in one of its three parts
        page.close()
        grey, turned = straight(grey)
        white = flat(grey)
        on = ink(white)
        look = lambda: see_text.words_in(Image.fromarray(clean(white, on)), scale)
        words = look()
        if sum(w['up'] for w in words) > 0.5 * len(words) > 2:  # it lay on its side
            grey, white, on = (np.ascontiguousarray(np.rot90(v, 3)) for v in (grey, white, on))
            words = look()
        if see_text.upside_down(Image.fromarray(clean(white, on)), words):
            grey, white, on = (np.ascontiguousarray(v[::-1, ::-1]) for v in (grey, white, on))
            words = look()
        lines, arcs, edges, shapes = traced(white, on, [(w['l'], w['t'], w['r'], w['b']) for w in words])
        h, w = grey.shape
        k = 1 / scale
        c.setPageSize((w * k, h * k))
        up = lambda y: (h - y) * k
        c.setStrokeGray(0)
        for x0, y0, x1, y1, wide in [*lines, *((*e, 0.7 / k) for e in edges)]:
            c.setLineWidth(wide * k); c.line((x0 + 0.5) * k, up(y0 + 0.5), (x1 + 0.5) * k, up(y1 + 0.5))
        for x, y, r, a, z, wide in arcs:
            c.setLineWidth(wide * k); x += 0.5; y += 0.5
            c.arc((x - r) * k, up(y + r), (x + r) * k, up(y - r), -math.degrees(z), math.degrees(z - a))
        for q, name in shapes:  # what is filled in: walls are, on many a drawing made by hand (read_lines.solids)
            path = c.beginPath()
            for j, (x, y) in enumerate(q):
                (path.lineTo if j else path.moveTo)((x + 0.5) * k, up(y + 0.5))
            path.close()
            c._code.append(f'/{name} BMC'); c.drawPath(path, stroke=0, fill=1); c._code.append('EMC')
        c._code.append('/Scan BMC'); c.drawImage(ImageReader(Image.fromarray(grey)), 0, 0, w * k, h * k); c._code.append('EMC')
        c.showPage()
        told.append((words, scale))
        note(i, len(words), len(lines) + len(arcs) + len(edges), turned)
    c.save()
    doc.close()
    return see_text.add_text(buf.getvalue(), out, told=told)
