# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5", "fonttools==4.63.0"]
# ///
"""The floor plan benchmark: made-up floors drawn in several styles, with exact answers, and one command that scores a reader.

    uv run --quiet tools/benchmark.py draw                    # benchmark/drawings/*.pdf and benchmark/answers/*.json, always the same
    uv run --quiet tools/benchmark.py score <folder>          # scores <folder>/<name>.json against the answers
    uv run --quiet tools/benchmark.py score <folder> --show report.html     # and draws where each floor went wrong
    uv run --quiet tools/benchmark.py ours                    # reads them all with our own reader, no AI, and scores that
    uv run --quiet tools/benchmark.py ours --scan 200          # the same from scans of them, folded and askew, at so many dots per inch
    uv run --quiet tools/benchmark.py ours --floors 101-108    # the same on other floors, drawn on the spot: any numbers will do

benchmark/README.md says what an answer looks like and how the score is worked out.
"""
import html, json, math, random, subprocess, sys, tempfile, threading
from concurrent.futures import ThreadPoolExecutor
from itertools import groupby
from pathlib import Path

from shapely import unary_union
from shapely.geometry import LineString, Point, Polygon

from draw_building import PENS

ROOT = Path(__file__).resolve().parent.parent
HOME = ROOT / 'benchmark'
NEAR, WALL_NEAR = 0.5, 0.2  # metres: how far off a door or window may be, and a point of a wall

STYLES = {  # what a drawing office may do differently; the first is how tools/draw_building.py draws by itself
    'plain': {},
    'hatched': {'hatch': 0.12},
    'solid': {'fill': 0.75, 'units': 'cm'},
    'busy': {'finish': 0.03, 'inner_dims': True, 'hatch': 0.12, 'crowd': True},
    'bare': {'swings': False, 'tags': False, 'weight': 0.25},
    'patchy': {'every': 3, 'columns': 0.4, 'crowd': True},  # drawn by several hands: every third door has no swing, every third tag is missing
    'coloured': {'pens': PENS},  # printed in the colours of its layers, all lines of one weight
    'outlined': {'outlined': True},  # words exported as shapes, so there is no text in the file
    # a working office's set: posts in the windows, tags turned along the walls, two outside walls in grey, cubicles of thin panels, a glass screen that is one
    # line, beams overhead, a striped floor, a door schedule in pictures, and window heights that only the elevations show
    'office': {'hatch': 0.12, 'glass': 3, 'posts': 0.1, 'tags': 'along', 'panels': True, 'pale': (1, 3), 'beams': 0.1, 'bands': 0.15, 'pictured': True, 'views': 'long'},
}
OWN = {'office'}  # styles whose floors have more in them than the others', so with answers of their own


# ---------- the floors ----------

def floor(seed, office=False):
    """One made-up storey: rooms on both sides of a corridor, on a grid. The same seed gives the same floor on every computer.
    office: the same with toilets, a glass screen, and windows of one width that are not of one height."""
    r = random.Random(seed)
    pick = lambda a, z, step=0.05: round(a + step * int(r.random() * ((z - a) / step + 1)), 3)  # random() alone is promised to be the same everywhere
    nb = 2 + seed % 4
    bays = [pick(4.5, 7.5, 0.3) for _ in range(nb)]
    gx = [round(sum(bays[:i]), 3) for i in range(nb + 1)]
    low, hall, high = pick(4, 6.5, 0.1), pick(1.5, 2.4, 0.1), pick(4, 6.5, 0.1)
    W, y1, y2, H = gx[-1], low, round(low + hall, 3), round(low + hall + high, 3)
    cut = gx[-2] if seed % 3 == 1 else None  # an L: the last bay has no upper rooms
    outer, thin, thick = pick(0.2, 0.4), pick(0.1, 0.15), 0.2
    outline = [[0, 0], [W, 0], [W, H], [0, H]] if cut is None else [[0, 0], [W, 0], [W, y2], [cut, y2], [cut, H], [0, H]]
    n = len(outline)
    top = W if cut is None else cut
    walls = [[[0, y1], [W, y1], thick], [[0, y2], [top, y2], thick]]
    openings, rooms, fixtures, number, areas = [], [], [], 1, []
    lower, upper = 0, n - 2  # which outside wall carries the windows of each row of rooms
    names = ['Office', 'Meeting', 'Archive', 'Studio', 'Workshop', 'Library', 'Clinic', 'Kitchen', 'Print room', 'Lab']
    tags = {}

    def door(wall, at, w, sideways=None):
        kind = 'double' if w > 1.2 else 'single'
        openings.append({'wall': wall, 'at': round(at, 3), 'width': w, 'height': 2.1, 'kind': 'door', 'door': kind, **({} if kind == 'double' else {'hinge': 'start' if r.random() < 0.5 else 'end'}),
                         'opens': sideways, 'tag': tags.setdefault(('D', w), f"D{1 + sum(k[0] == 'D' for k in tags)}")})

    def window(wall, at, w):
        openings.append({'wall': wall, 'at': round(at, 3), 'width': w, 'height': 1.5, 'sill': 0.9, 'kind': 'window', 'tag': tags.setdefault(('W', w), f"W{1 + sum(k[0] == 'W' for k in tags)}")})

    for row, (a, z, y, side) in enumerate(((0, W, (0, y1), 'right'), (0, top, (y2, H), 'left'))):
        x, stops = a, [a]
        while z - x > 5.4:
            x = round(x + pick(2.6, 4.8, 0.1), 3)
            if z - x < 2.2:
                break
            stops.append(x)
        stops.append(z)
        for i, (x0, x1) in enumerate(zip(stops, stops[1:])):
            areas.append((x0, x1, *y, row, len(rooms)))
            if i:
                walls.append([[x0, y[0]], [x0, y[1]], thin])
            wide, room_wall = x1 - x0, n + row
            w = r.choice([0.8, 0.9, 1.0]) if wide < 5 or r.random() < 0.6 else 1.5
            door(room_wall, x0 + 0.35 + r.random() * (wide - w - 0.7), w, side)
            glass = r.choice([1.2, 1.8, 2.4]) if wide > 3.4 else 0.9
            at = (x0 + x1) / 2 - glass / 2
            window(lower if row == 0 else upper, at if row == 0 else top - at - glass, glass)
            wet = wide < 3.4 and r.random() < 0.6
            name = 'WC' if wet else names[int(r.random() * len(names))]
            rooms.append({'name': name, 'number': f'{number:03d}', 'at': [round((x0 + x1) / 2, 2), round((y[0] + y[1]) / 2, 2)]}); number += 1
            back = y[0] + 0.45 if row == 0 else y[1] - 0.45
            if wet:
                fixtures += [{'kind': 'wc', 'at': [round(x0 + 0.6, 2), round(back, 2)], 'size': [0.4, 0.65], 'rot': 180 if row == 0 else 0},
                             {'kind': 'basin', 'at': [round(x1 - 0.6, 2), round(back, 2)], 'size': [0.5, 0.4], 'rot': 180 if row == 0 else 0}]
            else:
                mid = (y[0] + y[1]) / 2 + (-0.9 if row == 0 else 0.9)
                fixtures += [{'kind': 'desk', 'at': [round((x0 + x1) / 2, 2), round(mid, 2)], 'size': [1.6, 0.8]}, {'kind': 'chair', 'at': [round((x0 + x1) / 2, 2), round(mid - 0.7, 2)], 'size': [0.5, 0.5]},
                             {'kind': 'cabinet', 'at': [round(x0 + 0.45, 2), round(mid, 2)], 'size': [0.45, 1.4]}]
    rooms.append({'name': 'Corridor', 'number': f'{number:03d}', 'at': [round(W / 2, 2), round((y1 + y2) / 2, 2)]})
    door(n - 1, H - (y1 + y2) / 2 - 0.5, 1.0, 'left')  # the way in, at the left end of the corridor
    if hall >= 1.8:
        window(1, (y1 + y2) / 2 - 0.45, 0.9)
    if office:
        fit_out(seed, areas, walls, openings, rooms, fixtures, n)
    grids = [{'name': chr(65 + i), 'x': x} for i, x in enumerate(gx)] + [{'name': str(i + 1), 'y': y} for i, y in enumerate((H, y2, y1, 0))]
    return {'name': f'Benchmark floor {seed}', 'wallThickness': outer, 'slab': 0.2, 'grids': grids,
            'levels': [{'name': 'Ground floor', 'height': 3, 'outline': outline, 'walls': walls, 'openings': openings, 'rooms': rooms, 'fixtures': fixtures}]}


def fit_out(seed, areas, walls, openings, rooms, fixtures, n):
    """What an office's floor has besides rooms: a row of toilet cubicles in the widest room, a glass screen with a door in the next, and windows of several heights."""
    r = random.Random(1000 + seed)
    tags = {}
    for o in openings:
        if o['kind'] == 'window':
            o['height'] = (1.2, 1.5, 1.8)[int(r.random() * 3)]
            o['sill'] = round(2.4 - o['height'], 2)
            o['tag'] = tags.setdefault((o['width'], o['height']), f'W{len(tags) + 1}')
        elif o['width'] > 1.2:
            o['height'] = 2.4
    wide = sorted(areas, key=lambda a: (-(a[1] - a[0]), a))
    x0, x1, y0, y1, row, k = wide[0]
    gone = lambda x0, x1, y0, y1: [fixtures.remove(f) for f in fixtures[:] if x0 < f['at'][0] < x1 and y0 < f['at'][1] < y1]
    gone(x0, x1, y0, y1)
    front, back = (y0 + 1.7, y0) if row == 0 else (y1 - 1.7, y1)
    count = int((x1 - x0) / 0.95)
    pitch = (x1 - x0) / count
    at = n + len(walls)
    walls.append([[x0, round(front, 3)], [x1, round(front, 3)], 0.05])
    for i in range(count):
        openings.append({'wall': at, 'at': round((i + 0.5) * pitch - 0.32, 3), 'width': 0.65, 'height': 2.1, 'kind': 'door', 'door': 'single', 'hinge': 'start' if i % 2 else 'end', 'opens': 'right' if row == 0 else 'left'})
        fixtures.append({'kind': 'wc', 'at': [round(x0 + (i + 0.5) * pitch, 2), round(back + (0.5 if row == 0 else -0.5), 2)], 'size': [0.4, 0.65], 'rot': 180 if row == 0 else 0})
        if i:
            walls.append([[round(x0 + i * pitch, 3), round(front, 3)], [round(x0 + i * pitch, 3), back], 0.05])
    rooms[k]['name'] = 'Toilets'
    for x0, x1, y0, y1, row, k in wide[1:]:
        for share in (0.62, 0.38, 0.7, 0.3):
            x = round(x0 + (x1 - x0) * share, 3)
            if all(not (o['at'] - 0.15 < x < o['at'] + o['width'] + 0.15) for o in openings if o['wall'] == n + row and x0 < o['at'] < x1):
                gone(x0, x1, y0, y1)
                walls.append([[x, y0], [x, y1], 0.02])
                openings.append({'wall': n + len(walls) - 1, 'at': round((y1 - y0) / 2 - 0.45, 3), 'width': 0.9, 'height': 2.1, 'kind': 'door', 'door': 'single', 'hinge': 'start', 'opens': 'left'})
                rooms[k]['at'][0] = round((x0 + x) / 2 if share > 0.5 else (x + x1) / 2, 2)
                return


SEEDS = range(1, 9)
names = lambda: [f'{s:02d}-{style}' for s in SEEDS for style in STYLES]
answer = lambda name: HOME / 'answers' / f"{name if name.split('-')[1] in OWN else name.split('-')[0]}.json"


def draw():
    import draw_building
    (HOME / 'drawings').mkdir(parents=True, exist_ok=True); (HOME / 'answers').mkdir(exist_ok=True)
    for s in SEEDS:
        for style, how in STYLES.items():
            b = floor(s, style in OWN)
            answer(f'{s:02d}-{style}').write_text(json.dumps(b, separators=(',', ':')) + '\n')
            out = HOME / 'drawings' / f'{s:02d}-{style}.pdf'
            draw_building.draw(b, out, None if how.get('tags', True) else [], how)
            out.with_suffix('.boxes.json').unlink()
    print(f'{len(names())} drawings of {len(SEEDS)} floors in {len(STYLES)} styles')


# ---------- the score ----------

def segments(lv):
    o = lv['outline']
    return [(o[i], o[(i + 1) % len(o)]) for i in range(len(o))] + [(w[0], w[1]) for w in lv.get('walls') or []]


def spots(lv, kind):
    out, segs = [], segments(lv)
    for op in lv.get('openings') or []:
        if (op.get('kind') or ('window' if op.get('sill') else 'door')) == kind:
            a, z = segs[op['wall']]
            t = (op['at'] + op['width'] / 2) / (math.dist(a, z) or 1)
            out.append((a[0] + (z[0] - a[0]) * t, a[1] + (z[1] - a[1]) * t))
    return out


def pairs(ref, got):
    """Each true opening with the nearest one read, nearest pairs first, none used twice."""
    free_r, free_g, out = set(range(len(ref))), set(range(len(got))), []
    for _, i, j in sorted((round(math.dist(p, q), 6), i, j) for i, p in enumerate(ref) for j, q in enumerate(got)):
        if math.dist(ref[i], got[j]) <= NEAR and i in free_r and j in free_g:
            free_r.discard(i); free_g.discard(j); out.append((i, j))
    return out, free_r, free_g


def cover(walls, others):
    """The points of these walls, 10 cm apart, that lie within reach of the others: (covered, all), and the stretches that do not."""
    near = unary_union([LineString(w) for w in others]).buffer(WALL_NEAR) if others else Polygon()
    hit = total = 0
    lost = []
    for a, z in walls:
        n = max(1, int(math.dist(a, z) / 0.1))
        at = lambda i: (a[0] + (z[0] - a[0]) * i / n, a[1] + (z[1] - a[1]) * i / n)
        on = [near.distance(LineString([at(i)] * 2)) < 1e-9 for i in range(n + 1)]
        hit += sum(on); total += len(on)
        for ok, run in groupby(range(n + 1), on.__getitem__):
            run = list(run)
            if not ok and len(run) > 1: # it ends halfway to the next point that is there
                lost.append((at(max(0, run[0] - 0.5)), at(min(n, run[-1] + 0.5))))
    return hit, total, lost


def f1(hit_r, all_r, hit_g, all_g):
    r, p = (hit_r / all_r if all_r else 1.0), (hit_g / all_g if all_g else (0.0 if all_r else 1.0))
    return 2 * r * p / (r + p) if r + p else 0.0


def off(R, G):
    """How far off, in millimetres, are the parts that were found: every 10 cm of every wall, outside walls too, from the middle line of the wall read there; the
    middle of each door and window; and its width. And metres of wall missed, and read where there is none."""
    out = {'walls': [], 'places': [], 'widths': []}
    r, g = segments(R), segments(G)
    read = unary_union([LineString(w) for w in g])
    for a, z in r:
        n = max(1, int(math.dist(a, z) / 0.1))
        away = [read.distance(Point(a[0] + (z[0] - a[0]) * i / n, a[1] + (z[1] - a[1]) * i / n)) for i in range(n + 1)]
        out['walls'] += [d * 1000 for d in away if d <= WALL_NEAR]
    for kind in ('door', 'window'):
        wide = lambda lv: [o['width'] for o in lv.get('openings') or [] if (o.get('kind') or ('window' if o.get('sill') else 'door')) == kind]
        P, Q = spots(R, kind), spots(G, kind)
        for i, j in pairs(P, Q)[0]:
            out['places'].append(math.dist(P[i], Q[j]) * 1000)
            out['widths'].append(abs(wide(R)[i] - wide(G)[j]) * 1000)
    long = lambda lost: sum(math.dist(*w) for w in lost)
    return out, long(cover(r, g)[2]), long(cover(g, r)[2])


def share_of(v, q):
    """The value that this share of them stays within, in whole numbers."""
    return f'{sorted(v)[min(len(v) - 1, int(q * len(v)))]:.0f}' if v else '-'


def in_mm(floors):
    """The same as a table, for floors as (true one, what was read or None)."""
    all_, missed, extra, spots_ = {'walls': [], 'places': [], 'widths': []}, 0, 0, [0, 0, 0]
    for R, G in floors:
        for kind in ('door', 'window'):
            P, Q = spots(R, kind), spots(G, kind) if G else []
            spots_ = [a + b for a, b in zip(spots_, (len(P), *map(len, pairs(P, Q)[1:])))]
        if not G:
            missed += sum(math.dist(*w) for w in segments(R))
            continue
        one, m, e = off(R, G)
        missed, extra = missed + m, extra + e
        for k in all_:
            all_[k] += one[k]
    total = sum(math.dist(*w) for R, _ in floors for w in segments(R))
    return '\n'.join(['| How far off, in mm | Half are within | 95% are within | Missed | Not there |', '|---|---|---|---|---|',
                      f"| Walls | {share_of(all_['walls'], 0.5)} | {share_of(all_['walls'], 0.95)} | {missed:.0f} of {total:.0f} m | {extra:.0f} m |",
                      f"| Doors and windows, the middle | {share_of(all_['places'], 0.5)} | {share_of(all_['places'], 0.95)} | {spots_[1]} of {spots_[0]} | {spots_[2]} |",
                      f"| Doors and windows, the width | {share_of(all_['widths'], 0.5)} | {share_of(all_['widths'], 0.95)} | | |"])


def rooms_of(b, lv):
    t = b.get('wallThickness', 0.2)
    o = lv['outline']
    bodies = [LineString([a, z]).buffer(k / 2, cap_style='square') for (a, z), k in zip(segments({'outline': o}), lv.get('sides') or [t] * len(o))]
    bodies += [LineString(w[:2]).buffer((w[2] if len(w) > 2 and w[2] else t) / 2, cap_style='square') for w in lv.get('walls') or [] if math.dist(w[0], w[1]) > 0.01]
    left = Polygon(o).buffer(0).difference(unary_union(bodies).buffer(0.02).buffer(-0.02))
    return [p for p in getattr(left, 'geoms', [left]) if p.area > 1]


def score_floor(ref, got):
    """One floor's score, and what went wrong. `got` is None when the reader gave nothing."""
    R = ref['levels'][0]
    G = (got.get('levels') or [None])[0] if got else None
    if not G or len(G.get('outline') or []) < 3:
        n = lambda k: len(spots(R, k))
        return {'score': 0.0, 'walls': 0.0, 'doors': 0.0, 'windows': 0.0, 'rooms': 0.0, 'read': False, 'missed': {'doors': n('door'), 'windows': n('window')}}, None
    inner = lambda lv: segments(lv)[len(lv['outline']):]
    (hr, nr, lost), (hg, ng, extra) = cover(inner(R), inner(G)), cover(inner(G), inner(R))
    out, wrong = {'walls': f1(hr, nr, hg, ng), 'read': True, 'missed': {}, 'extra': {}}, {'lost': lost, 'extra': extra, 'spots': []}
    for kind in ('door', 'window'):
        r, g = spots(R, kind), spots(G, kind)
        hits, free_r, free_g = pairs(r, g)
        out[kind + 's'] = f1(len(hits), len(r), len(hits), len(g))
        out['missed'][kind + 's'], out['extra'][kind + 's'] = len(free_r), len(free_g)
        wrong['spots'] += [(r[i], kind, 'missed') for i in free_r] + [(g[j], kind, 'extra') for j in free_g]
    true, read = rooms_of(ref, R), rooms_of(got, G)
    out['rooms'] = sum(any(t.intersection(q).area / t.union(q).area > 0.9 for q in read) for t in true) / len(true)
    out['score'] = (out['walls'] + out['doors'] + out['windows']) / 3
    return out, wrong


def score(folder, show=None):
    results, pictures, both = {}, [], []
    for name in names():
        ref = json.loads(answer(name).read_text())
        try:
            got = json.loads((Path(folder) / f'{name}.json').read_text())
            results[name], wrong = score_floor(ref, got)
        except (OSError, ValueError):  # no answer, or not one that can be read
            results[name], wrong = score_floor(ref, None)
        except (KeyError, IndexError, TypeError, AttributeError) as e:
            print(f'{name}: the answer is not in the right form ({type(e).__name__}: {e}), so it counts as not read')
            results[name], wrong = score_floor(ref, None)
        pictures.append((name, ref, wrong, results[name]))
        both.append((ref['levels'][0], got['levels'][0] if results[name]['read'] else None))
    mean = lambda rows, k: sum(r[k] for r in rows) / len(rows)
    lines = ['| Style | Floors | Read | Score | Walls | Doors | Windows | Rooms |', '|---|---|---|---|---|---|---|---|']
    for style in [*STYLES, 'All']:
        rows = [r for n, r in results.items() if style in ('All', n.split('-')[1])]
        lines.append(f"| {style} | {len(rows)} | {sum(r['read'] for r in rows)} | " + ' | '.join(f'{mean(rows, k):.2f}' for k in ('score', 'walls', 'doors', 'windows', 'rooms')) + ' |')
    lines += ['', in_mm(both)]
    print('\n'.join(lines))
    if show:
        Path(show).write_text(report(pictures))
        print(f'What went wrong, floor by floor: {show}')
    return '\n'.join(lines), {n: {k: round(v, 3) if isinstance(v, float) else v for k, v in r.items()} for n, r in results.items()}


def report(pictures):
    cards = []
    for name, ref, wrong, r in sorted(pictures, key=lambda p: p[3]['score']):
        lv = ref['levels'][0]
        xs, ys = [p[0] for p in lv['outline']], [p[1] for p in lv['outline']]
        P = lambda p: f'{p[0] - min(xs) + 1:.2f} {max(ys) - p[1] + 1:.2f}'
        line = lambda a, z, c: f'<path class="{c}" d="M{P(a)}L{P(z)}"/>'
        svg = ''.join(line(a, z, 'true') for a, z in segments(lv))
        svg += ''.join(f'<circle class="ok" cx="{P(p).split()[0]}" cy="{P(p).split()[1]}" r=".16"/>' for k in ('door', 'window') for p in spots(lv, k))
        if wrong:
            svg += ''.join(line(a, z, c) for c in ('lost', 'extra') for a, z in wrong[c])
            svg += ''.join(f'<circle class="{w}" cx="{P(p).split()[0]}" cy="{P(p).split()[1]}" r=".34"><title>{k} {w}</title></circle>' for p, k, w in wrong['spots'])
        said = 'not read' if not r['read'] else ', '.join(f"{n} {k if n > 1 else k[:-1]} {w}" for w in ('missed', 'extra') for k, n in r[w].items() if n) or 'every door and window right'
        cards.append(f'<figure><svg viewBox="0 0 {max(xs) - min(xs) + 2:.2f} {max(ys) - min(ys) + 2:.2f}">{svg}</svg><figcaption><b>{html.escape(name)}</b> {r["score"]:.2f}<br>{said}</figcaption></figure>')
    return ('<!doctype html><meta charset="utf-8"><title>Where the reader went wrong</title><style>body{font:15px/1.45 system-ui;margin:24px;color:#161817;background:#fff}'
            'main{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:28px 24px}figure{margin:0}svg{width:100%;height:auto}path{fill:none;stroke-width:.12}'
            '.true{stroke:#b9bfbc}.lost{stroke:#c0391b;stroke-width:.26}.extra{stroke:#2a63ad;stroke-width:.2}circle{fill:none;stroke-width:.12}circle.ok{fill:#b9bfbc}circle.missed{stroke:#c0391b}'
            'i{display:inline-block;width:22px;height:5px;margin:0 6px 3px 14px}</style><h1>Where the reader went wrong</h1><p>Worst first. '
            '<i style="background:#b9bfbc"></i>the true floor <i style="background:#c0391b"></i>missed <i style="background:#2a63ad"></i>read, but not there</p><main>' + ''.join(cards) + '</main>')


# ---------- our own reader ----------

def ours(keep=None, dpi=None):
    """Reads every drawing with tools/read_drawing.py and no AI, from the PDF alone, as an upload is read."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(keep or tmp).resolve(); out.mkdir(exist_ok=True)
        one_at_a_time = threading.Lock()

        def one(name):
            job = Path(tmp) / f'job-{name}'; job.mkdir()
            if dpi:
                import pretend_scan
                k = [f'{s:02d}-{y}' for s in SEEDS for y in sorted(STYLES) if (y in OWN) == (name.split('-')[1] in OWN)].index(name)  # a new style turns no old sheet
                with one_at_a_time:  # the PDF library takes no two threads
                    pretend_scan.scan(HOME / 'drawings' / f'{name}.pdf', job / 'input.pdf', dpi, turn=(1.2, -0.7, 0.4, -1.6)[k % 4], seed=k, colour='-coloured' in name)
            else:
                (job / 'input.pdf').write_bytes((HOME / 'drawings' / f'{name}.pdf').read_bytes())
            subprocess.run([sys.executable, str(ROOT / 'tools/read_drawing.py'), str(job), '--lines', '--yes'], capture_output=True)
            if (job / 'building.json').exists():
                (out / f'{name}.json').write_bytes((job / 'building.json').read_bytes())
            return name, json.loads((job / 'status.json').read_text()).get('error')
        with ThreadPoolExecutor(4) as ex:
            why = {n: e for n, e in ex.map(one, names()) if e}
        for e in sorted(set(why.values())):
            print(f'{sum(v == e for v in why.values())} not read: {e}')
        return score(out, '--show' in sys.argv and sys.argv[sys.argv.index('--show') + 1])


if __name__ == '__main__':
    if '--floors' in sys.argv:  # floors nobody has worked on: a clean test of a reader made with the published ones in view
        first, last = map(int, sys.argv[sys.argv.index('--floors') + 1].split('-'))
        SEEDS, HOME = range(first, last + 1), Path(tempfile.mkdtemp())
        draw()
    what = sys.argv[1] if len(sys.argv) > 1 else ''
    if what == 'draw':
        draw()
    elif what == 'score' and len(sys.argv) > 2:
        score(sys.argv[2], sys.argv[4] if '--show' in sys.argv else None)
    elif what == 'ours':
        table, floors = ours(sys.argv[sys.argv.index('--keep') + 1] if '--keep' in sys.argv else None, int(sys.argv[sys.argv.index('--scan') + 1]) if '--scan' in sys.argv else None)
        if '--save' in sys.argv:
            (HOME / 'results.json').write_text(json.dumps({'reader': 'tools/read_drawing.py --lines', 'floors': floors}, indent=1) + '\n')
        if '--check' in sys.argv:  # the published result, on this computer too
            assert table in (HOME / 'README.md').read_text(), 'this is not the table in benchmark/README.md'
            assert floors == json.loads((HOME / 'results.json').read_text())['floors'], 'these are not the floors in benchmark/results.json'
            print('ok  the same as published')
    else:
        raise SystemExit(__doc__)
