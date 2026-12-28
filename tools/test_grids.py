# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Unusual grids, and none:  uv run --quiet tools/test_grids.py

The demo clinic is drawn with grid lines put in between later (A', B.1, 1.1), at an angle on its sheet, with all its words at that
angle too, and with no grid. Each time it must come back as it went in: every wall, door, window and room, to within 6 cm.
No API key and no cost.
"""
import argparse, contextlib, io, json, math, os, subprocess, sys, tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pdfplumber

import draw_building
import read_drawing as rd

ROOT = Path(__file__).resolve().parent.parent
CLINIC = json.loads((ROOT / 'public/samples/clinic.json').read_text())


def clinic(names=None):
    b = json.loads(json.dumps(CLINIC))
    b['grids'] = [] if names is None else [{**g, 'name': names.get(g['name'], g['name'])} for g in b['grids']]
    return b


CASES = {  # the building, how it is drawn, whether the plans' places are told (as a model tells them), and whether AI reads the walls
    'lines put in between: A, A\', B.1, D by 1, 1.1, 3, 4': (clinic({'B': "A'", 'C': 'B.1', '2': '1.1'}), {}, False, False),
    'at 17 degrees on its sheet': (clinic({}), {'turn': 17}, False, False),
    'at 17 degrees, and its words with it': (clinic({}), {'turn': 17, 'words': 'along'}, False, False),
    'at -31 degrees, its place told': (clinic({}), {'turn': -31}, True, False),
    'at 40 degrees, lines in between, read by a stand-in for the AI': (clinic({'B': "A'"}), {'turn': 40}, True, True),
    'no grid': (clinic(), {'dims': 'walls'}, False, False),
    'no grid, its place told': (clinic(), {'dims': 'walls', 'units': 'ft'}, True, False),
}


def read(name):
    b, how, told, ai = CASES[name]
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
        job = rd.Job(Path(d), cap=0)
        draw_building.draw(b, job.dir / 'input.pdf', None, how)
        model = subprocess.Popen([sys.executable, ROOT / 'tools/test_models.py', '--serve', Path(d) / 'not-this.pdf'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) if ai else None
        if model:
            url = model.stdout.readline().strip()
            os.environ['DRAWING_MODELS'] = f'sort={url},walls={url},furniture={url}'
        try:
            rd.run(job, argparse.Namespace(boxes=job.dir / 'input.boxes.json' if told else None, only=None, stop_after=None, yes=True, cap=0, lines=not ai))
        finally:
            if model:
                model.stdin.close(); model.wait()
        got = json.loads((job.dir / 'building.json').read_text())
        faces = {}
        for i, lv in enumerate(got['levels']):  # on the sheet as it was drawn, ten points along the walls' faces: how far is each from a line of a wall
            s, lines = lv['sheet'], [l for l in pdfplumber.open(job.dir / 'input.pdf').pages[lv['sheet']['page'] - 1].lines if l['linewidth'] > 0.5]
            a = math.radians(s['paper'].get('turn', 0))
            for p, z, t in [(w[0], w[1], w[2]) for w in lv['walls']]:
                L = math.dist(p, z)
                x, y = p[0] + (z[0] - p[0]) * 0.02 - (z[1] - p[1]) / L * t / 2, p[1] + (z[1] - p[1]) * 0.02 + (z[0] - p[0]) / L * t / 2
                at = ((s['paper']['at'][0] + (x * math.cos(a) - y * math.sin(a)) * s['paper']['scale']) * 72 / 25.4, (s['paper']['at'][1] - (x * math.sin(a) + y * math.cos(a)) * s['paper']['scale']) * 72 / 25.4)
                ends = lambda l: [(q[0], q[1]) for q in l['pts']]
                faces[i] = max(faces.get(i, 0), min(rd.pdf_walls.seg_dist(at, *ends(l)[:2]) for l in lines) / (s['paper']['scale'] * 72 / 25.4))
        return name, got, job.s, faces


def parts(b, lv, dx=0, dy=0):
    """Everything on a floor by its place, whatever order it was found in."""
    o = lv['outline']
    walls = [(o[i], o[(i + 1) % len(o)]) for i in range(len(o))] + [tuple(w[:2]) for w in lv['walls']]
    move = lambda p: (p[0] + dx, p[1] + dy)
    out = [('wall', *(sorted([move(a), move(z)]))) for a, z in walls]
    for q in lv['openings']:
        a, z = walls[q['wall']]
        P = lambda s: move(tuple(a[k] + (z[k] - a[k]) * s / math.dist(a, z) for k in (0, 1)))
        out.append((q['kind'], *sorted([P(q['at']), P(q['at'] + q['width'])])))
    return out + [(f"room {r.get('number')} {r['name']}", move(r['at'])) for r in lv['rooms']]


def far(p, q):
    """How far apart two parts are, or None when they are not the same kind of thing."""
    if p[0] != q[0]:
        return None
    turned = max(math.dist(a, b) for a, b in zip(p[1:], reversed(q[1:])))
    return min(turned, max(math.dist(a, b) for a, b in zip(p[1:], q[1:])))


if __name__ == '__main__':
    with ProcessPoolExecutor(min(4, os.cpu_count() or 2)) as ex:
        for name, got, s, faces in ex.map(read, CASES):
            b, how, told, ai = CASES[name]
            assert not s.get('warning') and not s.get('left_out') and s['cost'] == 0, (name, s)
            half = 0 if b['grids'] else b['wallThickness'] / 2  # with no grid, zero is the outer face of the building's corner
            worst = 0
            for lv, back in zip(b['levels'], got['levels'], strict=True):
                want, have = parts(b, lv, half, half), parts(b, back)
                off = [min((d for q in have if (d := far(p, q)) is not None), default=99) for p in want]
                small = lambda p: 0.06 if not p[0].startswith('room') and p[0] != 'wall' else 0.2  # a wall may end at the face of the one it meets
                assert len(want) == len(have) and all(d < small(p) for p, d in zip(want, off)), (name, lv['name'], [(p, round(d, 3)) for p, d in zip(want, off) if d >= small(p)], len(want), len(have))
                worst = max(worst, *(d for p, d in zip(want, off) if p[0] in ('door', 'window')))
            assert [g['name'] for g in got['grids']] == [g['name'] for g in sorted(b['grids'], key=lambda g: ('y' in g, g.get('x', 0), g.get('y', 0)))], (name, got['grids'])
            assert all(d < 0.02 for d in faces.values()), (name, faces)  # traced back to the sheet as it was drawn
            assert all(('turn' in lv['sheet']['paper']) == bool(how.get('turn')) and abs(lv['sheet']['paper'].get('turn', 0) - how.get('turn', 0)) < 0.1 for lv in got['levels']), name
            assert all(any('no grid' in m for m in f['doubts']) == (not b['grids']) for f in s['floors']), (name, s['floors'])  # and it says so
            print(f"ok  {name}: both floors as they were drawn, doors and windows within {worst * 100:.0f} cm")
