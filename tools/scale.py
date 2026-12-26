"""The scale of a floor plan, from the dimensions written on it (used by tools/read_drawing.py).

Two ways, each on its own: a number centred between two neighbouring grid lines, and a number on a dimension line, whose two
ends say what it measures, be it walls, openings or grid lines. Numbers are read in millimetres, centimetres, metres, or feet and inches.
"""
import re
import statistics

import pdf_walls

NUMBER = re.compile(r'\d{3,}|\d{1,3}(,\d{3})+|\d+\.\d+')  # a grid bay is 500 (cm), 5000 or 5,000 (mm) or 5.00 (m); lone digits are tags
# 12'-6", 12' 6 1/2", 12'-6½", 12', 12'-0", 6 1/2" with whatever marks the program writes for ' and "
FEET = re.compile(r"""(?:(\d{1,3})')?-?(?:(\d{1,2})(?=["\-]|$)|(\d{1,2})-(\d{1,2})/(\d{1,2})|(\d{1,2})/(\d{1,2}))?"?""")
SAME = 1.012  # two dimensions agree on the scale when they are no further apart than this


def centre(w):
    return (w['x0'] + w['x1']) / 2, (w['top'] + w['bottom']) / 2


def feet(text):
    """A length in feet and inches as metres, or None when it is not one: it has to say ' or "."""
    s = re.sub(r"''|[\u2033\u201d\u201c\u02ba]", '"', text)
    s = re.sub(r'[\u2032\u2019\u2018\u02b9\u00b4`]', "'", s)
    for sign, part in (('\u00bd', '1/2'), ('\u00bc', '1/4'), ('\u00be', '3/4'), ('\u215b', '1/8'), ('\u215c', '3/8'), ('\u215d', '5/8'), ('\u215e', '7/8')):
        s = s.replace(sign, f' {part}')
    s = re.sub(r'\s*(-|\s)\s*', '-', s.strip())  # 12' - 6 1/2" and 12'-6-1/2" are one
    s = re.sub(r"-(?=\"|$)", '', s)
    m = FEET.fullmatch(s)
    if not m or not re.search(r'[\'"]', s) or not any(m.groups()):
        return None
    ft, whole, inch, a, b, c, d = (int(g) if g else None for g in m.groups())
    if ('"' not in s and any(v is not None for v in (whole, inch, c))) and ft is None:
        return None
    if any(v == 0 for v in (b, d)):
        return None
    inches = (whole or 0) + (inch or 0) + (a / b if b else 0) + (c / d if d else 0)
    if ft is not None and inches >= 12:
        return None
    return ((ft or 0) * 12 + inches) * 0.0254


def lengths(words):
    """Every upright word that is a length: [(word, number, metres)]. metres is None for a plain number, whose unit is not written.
    Feet and inches come as up to five words on one line (12' - 6 1/2"), given back as one."""
    up = sorted((w for w in words if w['upright']), key=lambda w: (round(w['top']), w['x0']))
    out, used = [], set()
    if any(re.search('[\'"\u2032\u2033\u2019\u201d]', w['text']) for w in up):
        for i, w in enumerate(up):
            if i in used or not re.match(r'\d', w['text']):
                continue
            row, best = [i], None
            for j in range(i, min(i + 40, len(up))):
                v, end = up[j], up[row[-1]]
                if j != i:
                    if j in used or abs(v['top'] - w['top']) > 0.4 * w['size'] or not -0.3 * w['size'] < v['x0'] - end['x1'] < 0.9 * w['size']:
                        continue
                    row.append(j)
                if len(row) > 5:
                    break
                m = feet(' '.join(up[k]['text'] for k in row))
                if m:
                    best = m, list(row)
            if best:
                m, row = best
                used.update(row)
                out.append(({**w, 'x1': up[row[-1]]['x1'], 'bottom': max(up[k]['bottom'] for k in row), 'text': ' '.join(up[k]['text'] for k in row)}, m, m))
    for i, w in enumerate(up):
        if i not in used and NUMBER.fullmatch(w['text']):
            v = float(w['text'].replace(',', ''))
            if v > 0:
                out.append((w, v, None))
    return out


def settle(found, least):
    """(points per metre, how many dimensions say so, the unit) from [(points, number, metres or None)], or None.
    The largest group that agrees and is believable wins; `least` is the shortest typical length that is."""
    for said in (True, False):  # a length with its unit written beside it says more than a bare number
        ratios = sorted((v / gap, v, gap) for gap, v, m in found if (m is not None) == said)
        groups = []
        for r in ratios:
            if groups and r[0] <= groups[-1][0][0] * SAME:
                groups[-1].append(r)
            else:
                groups.append([r])
        for g in sorted(groups, key=len, reverse=True):
            r, bay = statistics.median(x[0] for x in g), statistics.median(x[1] for x in g)
            for unit in (1,) if said else (1000, 100, 1):  # mm, cm, m: the one that makes it a believable length
                if least <= bay / unit <= 15:
                    return unit / r, len(g), 'feet and inches' if said else {1000: 'mm', 100: 'cm', 1: 'm'}[unit]
    return None


def by_grid(words, gx):
    """The scale from the numbers written centred between neighbouring vertical grid lines, or why there is none."""
    nums, xs, found = lengths(words), sorted(gx.values()), []
    for a, b in zip(xs, xs[1:]):
        for w, v, m in nums:
            if abs(centre(w)[0] - (a + b) / 2) <= max(4, 0.06 * (b - a)):
                found.append((b - a, v, m))
    if not found:
        return None, 'no dimension written between the grid lines, so the scale cannot be measured'
    return settle(found, 1.5), 'no dimension between the grid lines reads as a grid bay of 1.5 to 15 m'


def by_lines(page, box, words):
    """The scale from numbers standing over the middle of their own dimension line, or None.
    What crosses the line, or where it ends, is where the dimension stops; the nearest on each side have to be equally far."""
    nums = lengths(words)
    if not nums:
        return None
    flat, cross = {}, []
    for (ax, ay), (bx, by), *_ in pdf_walls.strokes(page, box, 0, 0, 1, colours=lambda c: True):
        if abs(ay - by) < 0.3:
            flat.setdefault(round(-ay), []).append((min(ax, bx), max(ax, bx), -(ay + by) / 2))
        elif abs(by - ay) < 40 or abs(ax - bx) < 0.3:  # a tick, or the line that leads from the wall
            cross.append((ax, -ay, bx, -by))
    cross.sort(key=lambda s: min(s[0], s[2]))
    found = []
    for w, v, m in nums:
        cx, cy = centre(w)
        rows = {round(y, 1) for k in range(int(cy) - 1, int(w['bottom'] + 1.2 * w['size']) + 2) for x0, x1, y in flat.get(k, []) if x0 - 2 < cx < x1 + 2 or abs(x0 - w['x1']) < w['size'] or abs(x1 - w['x0']) < w['size']}
        for y in rows:
            tips = [e for k in (-1, 0, 1) for x0, x1, h in flat.get(round(y) + k, []) if abs(h - y) < 0.4 for e in (x0, x1)]
            hits = [(abs(ax - bx) >= 0.3, ax + (bx - ax) * (y - ay) / (by - ay)) for ax, ay, bx, by in cross if min(ay, by) - 0.5 <= y <= max(ay, by) + 0.5]
            half = (w['x1'] - w['x0']) / 2
            # a line broken for its number ends beside it too: the first pair that is equally far, past that
            # ticks say it best, then where the line ends; of what merely crosses it, a line of plaster may come before the wall
            pair = None
            for ends in ([x for slant, x in hits if slant], tips, [x for _, x in hits]):
                left, right = sorted(cx - e for e in ends if cx - e > half + 0.6 * w['size']), sorted(e - cx for e in ends if e - cx > half)
                pair = pair or next(((l, r) for l in left for r in right if abs(l - r) <= max(1, 0.02 * (l + r))), None)
            if pair:
                found.append((sum(pair), v, m))
                break
    got = settle(found, 1)
    return got if got and got[1] >= 3 and got[1] * 2 >= len(found) else None
