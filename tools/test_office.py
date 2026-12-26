# /// script
# requires-python = ">=3.12"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "fonttools==4.63.0", "pillow==13.0.0", "reportlab==5.1.0", "shapely==2.2.0", "rapidocr==3.10.1", "onnxruntime==1.28.0"]
# ///
"""Drawings with a working office's habits:  uv run --quiet tools/test_office.py

A door schedule in pictures, windows of one width that are not of one height, toilet cubicles of thin panels, a screen of glass that is one
line, an outside wall in grey, and a door that stands in no wall at all. Made-up floors, no API key and no cost.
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

# a swing with no wall round it: it isn't built, and it isn't lost either
alone = json.loads(json.dumps(b))
lv = alone['levels'][0]
x, y = next(m['at'] for m in lv['rooms'][1:] if m['name'] != 'Toilets')
lv['fixtures'] = [f for f in lv['fixtures'] if math.dist(f['at'], (x, y)) > 2.5]
lv['walls'].append([[x - 0.45, y - 1.2], [x + 0.45, y - 1.2], 0.05])
lv['openings'].append({'wall': len(lv['outline']) + len(lv['walls']) - 1, 'at': 0, 'width': 0.9, 'height': 2.1, 'kind': 'door', 'door': 'single', 'hinge': 'start', 'opens': 'left'})
_, got, doubts = read(alone, {**OFFICE, 'bands': None})
left = [m for m in got['levels'][0].get('maybe', []) if len(m) == 4 and m[3] == 'door']
assert len(left) == 1 and math.dist([(left[0][0][k] + left[0][1][k]) / 2 for k in (0, 1)], (x, y - 1.2)) < 0.1, left
assert sum('stands in no wall' in m for m in doubts) == 1 and len(spots(got['levels'][0], 'door')) == len(spots(want, 'door')), doubts
print('ok  a door that stands in no wall is left out of the model, and listed with where it is and why')

# a wall 0.25 m thick with a shelf 0.25 m off its face is still a wall; the treads of a stair are none
line = lambda x, y0, y1, i: ((x, y0), (x, y1), 0.6, i)
wall = [line(0, 0, 6, 1), line(0.25, 0, 6, 2)]
found = [w[:3] for w in pdf_walls.pair_walls([*wall, line(0.5, 2, 3.4, 3)])]
assert [[0.125, 0.0], [0.125, 6.0], 0.25] in found, found
assert not pdf_walls.pair_walls([line(i * 0.28, 0, 1.2, i) for i in range(9)])
print('ok  a shelf as far from a wall as the wall is thick does not hide it, and a stair is still no wall')
