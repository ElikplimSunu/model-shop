"""Door and window tags on a plan (D4, W2), and the schedules that give their sizes: for tools/read_drawing.py. No AI.

A schedule is a ruled table with a column of tags and a width and a height, or a size such as 900 x 2100. Where a tag on
the plan has a row in it, the row's sizes win over what was measured, because it is what the door is ordered from.
A schedule may also be a row of pictures, each door or window drawn with its tag over or under it and its size written along it.
Either may itself be a photo or a scan put on the page: then its lines are traced and its words recognised first.
"""
import math
import re
from collections import Counter

import pdf_walls
import scale

TAG = {'door': re.compile(r'(?:[EFI]?D|DR)[-.]?\d{1,3}[A-Z]?'), 'window': re.compile(r'(?:[EFI]?W|WD|WN)[-.]?\d{1,3}[A-Z]?')}
HEADS = {'tag': r'(?:door|window|type)?\s*(?:mark|tag|ref|reference|code|no|number|id|type)\.?', 'width': r'(?:clear |overall |structural )?(?:width|w)\b.*', 'height': r'(?:clear |overall |structural )?(?:height|ht|h)\b.*',
         'how': r'(?:operation|opening|action|description|door type|type|leaf|leaves).*', 'sill': r'(?:sill|cill)\b.*', 'size': r'.*(?:size|dimensions|w\s*x\s*h)\b.*'}
REACH = 1.3  # metres from the middle of an opening to its tag


def metres(text):
    """A written size in metres: 900, 2,100, 0.90, 900 mm or 3'-0". None when it is not one a door or a window could have."""
    m = re.fullmatch(r'(\d[\d,]*(?:\.\d+)?)\s*(mm|m)?', (text or '').strip().lower())
    if not m:
        v = scale.feet(text or '')
        return round(v, 3) if v is not None and v <= 6 else None
    v = float(m[1].replace(',', ''))
    v = v / 1000 if m[2] == 'mm' or not m[2] and v >= 100 else v
    return round(v, 3) if 0 <= v <= 6 else None


def rows_of(table):
    """{tag: {width, height, sill?, door?}} from one table's cells, or nothing if its heading row is not a schedule's."""
    for at, head in enumerate(table[:4]):
        cells = [re.sub(r'\s+', ' ', c or '').strip().lower() for c in head]
        col = {what: next((i for i, c in enumerate(cells) if re.fullmatch(pattern, c)), None) for what, pattern in HEADS.items()}
        if col['tag'] is None or (None in (col['width'], col['height']) and col['size'] is None):
            continue
        out = {}
        for row in table[at + 1:]:
            get = lambda what: row[col[what]] if col[what] is not None and col[what] < len(row) else None
            tag = re.sub(r'\s+', '', get('tag') or '').upper()
            w, h = metres(get('width')), metres(get('height'))
            if None in (w, h) and get('size'):
                two = re.split(r'\s*[x×]\s*', get('size').strip().lower().replace('\n', ' '))
                w, h = map(metres, two) if len(two) == 2 else (None, None)
            how = next((k for k in ('sliding', 'folding', 'double') if k[:5] in (get('how') or '').lower()), None) if col['how'] != col['tag'] else None
            if re.fullmatch(r'[A-Z]*[-.]?\d+[A-Z]?', tag) and w and h and 0.3 <= w and 0.3 <= h:
                sill = metres(get('sill'))
                out[tag] = {'width': w, 'height': h, **({} if sill is None else {'sill': sill}), **({'door': how} if how else {})}
        return out
    return {}


SIZE = re.compile(r'(\d[\d,.]*)\s*[xX×]\s*(\d[\d,.]*)')


def pictured(page, words=None):
    """{tag: {width, height}} from a sheet where each type is drawn, its tag over or under the picture. The size is what is written: 900 x 2100 beside the
    tag, or else the longest dimension along the picture and the longest up it. A dimension counts when its line has the length that its number
    says, at the one scale that most of the sheet's dimensions share. Metres, centimetres or millimetres: whichever makes most of them a door's or a window's."""
    if words is None:
        words = pdf_walls.words_on(page)
    tags = [(w['text'].replace(' ', '').upper(), (w['x0'] + w['x1']) / 2, (w['top'] + w['bottom']) / 2, w) for w in words if any(k.fullmatch(w['text'].replace(' ', '').upper()) for k in TAG.values())]
    if not tags:
        return {}
    rows = []  # tags side by side at about one height: the types of one row. Over pictures that stand on one line, the taller one's tag is higher
    for t in sorted(tags, key=lambda t: t[2]):
        if rows and (t[2] - rows[-1][-1][2] < 6 or t[2] - rows[-1][0][2] < 60 and all(abs(t[1] - o[1]) > 40 for o in rows[-1])):
            rows[-1].append(t)
        else:
            rows.append([t])
    rows = [sorted(r, key=lambda t: t[1]) for r in rows]
    number = lambda t: float(t.replace(',', '')) if re.fullmatch(r'\d[\d,]*(?:\.\d+)?', t) else None
    flat, up = [], []
    for (ax, ay), (bx, by), *_ in pdf_walls.strokes(page, [0, 0, page.width, page.height], 0, 0, 1, colours=lambda c: True):
        if abs(ay - by) < 0.3 and abs(ax - bx) > 6:
            flat.append((min(ax, bx), max(ax, bx), -ay))
        elif abs(ax - bx) < 0.3 and abs(ay - by) > 6:
            up.append((-max(ay, by), -min(ay, by), ax))
    votes, spots = Counter(), []
    for w in words:
        v = number(w['text'])
        if not v or v < 0.3:
            continue
        cx, cy = (w['x0'] + w['x1']) / 2, (w['top'] + w['bottom']) / 2
        level = w.get('upright', True)
        mid, at, lines, half = (cx, cy, flat, (w['x1'] - w['x0']) / 2) if level else (cy, cx, up, (w['bottom'] - w['top']) / 2)
        # its line: just under or over it, or left or right of one that is turned, and with the number at its middle
        near = {round((z - a) / v, 4): (a, z) for a, z, d in sorted(lines) if abs(d - at) < 14 and abs((a + z) / 2 - mid) < 2 and z - a > half}
        spots.append((level, cx, cy, v, near))
        votes.update({round(math.log(k) * 100) for k in near})
    if votes:
        best = max(votes, key=lambda k: (sum(votes[k + d] for d in (-1, 0, 1)), -abs(k)))
        spots = [(*s[:4], next(line for k, line in s[4].items() if abs(math.log(k) * 100 - best) < 2)) for s in spots if any(abs(math.log(k) * 100 - best) < 2 for k in s[4])]
        if len(spots) < 2:
            spots = []
    found = {}
    for i, row in enumerate(rows):
        low, high = max(t[2] for t in rows[i - 1]) if i else 0, min(t[2] for t in rows[i + 1]) if i + 1 < len(rows) else page.height
        for j, (tag, x, y, _) in enumerate(row):
            # its column: halfway to the tags beside it when they stand in the middle of theirs, or from a little before its own left edge to the next one's
            step = min([b[1] - a[1] for a, b in zip(row, row[1:])], default=400)
            left, right = (row[j - 1][1] + x) / 2 if j else -math.inf, (row[j + 1][1] + x) / 2 if j + 1 < len(row) else math.inf
            starts = [x - 0.2 * step, (row[j + 1][1] if j + 1 < len(row) else x + 1.2 * step) - 0.2 * step]
            for a, z in ((left, right), starts):
                for top, bottom in ((y, high), (low, y)):
                    here = lambda cx, cy: a < cx < z and top < cy < bottom
                    size = next(((m, (w['x0'], w['x1'])) for w in words for m in [SIZE.search(w['text'])] if m and here((w['x0'] + w['x1']) / 2, (w['top'] + w['bottom']) / 2)), None)
                    wide, tall = [(v, line) for l, cx, cy, v, line in spots if l and here(cx, cy)], [v for l, cx, cy, v, _ in spots if not l and here(cx, cy)]
                    got = (number(size[0][1]), number(size[0][2]), size[1]) if size else (*max(wide), max(tall)) if wide and tall else None
                    if got and not size:
                        got = got[0], got[2], got[1]
                    if got and all(got[:2]):
                        by = got[2][0] - x if a == starts[0] else (got[2][0] + got[2][1]) / 2 - x
                        found.setdefault((a == starts[0], top == y), []).append((tag, got[:2], by, step, i))
    # one way of standing for the whole sheet: the one in which the most types have their size at the same place from their tag. A type whose size stands elsewhere
    # has taken its neighbour's, and gets none
    best = {}
    for (edge, _), all_ in sorted(found.items()):
        middle = lambda these: sorted(these)[len(these) // 2] if edge else 0
        fit = {}
        for tag, got, by, step, i in all_:
            own = [o[2] for o in all_ if o[4] == i]  # each row of pictures has a way of its own
            usual = middle(own if len(own) > 2 else [o[2] for o in all_])
            if abs(by - usual) < 0.25 * step:
                fit.setdefault(tag, []).append(got)
        best = max(best, fit, key=len)
    unit = max((1, 0.01, 0.001), key=lambda k: sum(0.35 <= w * k <= 6 and 0.35 <= h * k <= 6 for s in best.values() for w, h in s))
    out = {}
    for tag, sizes in best.items():
        fits = {(round(w * unit, 3), round(h * unit, 3)) for w, h in sizes if 0.35 <= w * unit <= 6 and 0.35 <= h * unit <= 6}
        if len(fits) == 1:
            w, h = fits.pop()
            if h < 1.8 and TAG['door'].fullmatch(tag):
                continue  # a panel of it, or a vent: the whole height was not among the numbers
            out[tag] = {'width': w, 'height': h}
    return out


def schedules(pdf, path):
    """Every tag with its sizes, from the pages that name a schedule. A tag given two different sizes is left out: which is meant is a guess."""
    import pypdfium2
    out, twice, doc = {}, set(), pypdfium2.PdfDocument(path)  # its text comes in milliseconds a page; pdfplumber takes over a second on a full sheet
    named = [i for i in range(len(doc)) for t in [doc[i].get_textpage().get_text_range().upper()] if 'SCHEDULE' in t and re.search(r'DOOR|WINDOW', t)]
    doc.close()
    for page in (pdf.pages[i] for i in named):
        rows = [r for table in page.extract_tables() for r in rows_of(table).items()]
        for tag, row in rows or pictured(page).items():
            if out.setdefault(tag, row) != row:
                twice.add(tag)
    return {tag: row for tag, row in out.items() if tag not in twice}


PICTURE, FEW, MOST = 0.08, 40, 6  # how much of its page a picture of a schedule takes up; a page with fewer words than this may have its title in the picture; pages looked at


def photographed(path, had=()):
    """The same from schedules that are photos or scans put on a page: the page is traced and its words are recognised as a scanned sheet's are (tools/scans.py).
    Every row says so with 'picture', since a figure may be misread. had: tags whose sizes are known. A page with nothing on it but one full-size scan is not for here."""
    import tempfile
    from pathlib import Path

    import pdfplumber
    import pypdfium2
    import scans
    raw, out, twice = pypdfium2.raw, {}, set()
    doc = pypdfium2.PdfDocument(path)
    try:
        with tempfile.TemporaryDirectory() as d:
            looked = 0
            for i in range(len(doc)):
                page = doc[i]
                size = page.get_width() * page.get_height()
                big = max(((r - l) * (t - b) / size for o in page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE], max_depth=4) for l, b, r, t in [o.get_bounds()]), default=0)
                text = page.get_textpage().get_text_range().upper() if big >= PICTURE else ''
                named = 'SCHEDULE' in text and re.search(r'DOOR|WINDOW', text)
                if big < PICTURE or not named and len(text.split()) >= FEW or looked == MOST:
                    continue
                looked += 1
                one = pypdfium2.PdfDocument.new()
                one.import_pages(doc, [i])
                one.save(Path(d) / 'one.pdf')
                one.close()
                scans.redraw(str(Path(d) / 'one.pdf'), str(Path(d) / 'seen.pdf'))
                with pdfplumber.open(Path(d) / 'seen.pdf') as seen:
                    said = (seen.pages[0].extract_text() or '').upper()
                    if not named and not ('SCHEDULE' in said and re.search(r'DOOR|WINDOW', said)):
                        continue
                    rows = [r for table in seen.pages[0].extract_tables() for r in rows_of(table).items()] or pictured(seen.pages[0]).items()
                    for tag, row in rows:
                        if tag not in had and out.setdefault(tag, row | {'picture': True}) != row | {'picture': True}:
                            twice.add(tag)
    finally:
        doc.close()
    return {tag: row for tag, row in out.items() if tag not in twice}


def tagged(words, openings, lines, rows, which=False):
    """[(opening, tag)]: each tag goes to the nearest door or window of its kind, and each opening takes one at most.
    which: give the tag's place in words instead.
    words: [(text, x, y)] in metres. lines: the walls, as [(start, end)]. A tag may be any the schedule lists, or look like one."""
    near = []
    for i, o in enumerate(openings):
        (ax, ay), (bx, by) = lines[o['wall']][:2]
        s = (o['at'] + o['width'] / 2) / math.dist((ax, ay), (bx, by))
        mid = ax + (bx - ax) * s, ay + (by - ay) * s
        other = TAG['window' if o['kind'] == 'door' else 'door']
        for j, (text, x, y) in enumerate(words):
            d = math.dist(mid, (x, y))
            if d <= REACH and (TAG[o['kind']].fullmatch(text) or text in rows and not other.fullmatch(text) and not text.isdigit()):
                near.append((d, i, j))
    out, used, given = [], set(), set()
    for d, i, j in sorted(near):
        if i not in given and j not in used:
            given.add(i); used.add(j); out.append((i, j if which else words[j][0]))
    return out


POST = 0.15  # metres: panes no further apart than this may be one window, with a post between them


def panes(lv, words, lines, rows):
    """A window drawn as several panes, with a post or a line between them, comes out as several windows. Where one tag stands at the middle of
    a row of panes and not of any one, the row is one window. Two tags over a row share it out. And where a column or a cupboard stands in front
    of a window, the glass that shows is less than the schedule says: when it ends where that width, laid out from the tag, ends, that is the window."""
    tags = [w for w in words if TAG['window'].fullmatch(w[0])]
    drop = lambda gone: lv.update(openings=[o for o in lv['openings'] if not any(o is q for q in gone)])
    for wall in {o['wall'] for o in lv['openings'] if o['kind'] == 'window'}:
        a, b = lines[wall][:2]
        L = math.dist(a, b)
        u = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        at = sorted((s, t) for t, x, y in tags for s, d in [((x - a[0]) * u[0] + (y - a[1]) * u[1], (y - a[1]) * u[0] - (x - a[0]) * u[1])] if abs(d) < REACH and 0 < s < L)
        on = lambda: sorted((o for o in lv['openings'] if o['wall'] == wall and o['kind'] == 'window'), key=lambda o: o['at'])
        for s, t in at:
            lo, hi = (s - rows[t]['width'] / 2, s + rows[t]['width'] / 2) if t in rows else (0, 0)
            own = [o for o in on() if o['at'] < hi - 0.05 and o['at'] + o['width'] > lo + 0.05]
            ends = own and (own[0]['at'] - lo, hi - own[-1]['at'] - own[-1]['width'])
            if own and min(ends) > -0.05 and min(ends) < 0.05 and (len(own) > 1 or max(ends) > 0.1) and lo > -0.05 and hi < L + 0.05:
                own[0].update(at=round(max(0, lo), 3), width=round(hi - lo, 3))
                drop(own[1:])
        at, row = [s for s, _ in at], on()
        runs = []
        for o in row:
            if runs and o['at'] - runs[-1][-1]['at'] - runs[-1][-1]['width'] <= POST:
                runs[-1].append(o)
            else:
                runs.append([o])
        for run in runs:
            here = [s for s in at if run[0]['at'] - 0.1 < s < run[-1]['at'] + run[-1]['width'] + 0.1]
            for s in here:
                own = [o for o in run if min(here, key=lambda t: abs(t - o['at'] - o['width'] / 2)) == s]
                if len(own) < 2:
                    continue
                low, high = own[0]['at'], own[-1]['at'] + own[-1]['width']
                if abs((low + high) / 2 - s) < 0.12 and high - low <= 6:
                    own[0].update(at=round(low, 3), width=round(high - low, 3))
                    drop(own[1:])


def repeats(lv, words, lines, rows):
    """Windows with one tag are one window, drawn again: where most of a tag's windows were measured alike, the others take that
    width, and a tag on an outside wall with no window at it gets one. Only where the tags sit at the middle of their windows,
    which the ones measured alike show. Returns a note for each window placed from its tag alone.
    ponytail: windows only. Doors of one tag came out up to 17 cm apart in hand-checked floors, so theirs prove nothing."""
    along = lambda o, x, y: (lambda a, b, L: ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / L)(*lines[o['wall']][:2], math.dist(*lines[o['wall']][:2]))
    n, notes = len(lv['outline']), []
    words = [w for w in words if TAG['window'].fullmatch(w[0])]
    at = {}  # tag: [(opening, where the tag is along its wall)]
    openings = [o for o in lv['openings'] if o['kind'] == 'window']
    placed = tagged(words, openings, lines, rows, which=True)
    for i, j in placed:
        at.setdefault(words[j][0], []).append((openings[i], along(openings[i], *words[j][1:])))
    for tag, found in at.items():
        alike = max(([(o, s) for o, s in found if abs(o['width'] - w['width']) < 0.03] for w, _ in found), key=len)
        if len(alike) < 3 or any(abs(o['at'] + o['width'] / 2 - s) > 0.12 for o, s in alike):
            continue
        width, like = sorted(o['width'] for o, _ in alike)[len(alike) // 2], alike[0][0]
        free = lambda wall, s0, s1, but: not any(o is not but and o['wall'] == wall and o['at'] < s1 - 0.05 and o['at'] + o['width'] > s0 + 0.05 for o in lv['openings'])
        for o, s in found:
            if o['width'] < width - 0.03 and free(o['wall'], s - width / 2, s + width / 2, o):  # part of its glass was hidden by something drawn over it
                o.update(at=round(max(0, s - width / 2), 3), width=width)
        for j, (t, x, y) in enumerate(words):
            if t != tag or j in {k for _, k in placed}:
                continue
            for wall in [i for i in range(n) if not any(c['wall'] == i for c in lv.get('curves') or [])]:
                a, b = lines[wall][:2]
                L, s = math.dist(a, b), along({'wall': wall}, x, y)
                off = abs((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])) / L
                if off < 0.6 and width / 2 <= s <= L - width / 2 and free(wall, s - width / 2, s + width / 2, None):
                    lv['openings'].append({**like, 'wall': wall, 'at': round(s - width / 2, 3), 'width': width, 'from': 'tag'})
                    notes.append(f'window {tag} at {x:.1f}, {y:.1f}: placed from its tag, its glass was not found')
                    break
    return notes


def untagged(lv, placed):
    """Where a drawing tags its windows, glass with no tag is no window, unless a line across the wall closes it at both ends as a window is
    drawn: on 12 hand-checked office floors 2 of 48 were one. It is left out, and said."""
    windows = [i for i, o in enumerate(lv['openings']) if o['kind'] == 'window']
    tags = [i for i, _ in placed if i in windows]
    if len(tags) < 3 or len(tags) * 2 < len(windows):
        return []
    out = [i for i in windows if i not in tags and lv['openings'][i].get('from') == 'lines' and not lv['openings'][i].get('framed')]
    bare = [o for i, o in enumerate(lv['openings']) if i in windows and i not in tags and i not in out]
    lv['openings'] = [o for i, o in enumerate(lv['openings']) if i not in out]
    return ([f'{len(out)} window(s) left out: glass is drawn there, but no tag like the others have'] if out else []) + ([f'{len(bare)} window(s) have no tag, as the others have'] if bare else [])


def apply(lv, words, lines, rows):
    """Write the tags on the level's openings and give them their schedule's sizes, the middle staying where it was measured.
    What to check: a tag with no row, and a row that is far from what the plan shows."""
    plain = lambda t: re.sub(r'[-.\s]', '', t)  # W11 on the plan is W-11 in the schedule
    known = {plain(t): row for t, row in rows.items()}
    rows = rows | {t: known[plain(t)] for t, *_ in words if plain(t) in known and any(k.fullmatch(t) for k in TAG.values())}
    panes(lv, words, lines, rows)
    doubts = repeats(lv, words, lines, rows)
    placed = tagged(words, lv['openings'], lines, rows)
    for i, tag in placed:
        o = lv['openings'][i]
        o.update(tag=tag, sure=True)
        row = rows.get(tag)
        if not row:
            if any(TAG[o['kind']].fullmatch(t) for t in rows):  # a schedule of doors says nothing of windows
                doubts.append(f"{o['kind']} {tag}: it is not in the schedule")
            continue
        L, mid = math.dist(*lines[o['wall']][:2]), o['at'] + o['width'] / 2
        if abs(row['width'] - o['width']) > 0.15:
            doubts.append(f"{o['kind']} {tag}: the plan shows it {o['width']:.2f} m wide and the schedule says {row['width']:.2f} m, which was used")
        w = min(row['width'], L)
        o.update(at=round(min(max(0, mid - w / 2), L - w), 3), width=round(w, 3), height=row['height'])
        if o['kind'] == 'window' and 'sill' in row:
            o['sill'] = row['sill']
        if o['kind'] == 'door' and 'door' in row and not o.get('door'):  # what the plan's own swing shows comes first
            o['door'] = row['door']
    if seen := sorted({tag for _, tag in placed if rows.get(tag, {}).get('picture')}):
        doubts.append(f"the sizes of {', '.join(seen)}: they were read from a picture of the schedule, so a figure may be wrong")
    doubts += untagged(lv, placed)
    for o in lv['openings']:
        o.pop('framed', None)
    if any(o.get('opens') for o in lv['openings']):  # where doors are drawn with their swing, a bare gap needs a tag to be one: on hand-checked floors 0 of 5 without were
        lv['openings'] = [o for o in lv['openings'] if not (o['kind'] == 'door' and o.get('from') == 'lines' and not o.get('opens') and not o.get('tag') and not o.get('door'))]
    return doubts + missed(words, placed, lv['outline'], rows)


def missed(words, placed, outline, rows):
    """Tags of the schedule written on the plan that no door or window took: something is there that was not found."""
    from shapely.geometry import Point, Polygon
    near, left = Polygon(outline).buffer(REACH), Counter(tag for _, tag in placed)
    out = []
    for tag in sorted({t for t, *_ in words if t in rows}):
        at = [(x, y) for t, x, y in words if t == tag and near.contains(Point(x, y))]
        if len(at) > left[tag]:
            where = f' at {at[0][0]:.1f}, {at[0][1]:.1f}' if len(at) == 1 else ''
            out.append(f'{tag}{where}: written {len(at)} time(s) on the plan, but {left[tag]} found')
    return out
