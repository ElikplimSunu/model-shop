# /// script
# requires-python = ">=3.12"
# dependencies = ["pdfplumber==0.11.10", "pillow==12.3.0", "reportlab==5.1.0", "shapely==2.2.0"]
# ///
"""The drawing reader's free steps against drawings whose exact answers are known:  uv run --quiet tools/test_drawings.py

Draws the demo clinic (public/samples/clinic.json) as a CAD PDF with draw_building.py, then checks that the reader finds
its grid lines, scale and levels, and that the walls measured from the drawing's own lines have the right place and
thickness. No API key and no cost: it stops where Claude would start.
"""
import argparse, json, math, tempfile
from pathlib import Path

import pdfplumber

import draw_building, pdf_walls
import read_drawing as rd

ROOT = Path(__file__).resolve().parent.parent
b = json.loads((ROOT / 'public/samples/clinic.json').read_text())

with tempfile.TemporaryDirectory() as d:
    job = rd.Job(Path(d), cap=0)  # a cap of nothing: any paid call would stop the test
    boxes = draw_building.draw(b, job.dir / 'input.pdf')
    rd.run(job, argparse.Namespace(boxes=job.dir / 'input.boxes.json', only=None, stop_after='find', yes=False, cap=0))
    assert job.s['cost'] == 0 and not job.s.get('warning') and not job.s.get('left_out'), job.s
    assert len(job.s['found']) == len(b['levels'])

    floor = b.get('base', 0)
    pdf = pdfplumber.open(job.dir / 'input.pdf')
    for f, lv in zip(job.s['found'], b['levels']):
        assert abs(f['level'] - floor) < 0.005, (f['name'], f['level'], floor)
        floor += lv['height'] + b.get('slab', 0.2)
        # the grid, in metres from the reader's origin, which must be the building's own (line A, line 4)
        assert (f['LX'], f['LY']) == ('A', '4') and f['unit'] == 'mm', (f['LX'], f['LY'], f['unit'])
        X0, Y0, ppm = f['gx'][f['LX']], f['gy'][f['LY']], f['ppm']
        read = {n: (x - X0) / ppm for n, x in f['gx'].items()} | {n: (Y0 - y) / ppm for n, y in f['gy'].items()}
        want = {g['name']: g.get('x', g.get('y')) for g in b['grids']}
        assert read.keys() == want.keys() and all(abs(read[n] - want[n]) < 0.02 for n in want), (read, want)
        # walls from the lines: every inside wall found along its length (less its doors), within 1 cm and 5 mm of thickness
        segs = pdf_walls.strokes(pdf.pages[f['page'] - 1], f['box'], X0, Y0, ppm)
        found = pdf_walls.pair_walls(segs)
        for a, z, t in lv['walls']:
            n = max(1, round(math.dist(a, z) / 0.1))
            at = [(a[0] + (z[0] - a[0]) * i / n, a[1] + (z[1] - a[1]) * i / n) for i in range(n + 1)]
            hit = [any(pdf_walls.seg_dist(p, w[0], w[1]) < 0.02 and abs(w[2] - t) < 0.005 for w in found) for p in at]
            assert sum(hit) / len(hit) > 0.9, (f['name'], a, z, t, sum(hit) / len(hit))
        print(f"ok  {f['name']}: grid, scale ({ppm:.2f} pt per metre) and level right, {len(lv['walls'])} inside walls measured")
