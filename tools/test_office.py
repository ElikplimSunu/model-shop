# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "fonttools==4.63.0", "pillow==13.0.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5", "rapidocr==3.10.1", "onnxruntime==1.28.0"]
# ///
"""Drawings with a working office's habits:  uv run --quiet tools/test_office.py

A door schedule in pictures, windows of one width that are not of one height, toilet cubicles of thin panels, a screen of glass that is one
line, an outside wall in grey, outside walls drawn in their layers, and a door that stands in no wall at all. Made-up floors, no API key and no cost.
"""
import argparse, contextlib, io, json, math, sys, tempfile
from pathlib import Path

import pdfplumber

import benchmark
import draw_building
import pdf_walls
import read_drawing as rd
import schedules

OFFICE = benchmark.STYLES['office']


def read(b, how=OFFICE):
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
        job = rd.Job(Path(d), cap=0)
        draw_building.draw(json.loads(json.dumps(b)), job.dir / 'input.pdf', None, how)
        with pdfplumber.open(job.dir / 'input.pdf') as pdf:
            rows = schedules.schedules(pdf, job.dir / 'input.pdf')
        rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
        return rows, json.loads((job.dir / 'building.json').read_text()), job.s['floors'][0]['doubts']


def spots(lv, kind):
    """[(x, y, opening)] of one kind, in metres."""
    lines = [*zip(lv['outline'], lv['outline'][1:] + lv['outline'][:1]), *(w[:2] for w in lv['walls'])]
    at = lambda a, b, s: (a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s)
    return [(*at(*lines[o['wall']], (o['at'] + o['width'] / 2) / math.dist(*lines[o['wall']])), o) for o in lv['openings'] if o['kind'] == kind]


b = benchmark.floor(501, True)
want = b['levels'][0]
rows, got, doubts = read(b)
drawn = {tag: (int(w) / 1000, int(h) / 1000) for tag, w, h, *_ in draw_building.schedule_of(b)[0][2:]}
assert {t: (r['width'], r['height']) for t, r in rows.items()} == drawn, (rows, drawn)
print(f'ok  a door schedule drawn as pictures: {len(drawn)} doors, each with the size written along it')

# doors stand close together on such a sheet, and a wide one's own width is as near to the door beside it
for seed in (2, 6, 14, 23, 37, 52):
    f = benchmark.floor(seed, True)
    with tempfile.TemporaryDirectory() as d:
        draw_building.draw(f, Path(d) / 'a.pdf', None, OFFICE)
        with pdfplumber.open(Path(d) / 'a.pdf') as pdf:
            sizes = {t: (r['width'], r['height']) for t, r in schedules.schedules(pdf, Path(d) / 'a.pdf').items()}
    listed = {t: (int(w) / 1000, int(h) / 1000) for t, w, h, *_ in draw_building.schedule_of(f)[0][2:]}
    assert sizes == listed, (seed, sizes, listed)
print('ok  six more such sheets: no door takes the size of the one beside it')

r, wrong = benchmark.score_floor(b, got)
assert r['walls'] == r['doors'] == r['windows'] == 1 and not any(r['missed'].values()) and not any(r['extra'].values()), r
cubicles = [w for w in want['walls'] if w[2] == 0.05]
assert len(cubicles) > 3 and any(w[2] == 0.02 for w in want['walls'])
print(f"ok  {len(cubicles)} panels of a row of cubicles, a glass screen and two grey outside walls are all found, and none of the beam or the striped floor")

glass = spots(want, 'window')
assert any(p[2]['width'] == q[2]['width'] and p[2]['height'] != q[2]['height'] for p in glass for q in glass), 'this floor has no two windows of one width and two heights'
for x, y, o in spots(got['levels'][0], 'window'):
    true = min(glass, key=lambda p: math.dist((x, y), p[:2]))[2]
    assert abs(o['height'] - true['height']) < 0.03 and abs(o['sill'] - true['sill']) < 0.03 and not o.get('assumed'), (o, true)
print(f'ok  {len(glass)} windows, some of one width and not of one height, each with the height the elevations show at its place')

# brick, block and plaster, each with its line and no hatching: between two windows that looks like more glass
clinic = json.loads((Path(__file__).resolve().parent.parent / 'public/samples/clinic.json').read_text())
for how in ({'skins': [0.03, 0.09]}, {'skins': [0.03], 'glass': 3}):
    for lv, back in zip(clinic['levels'], read(clinic, how)[1]['levels'], strict=True):
        there = [(x, y, o['width']) for x, y, o in spots({**lv, 'openings': [{**o, 'kind': 'window' if 'sill' in o else 'door'} for o in lv['openings']]}, 'window')]
        found = [(x, y, o['width']) for x, y, o in spots(back, 'window')]
        assert len(there) == len(found) and all(any(math.dist(p, q) < 0.05 for q in found) for p in there), (lv['name'], how, len(there), len(found))
print('ok  outside walls drawn in their layers: every window of the clinic is found, and none between them')

# the same with pens, as on a sheet of a public clinic (WBDG's sample): walls cut with a heavy pen, their layers with a hair, and windows in between.
# Three windows stand side by side, each with a frame and two panes of its own
import read_lines
from shapely.geometry import Point
OUT, BLOCK, STUD, IN = 0.12, 0.07, 0.019, -0.134
panes, four = [(2.5, 3.95), (3.98, 4.95), (4.98, 6.45), (9.0, 10.0)], []
for y in range(4):  # a wall for each side of a building, far apart
    along = lambda lo, hi, d, pen: four.append(((lo, 50 * y + d), (hi, 50 * y + d), pen, len(four)))
    across = lambda s, lo, hi, pen: four.append(((s, 50 * y + lo), (s, 50 * y + hi), pen, len(four)))
    for lo, hi in ((0, 2.5), (6.45, 9.0), (10.0, 12.0)):
        [along(lo, hi, d, pen) for d, pen in ((OUT, 0.79), (BLOCK, 0.29), (STUD, 0.29), (IN, 0.79))]
        [across(s, IN, OUT, 0.79) for s in (lo, hi)]
    for lo, hi in ((2.5, 6.45), (9.0, 10.0)):
        along(lo, hi, IN, 0.36)
    for lo, hi in panes:
        [along(lo, hi, d, 0.36) for d in (OUT, STUD)] + [along(lo + 0.05, hi - 0.05, d, 0.36) for d in (BLOCK, 0.095)]
        [across(s, STUD, BLOCK, 0.36) or across(s, 0.095, OUT, 0.36) for s in (lo, hi)] + [across(s, BLOCK, 0.095, 0.36) for s in (lo + 0.05, hi - 0.05)]
walls = [((0, 50 * y), (12, 50 * y), 0.254) for y in range(4)]
skins = [((0, 50 * y), (12, 50 * y), 0.06) for y in range(4, 10)]  # and six sides of which only the outer skin was read: they have nothing to tell of layers
four = read_lines.Lines(four + [((0, a[1] + d), (12, a[1] + d), 0.79, len(four) + 2 * i + (d > 0)) for i, (a, _, _) in enumerate(skins) for d in (-0.03, 0.03)])
for wall, solid in zip(walls, read_lines.layers(walls + skins, four, 1)):
    seen = [(lo, hi) for lo, hi, _ in read_lines.glazing(*wall, four, solid=solid)]
    assert len(seen) == len(panes) and all(max(abs(p[k] - q[k]) for k in (0, 1)) < 0.08 for p, q in zip(seen, panes)), seen
print('ok  a wall whose layers, faces and windows are drawn with three pens: three windows side by side and one alone, each with its width')

# a room at a corner whose only outside door stands beside a wall that is set back 0.3 m: no two pieces of one wall for the door to join. A porch, its front open between posts, stays out
main = [((0, 0), (12, 0), 0.3), ((12, 0), (12, 8), 0.3), ((12, 8), (0, 8), 0.3), ((0, 8), (0, 0), 0.3)]
corner = [((12, 0), (17, 0), 0.3), ((17, 0), (17, 5), 0.3), ((17, 5), (14.4, 5), 0.3), ((12.4, 4.7), (12, 4.7), 0.3)]
porch = [((2, 8), (2, 11), 0.3), ((7, 8), (7, 11), 0.3)] + [((x, 11), (x + 0.3, 11), 0.3) for x in (3.3, 4.9)]
walls, door = main + corner + porch, ((14.4, 5), (12.4, 5))
face = read_lines.find_outline(walls)
assert abs(face.area - 12.3 * 8.3) < 0.5, face.area
whole = read_lines.with_rooms(face, walls, [door])
assert abs(whole.area - face.area - 5 * 5.3) < 0.8 and whole.covers(face.buffer(-0.05)) and not whole.contains(Point(4.5, 10)), whole.wkt
print('ok  a corner room is not lost when its door joins no two pieces of one wall, and a porch is not taken for a room')

# a leaf with a glass pane is drawn in pieces, none from the hinge to the tip. It rests open against a wall that is nearer than the one it shuts in
swing, pane = ((0, 0), (0.91, 0), (0, 0.91), 0.91), [((0, 0.15), (0, 0.76), 0.3, 0)]
two = [((-3, -0.1), (5, -0.1), 0.2), ((-0.05, 0), (-0.05, 4), 0.1)]
assert [d[1] for d in read_lines.find_doors([swing], two, read_lines.Lines(pane))[0]] == [(0.91, 0)]
print('ok  a door whose leaf is drawn in pieces stands in the wall with the opening, not in the one it rests against')

# a long wall that stops 0.3 m short of the next at both ends, at a column or a lining, is held by the door that stands in it; the edge of a worktop, as long and as free, is not
hall = [((0, 0), (10, 0), 0.3), ((10, 0), (10, 8), 0.3), ((10, 8), (0, 8), 0.3), ((0, 8), (0, 0), 0.3)]
long_, top = [(0.45, 5), (9.55, 5), 0.12], [(0.45, 2), (9.55, 2), 0.12]
assert read_lines.connected([long_, top], hall, [((4, 5.06), (4.9, 5.06))]) == [long_] and read_lines.connected([long_, top], hall, []) == []
print('ok  a long wall that meets nothing stays where a door stands in it, and only there')

# a swing with no wall round it: it is built in a short wall of its own, and never sure
alone = json.loads(json.dumps(b))
lv = alone['levels'][0]
x, y = next(m['at'] for m in lv['rooms'][1:] if m['name'] != 'Toilets')
lv['fixtures'] = [f for f in lv['fixtures'] if math.dist(f['at'], (x, y)) > 2.5]
lv['walls'].append([[x - 0.45, y - 1.2], [x + 0.45, y - 1.2], 0.05])
lv['openings'].append({'wall': len(lv['outline']) + len(lv['walls']) - 1, 'at': 0, 'width': 0.9, 'height': 2.1, 'kind': 'door', 'door': 'single', 'hinge': 'start', 'opens': 'left'})
lv['walls'].append([[x - 0.26, y + 0.9], [x + 0.26, y + 0.9], 0.05]) # and a curl as small as those of a hand-drawn arrow, which is no door
lv['openings'].append({**lv['openings'][-1], 'wall': len(lv['outline']) + len(lv['walls']) - 1, 'width': 0.52})
_, got, doubts = read(alone, {**OFFICE, 'bands': None})
lv = got['levels'][0]
[(door, wall)] = [(o, w) for o in lv['openings'] for w in [([None] * len(lv['outline']) + lv['walls'])[o['wall']]] if o['kind'] == 'door' and w and math.dist(w[0], w[1]) < 1.2]
assert abs(door['width'] - 0.9) < 0.05 and door['door'] == 'single' and not door['sure'] and not wall[3]['sure'], (door, wall)
assert math.dist([(wall[0][k] + wall[1][k]) / 2 for k in (0, 1)], (x, y - 1.2)) < 0.1 and wall[2] == 0.1, wall
assert sum('stands in no wall' in m for m in doubts) == 1 and len(spots(lv, 'door')) == len(spots(want, 'door')) + 1, doubts
print('ok  a door that stands in no wall gets a short wall of its own, unsure, and the notes say where it is and why; a small curl gets none')

# a door that swings both ways has two swings in one place, and is one door
both = json.loads(json.dumps(b))
lv = both['levels'][0]
o = next(o for o in lv['openings'] if o['kind'] == 'door' and o['wall'] >= len(lv['outline']) and o['width'] > 0.85)
lv['openings'].append({**o, 'opens': 'right' if o['opens'] == 'left' else 'left'})
_, got, _ = read(both, {**OFFICE, 'bands': None})
assert len(spots(got['levels'][0], 'door')) == len(spots(want, 'door')), (len(spots(got['levels'][0], 'door')), len(spots(want, 'door')))
print('ok  a door that swings both ways is one door')

# a wall 0.25 m thick with a shelf 0.25 m off its face is still a wall; the treads of a stair are none
line = lambda x, y0, y1, i: ((x, y0), (x, y1), 0.6, i)
wall = [line(0, 0, 6, 1), line(0.25, 0, 6, 2)]
found = [w[:3] for w in pdf_walls.pair_walls([*wall, line(0.5, 2, 3.4, 3)])]
assert [[0.125, 0.0], [0.125, 6.0], 0.25] in found, found
assert not pdf_walls.pair_walls([line(i * 0.28, 0, 1.2, i) for i in range(9)])
print('ok  a shelf as far from a wall as the wall is thick does not hide it, and a stair is still no wall')
