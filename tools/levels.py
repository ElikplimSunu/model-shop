"""Heights from a set's sections and elevations, with no AI (used by tools/read_drawing.py): the level of each storey, and how high windows
and doors stand and reach.

A level mark is a number beside a storey's name: +3.20 FIRST FLOOR, 5.100 (1F), 10'-6" LEVEL 2. The marks of one drawing also give its scale
up and down, and with it any line on it has a height. A window or door is found again on an elevation by its width.
"""
import math
import re
import statistics

import pdf_walls
import scale

NAMED = {'GROUND': 0, 'FIRST': 1, 'SECOND': 2, 'THIRD': 3, 'FOURTH': 4, 'FIFTH': 5, 'SIXTH': 6, 'SEVENTH': 7, 'EIGHTH': 8, 'NINTH': 9, 'TENTH': 10}
METRES = re.compile(r'[+\-\u00b1]?\s?\d{1,3}\.\d{2,3}')
NEAR = 0.02  # metres: two marks this close say the same
MOST = 40  # sheets of sections and elevations looked at


def storey(text):
    """Which storey a piece of text names, as something to compare: a number for floors (0 ground, -1 basement), L3 for Level 3, R for the roof. Or None."""
    t = re.sub(r'\s+', ' ', text.upper())
    if re.search(r'\bROOF\b|\bRF(?![A-Z0-9])', t):
        return 'R'
    if re.search(r'\bLOWER GROUND\b|\bLGF?(?![A-Z0-9])', t):
        return -0.5
    if re.search(r'\bMEZZANINE\b|\bMEZZ?\b', t):
        return 'M'
    if m := re.search(r'\bBASEMENT(?: LEVEL)?(?: (\d))?\b|\bB(\d)(?:F|\b)', t):
        return -int(m[1] or m[2] or 1)
    if m := re.search(r'\bLEVEL (\d{1,2})\b|\bL(\d{1,2})\b(?!-)', t):
        return f'L{int(m[1] or m[2])}'
    if m := re.search(rf"\b({'|'.join(NAMED)})\b(?: FLOOR| STOREY| STORY|$| PLAN|\))", t):
        return NAMED[m[1]]
    if m := re.search(r'\b(\d{1,2})(?:ST|ND|RD|TH) (?:FLOOR|STOREY|STORY)|\b(\d{1,2})F(?=\b|PLAN)', t):
        return int(m[1] or m[2])
    return 0 if re.search(r'\bGF(?=\b|PLAN)', t) else None


PLAIN = {'FLOOR', 'FLR', 'STOREY', 'STORY', 'LEVEL', 'LVL', 'FFL', 'FINISHED', 'FINISH', 'FL', 'EL', 'ELEV', 'GROUND', 'LOWER', 'BASEMENT', 'MEZZANINE', 'MEZZ', 'ROOF', 'TOP', 'OF', 'SLAB', 'DECK', 'M', *NAMED}


def named(text):
    """The storey a level mark is for, or None when its text says anything besides: room L2-1F-SC14 and FIRST FLOOR WINDOW HEAD stand on a storey, not at its level."""
    words = re.findall(r'[A-Z]+', re.sub(r'\bB\dF?\b|\bL\d{1,2}\b|\d{1,2}(?:ST|ND|RD|TH)\b|(?:\b\d{1,2}|G|R)F\b', ' ', text.upper()))
    return None if re.search(r'[A-Z0-9]-[A-Z0-9]', text.upper()) or not PLAIN.issuperset(words) else storey(text)


def phrases(words):
    """Words on one line, a space apart, as one piece of text with its place."""
    out = []
    for w in sorted((w for w in words if w['upright']), key=lambda w: (round(w['bottom']), w['x0'])):
        p = next((p for p in reversed(out[-60:]) if abs(p['bottom'] - w['bottom']) < 0.35 * w['size'] and -1 < w['x0'] - p['x1'] < 1.2 * w['size']), None)
        if p:
            p.update(text=f"{p['text']} {w['text']}", x1=w['x1'], top=min(p['top'], w['top']), bottom=max(p['bottom'], w['bottom']))
        else:
            out.append({k: w[k] for k in ('text', 'x0', 'x1', 'top', 'bottom', 'size')})
    return out


def height(text):
    """The level a piece of text states, in metres, and the text without it; or None."""
    if m := METRES.search(text):
        said = m[0].replace(' ', '')
        return (0.0 if said[0] == '\u00b1' else float(said)), text[:m.start()] + ' ' + text[m.end():]
    if m := re.search(r"([+\-\u00b1]?)\s?(\d{1,3}'\s?-?\s?\d{1,2}(?: \d{1,2}/\d{1,2})?\")", re.sub(r"[\u2032\u2019]", "'", re.sub(r'[\u2033\u201d]', '"', text))):
        if (v := scale.feet(m[2])) is not None:
            return (-v if m[1] == '-' else v), text[:m.start()] + ' ' + text[m.end():]
    return None


def marks(words):
    """[(storey, level in metres, x, y)] of every level mark on a page that names its storey, in its own words or in those beside, over or under it."""
    all_, out = phrases(words), []
    for p in all_:
        got = height(p['text'])
        if not got or len(p['text']) > 60:
            continue
        level, rest = got
        name, at = named(rest), ((p['x0'] + p['x1']) / 2, (p['top'] + p['bottom']) / 2)
        if name is None and not re.search(r'[A-Za-z]{4}', rest):
            close = [(abs(q['top'] - p['top']) + max(0, q['x0'] - p['x1'], p['x0'] - q['x1']), q) for q in all_ if q is not p and len(q['text']) < 40 and not height(q['text']) and named(q['text']) is not None
                     and abs(q['top'] - p['top']) < 2.2 * p['size'] and max(q['x0'] - p['x1'], p['x0'] - q['x1']) < 3 * p['size']]
            if close:
                name = named(min(close, key=lambda c: c[0])[1]['text'])
        if name is not None:
            out.append((name, level, *at, p['size']))
    return out


def agreed(found, least=1):
    """{storey: level} from all the marks of a set: what most of them say, where most of them say the same, and only if the storeys then stand in order.
    least: how many marks have to say it."""
    said = {}
    for name, level, *_ in found:
        said.setdefault(name, []).append(level)
    out = {}
    for name, levels in said.items():
        best = max(levels, key=lambda v: (sum(abs(v - o) <= NEAR for o in levels), -abs(v)))
        same = sum(abs(best - o) <= NEAR for o in levels)
        if same >= least and 2 * same > len(levels):
            out[name] = best
    for kind in (int, str):
        order = [out[k] for k in sorted((k for k in out if (isinstance(k, str) and k[0] == 'L') == (kind is str) and k not in ('R', 'M')), key=lambda k: int(k[1:]) if kind is str else k)]
        if any(b - a < 1.5 for a, b in zip(order, order[1:])):
            return {}
    if 'R' in out and any(v >= out['R'] for k, v in out.items() if k != 'R'):
        del out['R']
    return out


def views(page, found):
    """The drawings on a page that have a scale up and down: [(points per metre, y of level 0, top, bottom, left, right)], from marks standing over each other."""
    columns = []
    for m in sorted(found, key=lambda m: m[2]):
        c = next((c for c in columns if abs(c[-1][2] - m[2]) < 4 * m[4]), None)
        columns.append([m]) if c is None else c.append(m)
    flat = {}
    for (ax, ay), (bx, by), *_ in pdf_walls.strokes(page, [0, 0, page.width, page.height], 0, 0, 1, colours=lambda c: True):
        if abs(ay - by) < 0.3 and abs(ax - bx) > 6:
            flat[round(-ay * 2) / 2] = flat.get(round(-ay * 2) / 2, 0) + abs(ax - bx)
    out = []
    for c in columns:
        rows = sorted(c, key=lambda m: m[3])
        while len(rows) >= 2:  # one column may hold two drawings, one over the other: going down the sheet the level falls until the next begins
            run = [rows.pop(0)]
            while rows and rows[0][1] < run[-1][1] - NEAR:
                run.append(rows.pop(0))
            if len(run) < 2:
                continue
            k = (run[-1][3] - run[0][3]) / (run[0][1] - run[-1][1])
            if any(abs(m[3] - run[0][3] - (run[0][1] - m[1]) * k) > 0.8 for m in run) or len(run) == 2 and len({m[0] for m in run}) < 2:
                continue
            size = run[0][4]  # a mark stands a little over or under its line: as far for each of them
            off = max((o / 2 for o in range(int(-4 * size), int(4 * size) + 1)), key=lambda o: (sum(any(flat.get(round((m[3] + o) * 2) / 2 + d, 0) > 20 for d in (-0.5, 0, 0.5)) for m in run), sum(flat.get(round((m[3] + o) * 2) / 2, 0) for m in run)))
            out.append((k, run[0][3] + off + run[0][1] * k, run[0][3] - 2 * k, run[-1][3] + 2 * k, run[0][2]))
    seen = []
    for k, zero, top, bottom, x in out:  # the marks on its left and those on its right are one drawing
        twin = next((v for v in seen if abs(v[0] / k - 1) < 0.01 and abs(v[1] - zero) < 1.5), None)
        if twin:
            twin[4], twin[5] = min(twin[4], x), max(twin[5], x)
        else:
            seen.append([k, zero, top, bottom, x, x])
    return [(k, zero, max(0, top), min(page.height, bottom), *((0, page.width) if a == z else (a, z))) for k, zero, top, bottom, a, z in seen]


def shapes(page, view):
    """[(middle on the page, width, heights of its level lines)] in metres of each upright box on an elevation: windows, doors and panels."""
    k, zero, top, bottom, left, right = view
    flat, up = {}, {}
    for (ax, ay), (bx, by), *_ in pdf_walls.strokes(page, [left, top, right, bottom], 0, 0, 1, colours=lambda c: True):
        if abs(ay - by) < 0.3 and 0.3 <= abs(ax - bx) / k <= 6:
            flat.setdefault((round((ax + bx) / 2), round(abs(ax - bx))), set()).add(round((zero + (ay + by) / 2) / k, 3))
        elif abs(ax - bx) < 0.3 and abs(ay - by) > 1:
            up.setdefault(round((ax + bx) / 2), []).append(sorted(((zero + ay) / k, (zero + by) / k)))

    def joined(x, a, b):  # a line stands at x for nearly all of the way from a to b
        spans, at = sorted(s for dx in (-1, 0, 1) for s in up.get(round(x) + dx, []) if s[1] > a and s[0] < b), a
        for low, high in spans:
            if low > at + 0.05:
                break
            at = max(at, high)
        return at >= b - 0.05
    out = []
    for (x, w), heights in flat.items():
        for dx in (0, 1):
            for dw in (-1, 0, 1):
                if (dx, dw) != (0, 0):
                    heights = heights | flat.get((x + dx, w + dw), set())
        box, rest = [], sorted(heights)
        for h in rest:
            if box and not (joined(x - w / 2, box[-1], h) and joined(x + w / 2, box[-1], h)):
                out.append((x, w / k, box)); box = []
            box.append(h)
        out.append((x, w / k, box))
    return [s for s in out if len(s[2]) > 1]


def openings(page, view, floors):
    """[(storey, 'window' or 'door', middle along the page in metres, width, bottom over the floor, top over the floor)], floors being {storey: level}."""
    out, order, every = [], sorted((v, n) for n, v in floors.items()), shapes(page, view)
    # a sash inside its frame, or one light of several: only the whole of it is the opening
    part = lambda a, b: a is not b and abs(a[0] - b[0]) / view[0] + a[1] / 2 < b[1] / 2 + 0.02 and a[1] < b[1] - 0.02 and all(-0.02 <= d < 0.25 for d in (a[2][0] - b[2][0], b[2][-1] - a[2][-1]))
    for x, w, heights in [a for a in every if not any(part(a, b) for b in every)]:
        for (low, name), high in zip(order, [v for v, _ in order[1:]] + [order[-1][0] + 6]):
            here = [h - low for h in heights if low - 0.05 <= h < high - 0.05]
            if len(here) > 1 and 0.4 <= here[-1] - here[0] <= 5:
                kind = 'door' if abs(here[0]) < 0.06 else 'window'
                if kind == 'window' and here[0] > 0.06 or here[-1] >= 1.8:
                    out.append((name, kind, round(x / view[0], 3), round(w, 2), round(here[0], 2) if kind == 'window' else 0.0, round(here[-1], 2)))
    return out


def by_place(level, key, sides):
    """{which opening: (bottom, top)} for the outside walls whose doors and windows stand in the same places on an elevation. The elevation of a side is found by
    them: the one, slid along, on which the most of them fit, and at least two. Where another fits as well and says something else, nothing is taken.
    One that is alone on its side takes the only one of its width that the other sides leave over."""
    P = level['outline']
    ccw = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(P, P[1:] + P[:1])) > 0
    ways = {}  # seen from outside, a wall of an outline that runs anticlockwise goes from left to right
    for i, o in enumerate(level['openings']):
        if o['wall'] < len(P):
            a, b = P[o['wall']], P[(o['wall'] + 1) % len(P)]
            L = math.dist(a, b)
            u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
            s = a[0] * u[0] + a[1] * u[1] + o['at'] + o['width'] / 2
            ways.setdefault(round(math.degrees(math.atan2(u[1], u[0])) / 5) % 72, []).append((s if ccw else -s, o['width'], o['kind'], i))
    shown = [(n, *v[1:]) for n, side in enumerate(sides) for v in side if v[0] == key]
    out, taken = {}, set()
    for here in ways.values():
        best, fits = 1, []
        for n in range(len(sides)):
            seen = [v for v in shown if v[0] == n]
            for by in {round(v[2] - s, 2) for s, w, kind, _ in here for v in seen if v[1] == kind and abs(v[3] - w) < 0.06}:
                got = {i: v for s, w, kind, i in here for v in seen if v[1] == kind and abs(v[3] - w) < 0.06 and abs(v[2] - s - by) < 0.1}
                if len(got) > best:
                    best, fits = len(got), []
                if len(got) == best and got not in fits:
                    fits.append(got)
        for i in {i for got in fits for i in got}:
            said = [got[i] for got in fits if i in got]
            if all(max(abs(p - q) for p, q in zip(v[4:], said[0][4:])) < 0.04 for v in said):
                out[i] = said[0][4:]
        if len(fits) == 1:
            taken |= set(fits[0].values())
    for here in ways.values():
        if len(here) == 1 and here[0][3] not in out:
            _, w, kind, i = here[0]
            left = [v for v in shown if v not in taken and v[1] == kind and abs(v[3] - w) < 0.06]
            others = [k for ones in ways.values() if ones is not here for _, x, q, k in ones if q == kind and abs(x - w) < 0.06]
            if len(left) == 1 and all(k in out for k in others):
                out[i] = left[0][4:]
    return out


def fit(found, width):
    """The (bottom, top) that the shapes of this width share, or None when they differ or there is none."""
    alike = [(b, t) for w, b, t in found if abs(w - width) < 0.03]
    if not alike:
        return None
    b, t = statistics.median(b for b, _ in alike), statistics.median(t for _, t in alike)
    return (b, t) if all(abs(b - p) < 0.04 and abs(t - q) < 0.04 for p, q in alike) else None


def read(pdf, path, plans=(), least=1):
    """What the sections and elevations of a set say: {'levels': {storey: metres}, 'pages': [their numbers], 'openings': {(storey, kind): {...}}, 'sides': [what openings() says of each elevation]}.
    plans: [(page number, box)] of the floor plans, whose own marks are not looked at."""
    import pypdfium2
    doc = pypdfium2.PdfDocument(path)
    named = [i for i in range(len(doc)) if re.search(r'section|elevation', re.sub(r'\s', '', doc[i].get_textpage().get_text_range()), re.I)]
    doc.close()
    held, found = {}, {}
    for n, box in plans:
        held.setdefault(n - 1, []).append(box)
    for i in named[:MOST]:
        ms = [m for m in marks(pdf.pages[i].extract_words(extra_attrs=['size', 'upright'])) if not any(b[0] <= m[2] <= b[2] and b[1] <= m[3] <= b[3] for b in held.get(i, []))]
        if ms:
            found[i] = ms
    levels, shown, sides = agreed([m for ms in found.values() for m in ms], least), {}, []
    if levels:
        for i, ms in found.items():
            if i in held or not re.search('elevation', re.sub(r'\s', '', pdf.pages[i].extract_text() or ''), re.I):
                continue  # a plan's own lines, or a section's cut walls, would pass for windows
            for v in views(pdf.pages[i], [m for m in ms if abs(levels.get(m[0], 1e9) - m[1]) <= NEAR]):
                sides.append(openings(pdf.pages[i], v, levels))
                for name, kind, _, w, low, high in sides[-1]:
                    shown.setdefault((name, kind), set()).add((w, low, high))
    return {'levels': levels, 'pages': sorted(i + 1 for i in found), 'openings': shown, 'sides': sides}


def place(floors, said):
    """Give each floor what the sections say of it: its level where its plan has none, and its height to the next storey. Returns what to tell about it.
    A plan and a section that give one storey two levels are both named, and the plan's is kept."""
    levels, notes = said['levels'], []
    if not levels:
        return notes
    where = f"page {', '.join(map(str, said['pages'][:3]))}"
    pairs = [(f, levels[k], f['level'] - levels[k]) for f in floors if f.get('level_from') == 'mark' and (k := storey(f['name'])) in levels]
    shift = statistics.median(d for *_, d in pairs) if pairs else 0
    if abs(shift) < 1 or any(abs(d - shift) > NEAR for *_, d in pairs):
        shift = 0  # else the plans count from another zero, such as the sea
    for f, v, d in pairs:
        if abs(d - shift) > NEAR:
            f.setdefault('unsure', []).append(f"the floor's level: its plan says {f['level']:+.2f} m and the sections ({where}) {v:+.2f} m. The plan's was used")
    for f in floors:
        v = levels.get(storey(f['name']))
        if v is not None and f.get('level_from') != 'mark':
            f['level'], f['level_from'] = round(v + shift, 3), 'section'
            notes.append(f"{f['name']}: at {f['level']:+.2f} m, from the sections and elevations ({where})")
    for f in floors:
        k = storey(f['name'])
        over = sorted(v + shift for v in levels.values() if v + shift > f['level'] + 1.5) if k in levels and f.get('level_from') in ('mark', 'section') else []
        if over:
            f['next'] = over[0]
    return notes


def heights(level, name, said, rows):
    """How high each door and window of a floor stands and reaches: from its schedule row, or else as an elevation shows it in its place along the wall, or
    failing that those of its width, when they are all alike. The rest keep a usual height, and are marked as assumed. Returns how many came from an elevation, and how many are assumed."""
    drawn, left, key = 0, 0, storey(name)
    here = by_place(level, key, said.get('sides', ()))
    for i, o in enumerate(level['openings']):
        row, window = rows.get(o.get('tag')) or {}, o['kind'] == 'window'
        if row and (not window or 'sill' in row):
            continue
        found = here.get(i) or fit(said['openings'].get((key, o['kind']), ()), o['width']) if o['wall'] < len(level['outline']) else None
        if found and (not row or abs(found[1] - found[0] - row['height']) < 0.05):  # a row without a sill still says how tall
            o['height'] = row.get('height') or round(found[1] - found[0], 3)
            if window:
                o['sill'] = found[0]
            drawn += 1
        else:
            o['assumed'] = 'sill' if row else 'height'
            left += 1
    return drawn, left
