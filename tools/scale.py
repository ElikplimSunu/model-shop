"""The scale of a floor plan, from the dimensions written on it (used by tools/read_drawing.py).

Three ways, each on its own: a number centred between two neighbouring grid lines, a number on a dimension line, whose two
ends say what it measures, be it walls, openings or grid lines, and the scale bar in the corner of the sheet, which stays true however large
the sheet is printed. Numbers are read in millimetres, centimetres, metres, or feet and inches.
Where a plan has none of them, there is the scale written under it, which is right only as long as the sheet was never printed at another size.
"""
import re
import statistics

import numpy as np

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


HAND = re.compile(r"""\D?(\d{1,3})\s?[^\dA-Za-z\s/]{1,3}\s?(\d{1,2})(?:[\s-]*(?:(\d)/([248]|16)|(%)))?[^\dA-Za-z]{0,2}""")


def hand(text):
    """A length in feet and inches whose marks were misread, as metres, or None: 13'-10" lettered by hand comes as 13-10, 13: 10 or 13°. 10#.
    A percent sign is a fraction that was not made out, taken for a half. Good only for asking whether it agrees with a scale that is known."""
    m = HAND.fullmatch(re.sub(r'\s+', ' ', text.strip()))
    if not m or int(m.group(2)) >= 12:
        return None
    ft, inch, a, b, lost = m.groups()
    return (int(ft) * 12 + int(inch) + (int(a) / int(b) if b else 0.5 if lost else 0)) * 0.0254


def lengths(words, loose=False):
    """Every upright word that is a length: [(word, number, metres)]. metres is None for a plain number, whose unit is not written.
    Feet and inches come as up to five words on one line (12' - 6 1/2"), given back as one. `loose`: also what `hand` makes out."""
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
    if loose:
        for i, w in enumerate(up):
            if i not in used and (m := hand(w['text'])):
                used.add(i)
                out.append((w, m, m))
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
    """The scale from numbers standing over the middle of their own dimension line, or None."""
    found = [(x1 - x0, v, m) for x0, x1, _, v, m, _ in measured(page, box, words)]
    got = settle(found, 1)
    return got if got and got[1] >= 3 and got[1] * 2 >= len(found) else None


def measured(page, box, words, every=False, loose=False):
    """Every number standing over the middle of its own dimension line: [(left end, right end, height of the line, number, metres or None, text)].
    What crosses the line, or where it ends, is where the dimension stops; the nearest on each side have to be equally far.
    every: all the pairs of ends that are equally far, for by_sums to choose from. loose: numbers with misread marks too."""
    nums = lengths(words, loose)
    if not nums:
        return []
    flat, cross = {}, []
    for (ax, ay), (bx, by), *_ in pdf_walls.strokes(page, box, 0, 0, 1, colours=lambda c: True):
        if abs(ay - by) < 0.3:
            flat.setdefault(round(-ay), []).append((min(ax, bx), max(ax, bx), -(ay + by) / 2))
        elif abs(by - ay) < 40 or abs(ax - bx) < 0.3:  # a tick, or the line that leads from the wall
            cross.append((ax, -ay, bx, -by))
    cross.sort(key=lambda s: min(s[0], s[2]))
    C = np.array(cross or [(0, 1, 0, 1)], float).T
    low, high, slant = np.minimum(C[1], C[3]) - 0.5, np.maximum(C[1], C[3]) + 0.5, np.abs(C[0] - C[2]) >= 0.3
    found = []
    for w, v, m in nums:
        cx, cy = centre(w)
        rows = {round(y, 1) for k in range(int(cy) - 1, int(w['bottom'] + 1.2 * w['size']) + 2) for x0, x1, y in flat.get(k, []) if x0 - 2 < cx < x1 + 2 or abs(x0 - w['x1']) < w['size'] or abs(x1 - w['x0']) < w['size']}
        pairs = set()
        for y in rows:
            tips = [e for k in (-1, 0, 1) for x0, x1, h in flat.get(round(y) + k, []) if abs(h - y) < 0.4 for e in (x0, x1)]
            on = (low <= y) & (y <= high)
            ax, ay, bx, by = C[:, on]
            hits = ax + (bx - ax) * (y - ay) / (by - ay)
            half = (w['x1'] - w['x0']) / 2
            # a line broken for its number ends beside it too: the first pair that is equally far, past that
            # ticks say it best, then where the line ends; of what merely crosses it, a line of plaster may come before the wall
            pair = None
            for ends in (hits[slant[on]].tolist(), tips, hits.tolist()):
                left, right = sorted(cx - e for e in ends if cx - e > half + 0.6 * w['size']), sorted(e - cx for e in ends if e - cx > half)
                if every:
                    pairs |= {(round(l), round(r), l, r) for l in left for r in right if abs(l - r) <= max(1, 0.01 * (l + r))}
                    continue
                pair = pair or next(((l, r) for l in left for r in right if abs(l - r) <= max(1, 0.02 * (l + r))), None)
            if pair:
                found.append((cx - pair[0], cx + pair[1], y, v, m, w['text']))
                break
        found += [(cx - l, cx + r, cy, v, m, w['text']) for l, r in {q[:2]: q[2:] for q in pairs}.values()]
    return found


def by_sums(page, box, words):
    """The scale of a plan whose dimension lines are crossed by too much for by_lines: ((points per metre, how many numbers say so, unit), a row that
    adds up), or None. Each number is tried with every pair of ends it stands midway between; at the true scale the numbers fit together, so that
    many agree and a row of them comes to its total. Neither alone is taken for proof."""
    spans, groups = [s for s in measured(page, box, words, every=True) if s[1] - s[0] > 1], []
    for said in (True, False):
        own = sorted(((s[1] - s[0]) / s[3], s) for s in spans if (s[4] is not None) == said)
        while own:  # the largest group that agrees, then the largest of the rest
            ratios, start, best = [r for r, _ in own], 0, None
            here, words_in = {}, 0
            for end, (r, s) in enumerate(own):
                k = (s[2], s[5], round(s[0] + s[1]))
                here[k] = here.get(k, 0) + 1
                while r > ratios[start] * SAME:
                    o = own[start][1]
                    q = (o[2], o[5], round(o[0] + o[1]))
                    here[q] -= 1
                    if not here[q]:
                        del here[q]
                    start += 1
                if not best or len(here) > best[0]:
                    best = len(here), start, end + 1
            n, a, b = best
            if n < 6 or len(groups) > 40:
                break
            groups.append((n, said, [s for _, s in own[a:b]]))
            own = own[:a] + own[b:]
    for n, said, group in sorted(groups, key=lambda g: -g[0]):
        if len({s[3] for s in group}) < 3:  # one number over and over fits any scale
            continue
        r, most = statistics.median((s[1] - s[0]) / s[3] for s in group), max(s[3] for s in group)
        for unit in (1,) if said else (1000, 100, 1):
            if 3 <= most / unit <= 300:
                sums, ppm = added([s for s in group if s[1] - s[0] > 0.25 * (box[2] - box[0])], lengths(words), r * unit, 3)  # two small numbers and their sum come by chance
                if sums:
                    return (ppm, n, 'feet and inches' if said else {1000: 'mm', 100: 'cm', 1: 'm'}[unit]), sums
                break
    return None


UNIT = {0.3048: re.compile(r"\bfee|fe?et\b|foot|\bft\b|\d ?f[a-z]?\b|\d'", re.I), 1: re.compile(r'met(er|re)|metric|\bm(ts|trs?)?\b|\d ?m(ts|trs?)?\b', re.I)}
TICK = re.compile(r"[,.]?([\dOoIl]{1,3})(?: ?([Mm]|[Ff][Tt]?|')\.?)?")
GLUED = re.compile(r'0?1?2?3?4?5?6?7?8?9?')  # 2345 over four ticks close together is read as one word


def bars(page, words):
    """The scale bars of a sheet: [(points for one of its unit, metres in that unit or None, its numbers, the box of them)], the longest first.
    Three or more numbers in a row that stand as far apart as they say, with a line drawn all along them. That they fall into place shows that they were
    read right. Where the nought is not among them, their unit has to stand by them, or they might be the names of columns. Each number stands over a
    tick, so the ticks are measured and not the numbers."""
    flat, up, rows, out = {}, [], [], []
    lone = [(w, int(m.group(1).translate(str.maketrans('OoIl', '0011')))) for w in words if w['upright'] and (m := TICK.fullmatch(w['text']))]
    for w in [w for w, v in lone if v > 9 and GLUED.fullmatch(w['text'])] + [w for w in words if w['upright'] and len(w['text']) > 3 and GLUED.fullmatch(w['text'])]:
        each = (w['x1'] - w['x0']) / len(w['text'])
        lone += [({**w, 'text': c, 'x0': w['x0'] + k * each, 'x1': w['x0'] + (k + 1) * each}, int(c)) for k, c in enumerate(w['text'])]
    for w, v in sorted(lone, key=lambda q: centre(q[0])[1]):
        row = next((r for r in rows if abs(centre(r[-1][0])[1] - centre(w)[1]) < 0.4 * w['size'] and 0.6 < r[-1][0]['size'] / w['size'] < 1.6), None)
        row.append((w, v)) if row else rows.append([(w, v)])
    rows = [r for r in rows if len({v for _, v in r}) >= 3]
    if not rows:
        return []
    for (ax, ay), (bx, by), *_ in pdf_walls.strokes(page, [0, 0, page.width, page.height], 0, 0, 1, colours=lambda c: True):
        if abs(ay - by) < 0.02 * abs(ax - bx) + 0.3:
            flat.setdefault(round(-(ay + by) / 2), []).append((min(ax, bx), max(ax, bx)))
        elif abs(ax - bx) < 0.3 and abs(ay - by) < 60:
            up.append((ax, -max(ay, by), -min(ay, by)))
    for row in rows:
        best = None
        for z, first in row:
            for w, v in row:
                step = (centre(w)[0] - centre(z)[0]) / (v - first) if v > first else 0
                if step <= 0:
                    continue
                near = min(0.7 * w['size'], 0.35 * step)
                hits = {}
                for u, n in row:
                    off = abs(centre(u)[0] - centre(z)[0] - (n - first) * step)
                    if off <= near and off < hits.get(n, (99,))[0]:
                        hits[n] = off, u
                rank = len(hits), -sum(o for o, _ in hits.values())
                if best is None or rank > best[0]:
                    best = rank, {n: u for n, (_, u) in hits.items()}
        if not best or len(best[1]) < 3:
            continue
        hits = best[1]
        least, most, size = min(hits), max(hits), statistics.median(u['size'] for u in hits.values())
        a, b, top, low = centre(hits[least])[0], centre(hits[most])[0], min(u['top'] for u in hits.values()), max(u['bottom'] for u in hits.values())
        rows_near = range(round(top - 2.5 * size), round(low + 2.5 * size) + 1)
        under = sorted((max(x0, a), min(x1, b)) for y in rows_near for x0, x1 in flat.get(y, []) if x1 > a and x0 < b)
        drawn, at = 0, a
        for x0, x1 in under:
            drawn, at = drawn + max(0, x1 - max(x0, at)), max(at, x1)
        if drawn < 0.8 * (b - a):
            continue
        bar = [y for y in rows_near if sum(min(x1, b) - max(x0, a) for x0, x1 in flat.get(y, []) if x1 > a and x0 < b and x1 - x0 > 0.9 * size) > 0.25 * (b - a)]  # the lines of the bar, not of the letters by it
        ticks, tips = [x for x, y0, y1 in up if any(y0 - 1.5 <= y <= y1 + 1.5 for y in bar)], [x for y in bar for q in flat.get(y, []) for x in q]
        spots, sure = [(n, centre(u)[0]) for n, u in hits.items()], (0,)
        beside = {n: [(x, k) for k, xs in ((0, ticks), (1, tips)) for x in xs if abs(x - centre(u)[0]) < 0.8 * size] for n, u in hits.items()}  # an upright line says more than where a level one ends
        for x0, _ in set(beside[least]):  # over which tick each stands: the choice of both ends that has ticks for most of the others too
            for x1, _ in set(beside[most]):
                step = (x1 - x0) / (most - least)
                there = [(n, *min((abs(x - x0 - (n - least) * step) + k, x, k) for x, k in xs)) for n, xs in beside.items() if xs]
                there = [q for q in there if q[1] - q[3] < max(1, 0.03 * step)]
                aside = [centre(hits[n])[0] - x for n, _, x, _ in there]  # numbers may all stand a little to one side
                rank = len(there), -max(aside) + min(aside) - sum(q[1] for q in there)
                if len(there) >= 3 and rank > sure:
                    spots, sure = [(n, x) for n, _, x, _ in there], rank
        slope = float(np.polyfit(*zip(*spots), 1)[0])
        about = ' '.join(w['text'] for w in words if a - 6 * size < centre(w)[0] < b + 12 * size and top - 3.5 * size < centre(w)[1] < low + 5 * size)
        level = ' '.join(w['text'] for w in words if a - 25 * size < centre(w)[0] < b + 12 * size and top - 0.8 * size < centre(w)[1] < low + 2.5 * size)
        said = next((s for t in (level, about) for s in [[k for k, r in UNIT.items() if r.search(t)]] if len(s) == 1), [None])[0]
        for text in (level, about):  # the scale in words beside it is exact, and the bar shows that the sheet still has its size
            for m in [*RATIO.finditer(clean(text)), *INCHES.finditer(clean(text))]:
                if (ppm := in_words(m)) and (fits := [u for u in ((said,) if said else (0.3048, 1)) if abs(slope / u / ppm - 1) < 0.06]):
                    slope, said = ppm * fits[0], fits[0]
        if least and not said or not any(r.search(level) for r in UNIT.values()) and re.search(r'\bcm\b', ' '.join(w['text'] for w in words if a - 25 * size < centre(w)[0] < b + 12 * size and top - size < centre(w)[1] < low + size), re.I):  # centimetres are those of the paper
            continue
        out.append((slope, said, sorted(n for n, _ in spots), [a, top, b, low]))
    for i, (k, unit, *_) in enumerate(out):  # one in feet and one in metres stand together on many a sheet: a metre is 3.28 feet, whatever the words say
        for j, (m, other, *_) in enumerate(out):
            if abs(m / k * 0.3048 - 1) < 0.03 and abs(centre_of(out[i][3])[0] - centre_of(out[j][3])[0]) < 0.3 * page.width:
                out[i], out[j] = (k, 0.3048, *out[i][2:]), (m, 1, *out[j][2:])
    return sorted(out, key=lambda b: b[3][0] - b[3][2])


def centre_of(box):
    return (box[0] + box[2]) / 2, (box[1] + box[3]) / 2


def by_bar(page, box, words, all_words=None, near=None):
    """The scale from the scale bar of a sheet: ((points per metre, how many numbers say so, unit), the bar in words), or None.
    `words` are the plan's own, `all_words` those of the whole sheet, since the bar stands in a corner of it. Where the sheet has bars of several scales,
    the plan's own is the one that the numbers on its dimension lines agree with, or the one nearest to its title, `near`."""
    spans = [(x1 - x0, v if m is None else m, m, text) for x0, x1, _, v, m, text in measured(page, box, words, loose=True)]

    def agree(ppm):
        return {text: gap / v * u for gap, v, m, text in spans for u in ((1,) if m is not None else (1000, 100, 1)) if abs(gap / v * u / ppm - 1) < 0.025}
    known = []
    for k, unit, nums, b in bars(page, all_words or words):
        if not unit:  # its unit could not be read: the one that the dimensions agree with
            fits = {u: len(agree(k / u)) for u in (0.3048, 1)}
            unit = max(fits, key=fits.get)
            if fits[unit] < 3 or min(fits.values()) * 2 > fits[unit]:
                continue
        known.append((k / unit, unit, nums, b))
    if not known:
        return None
    apart = []
    for q in known:
        if not any(abs(q[0] / a[0] - 1) < 0.03 for a in apart):
            apart.append(q)
    said = [(len(agree(q[0])), q) for q in apart]
    if len(apart) > 1:
        said.sort(key=lambda s: -s[0])
        if said[0][0] < 3 or said[1][0] * 2 > said[0][0]:
            if not near:
                return None
            far = lambda q: max(q[3][0] - near['x1'], near['x0'] - q[3][2], 0) + max(q[3][1] - near['bottom'], near['top'] - q[3][3], 0)
            apart.sort(key=far)
            if far(apart[0]) * 2 > far(apart[1]):
                return None
            said = [(len(agree(apart[0][0])), apart[0])]
    ppm, unit, nums, _ = said[0][1]
    own = agree(ppm)
    name = 'feet' if unit != 1 else 'metres'
    how = f"the scale bar on the sheet, {', '.join(map(str, nums))} {name}"
    if len(own) >= 3:  # its dimensions measure a longer stretch than the bar does, so they say it more exactly
        return (statistics.median(own.values()), len(own), 'feet and inches' if unit != 1 else 'metres'), how
    return (ppm, len(nums), name), how


RATIO = re.compile(r'(?<!\d)(?<!\d[:.])1\s?:\s?(10|20|25|30|40|50|60|75|80|100|120|125|150|175|200|250|300|400|500|750|1000)(?![\d:.])')
FADED = re.compile(r'(\bscales?\W{0,3}1)[\s.;,-]{1,3}(20|25|50|75|100|125|150|200|250|500)(?![\d:./"\'])', re.I)  # the two dots are the first thing a scan loses
INCHES = re.compile(r"""(?<![\d/])(?:(\d{1,2})[ -])?(\d{1,2})(?:/(\d{1,2}))?\s?(?:"|in(?:ch(?:es)?)?\b\.?)\s?=\s?(\d{1,3})\s?(?:'(?:\s?-?\s?0\s?")?|(?:foot|feet|ft)\b)""", re.I)  # 1/8" = 1'-0", 1 1/2" = 1'-0", 1" = 20', 1/4 inch = 1 foot
SHEETS = {'A0': 1189, 'A1': 841, 'A2': 594, 'A3': 420, 'A4': 297}  # the long side, mm


def clean(text):
    """A line of words with its feet and inch marks as they are typed, and what a scan makes of 1:100 and 1'-0" set right."""
    text = re.sub(r"''|[\u2033\u201d\u201c\u02ba]", '"', re.sub(r'[\u2032\u2019\u2018\u02b9\u00b4`]', "'", text))
    text = re.sub(r"""(= ?)[Il1]( ?'? ?-? ?)[Oo0]""", r"\g<1>1'-0", FADED.sub(r'\1:\2', text))
    text = re.sub(r"""(?<![\d/])([13])(4|8|16|32)(?= ?" ?= ?1 ?')""", r'\1/\2', text)  # 18" = 1'-0": the stroke of a small 1/8 is lost
    return re.sub(r"""(?<![\w/])[Il|](?= ?" ?=)""", '1', re.sub(r"""(" ?= ?)A(?= ?')""", r'\g<1>4', text))  # a 1 is lettered as a plain stroke, and an open 4 is taken for an A


def in_words(m):
    """Points per metre of a scale that RATIO or INCHES found in a line, or None."""
    if m.re is RATIO:
        return 72 / 0.0254 / int(m.group(1))
    whole, a, b, feet_ = (int(g) if g else None for g in m.groups())
    return None if b == 0 or whole and not b or not feet_ else 72 * ((whole or 0) + a / (b or 1)) / (feet_ * 0.3048)


def written(page, lines, near):
    """The scale that words state for a plan: (points per metre, how it is written), or None. `lines`: the page's lines of words; `near`: the plan's title.
    A ratio counts where the word scale stands in its line, or the line is nothing else and stands by the title: a ramp is 1:12 and a roof falls 1:80.
    Where the sheet states several, the plan's own is the one by its title, and without one there none is taken."""
    found = []
    for t in lines:
        text = clean(t['text'])
        gap = max(near['x0'] - t['x1'], t['x0'] - near['x1'], 0) + max(near['top'] - t['bottom'], t['top'] - near['bottom'], 0)
        by = gap < 4 * max(near['size'], t['size'])
        m, inch = RATIO.search(text), INCHES.search(text)
        if not (m or inch) or not (re.search('scale', text, re.I) or by and re.fullmatch(r'[\s@().,-]*((at|A[0-4])[\s@().,-]*)*', text.replace((m or inch).group(0), ' '), re.I)):
            continue
        ppm = in_words(m or inch)
        if not ppm:
            continue
        if m and (size := re.search(r'\bA([0-4])\b', text)):  # 1:100 at A1, on a PDF of another size
            ppm *= max(page.width, page.height) / 72 * 25.4 / SHEETS[f'A{size.group(1)}']
        found.append((by, ppm, (m or inch).group(0)))
    own = [f for f in found if f[0]] or found
    if not own or max(f[1] for f in own) > SAME * min(f[1] for f in own):
        return None
    return own[0][1:]


def adds_up(page, box, words, gx, ppm):
    """Whether the numbers of a plan can be believed when they were not text but were recognised from their shapes: some row of dimensions
    has to add up to the total written beside it, over the same stretch, at the scale found. Gives (that row in words, points per metre from its total), or (None, why not).
    Two ends of a dimension line are measured exactly, where a grid letter read from its shape sits a hair off."""
    spans, xs, nums = [], sorted(gx.values()), lengths(words)
    at = {(w['text'], round(centre(w)[0])): centre(w)[1] for w, *_ in nums}
    for x0, x1, y, v, m, text in measured(page, box, words):  # its height is that of the number, not of the line under it
        spans.append((x0, x1, next((h for (t, x), h in at.items() if t == text and x0 < x < x1 and abs(h - y) < 40), y), v, m, text))
    for w, v, m in nums:  # and those with no line of their own: centred between two grid lines, next to each other or not
        x, y = centre(w)
        spans += [(a, b, y, v, m, w['text']) for i, a in enumerate(xs) for b in xs[i + 1:] if abs(x - (a + b) / 2) <= max(4, 0.03 * (b - a))]
    return added(spans, nums, ppm)


def added(spans, nums, ppm, least=2):
    """A row of numbers that comes to its total, of at least `least` parts, at `ppm` points per metre. spans: (left, right, height, number, metres or None, text)."""
    wrong = None
    for a, b, y, v, m, text in sorted(set(spans), key=lambda s: s[0] - s[1]):  # the longest total first
        unit = next((u for u in ((1,) if m is not None else (1000, 100, 1)) if abs((b - a) * u / v / ppm - 1) < 0.012), None)
        k, off = (b - a) / v, max(2, 0.004 * (b - a))  # points for one of its unit
        others = [(centre(w), n, w) for w, n, o in nums if (o is None) == (m is None) and abs(centre(w)[1] - y) > 3 and a - 3 * w['size'] < centre(w)[0] < b + 3 * w['size']]
        for row in {round(q[0][1]) for q in others}:
            at, parts = a, []
            while at < b - off and len(parts) < 200:  # along the row, from one end of the total to the other
                fits = []
                for (x, h), n, w in others:
                    if abs(h - row) > 0.6 * w['size'] or at + n * k > b + off:
                        continue
                    # each number stands over the middle of its own stretch, or near by where the stretch is too short for it
                    near = max(2, 0.02 * n * k) if n * k > 1.3 * (w['x1'] - w['x0']) else 1.5 * w['size']
                    if abs(x - at - n * k / 2) <= near:
                        fits.append((abs(x - at - n * k / 2), at + n * k, n, w['text']))
                fits = [min(fits)] if fits else [(0, s[1], s[3], s[5]) for s in spans if abs(s[2] - row) < 5 and abs(s[0] - at) < off and s[0] < s[1] < b + off and (s[4] is None) == (m is None)]
                if not fits:
                    break
                parts.append(min(fits, key=lambda f: f[1]))
                at = parts[-1][1]
            if at < b - off or len(parts) < least:
                continue
            total, whole = sum(p[2] for p in parts), f"{' + '.join(p[3] for p in parts)} = {text}"
            if abs(total - v) > 0.002 * v:
                wrong = wrong or f"{' + '.join(p[3] for p in parts)} does not come to the {text} written beside it"
            elif unit:
                return whole, (b - a) * unit / v
            else:
                wrong = wrong or f'{whole} adds up, but not at the scale the other numbers give'
    return None, wrong or 'no row of dimensions stands beside its total, so nothing shows whether they were read right'
