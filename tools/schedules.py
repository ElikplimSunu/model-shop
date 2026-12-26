"""Door and window tags on a plan (D4, W2), and the schedules that give their sizes: for tools/read_drawing.py. No AI.

A schedule is a ruled table with a column of tags and a width and a height, or a size such as 900 x 2100. Where a tag on
the plan has a row in it, the row's sizes win over what was measured, because it is what the door is ordered from.
ponytail: ruled tables with text only; one drawn as pictures of each door type is not read.
"""
import math
import re
from collections import Counter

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


def schedules(pdf, path):
    """Every tag with its sizes, from the pages that name a schedule. A tag given two different sizes is left out: which is meant is a guess."""
    import pypdfium2
    out, twice, doc = {}, set(), pypdfium2.PdfDocument(path)  # its text comes in milliseconds a page; pdfplumber takes over a second on a full sheet
    named = [i for i in range(len(doc)) for t in [doc[i].get_textpage().get_text_range().upper()] if 'SCHEDULE' in t and re.search(r'DOOR|WINDOW', t)]
    doc.close()
    for page in (pdf.pages[i] for i in named):
        for table in page.extract_tables():
            for tag, row in rows_of(table).items():
                if out.setdefault(tag, row) != row:
                    twice.add(tag)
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
    """Where a drawing tags its windows, glass with no tag is no window: on 12 hand-checked office floors 2 of 48 were. It is left out, and said."""
    windows = [i for i, o in enumerate(lv['openings']) if o['kind'] == 'window']
    tags = [i for i, _ in placed if i in windows]
    if len(tags) < 3 or len(tags) * 2 < len(windows):
        return []
    out = [i for i in windows if i not in tags and lv['openings'][i].get('from') == 'lines']
    lv['openings'] = [o for i, o in enumerate(lv['openings']) if i not in out]
    return [f'{len(out)} window(s) left out: glass is drawn there, but no tag like the others have'] if out else []


def apply(lv, words, lines, rows):
    """Write the tags on the level's openings and give them their schedule's sizes, the middle staying where it was measured.
    What to check: a tag with no row, and a row that is far from what the plan shows."""
    doubts = repeats(lv, words, lines, rows)
    placed = tagged(words, lv['openings'], lines, rows)
    for i, tag in placed:
        o = lv['openings'][i]
        o.update(tag=tag, sure=True)
        row = rows.get(tag)
        if not row:
            if rows:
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
    doubts += untagged(lv, placed)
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
