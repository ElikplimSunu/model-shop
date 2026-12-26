# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["ezdxf==1.4.5", "pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0"]
# ///
"""Curved walls, read from drawings whose exact answers are known:  uv run --quiet tools/test_curves.py

Three made-up floors are drawn as a PDF and as a DXF by draw_building.py and read back from their lines alone: a house with a round
end and a curved inside wall, the same with no grid line beyond its round end, and one with a rounded corner that runs on smoothly from its two sides and a side that bends inwards.
Every wall must lie where it was drawn, straight or curved, and every door and window must be found on it. No API key and no cost.
"""
import argparse, json, math, shutil, tempfile
from pathlib import Path

import draw_building
import read_drawing as rd
from curves import Curve

DOOR = {'height': 2.1, 'kind': 'door', 'door': 'single'}
WINDOW = {'height': 1.5, 'sill': 0.8, 'kind': 'window'}
ROUND = {'name': 'Round end', 'wallThickness': 0.23, 'levels': [{'name': 'Ground floor', 'height': 3, 'outline': [[0, 0], [9, 0], [9, 7], [0, 7]],
    'walls': [[[5, 0], [5, 4.2], 0.12], [[5, 4.2], [0, 4.2], 0.12], [[5, 4.2], [5, 7], 0.12]], 'curves': [{'wall': 1, 'bow': -2.2}, {'wall': 6, 'bow': -0.8}],
    'rooms': [{'name': 'Living room', 'at': [10, 3.5]}, {'name': 'Bedroom', 'at': [2.5, 2]}, {'name': 'Kitchen', 'at': [2.5, 5.6]}],
    'openings': [{**DOOR, 'wall': 0, 'at': 6.4, 'width': 1, 'hinge': 'start', 'opens': 'left', 'tag': 'D1'}, {**WINDOW, 'wall': 1, 'at': 1.6, 'width': 1.8, 'tag': 'W1'}, {**WINDOW, 'wall': 1, 'at': 5.2, 'width': 1.8, 'tag': 'W1'},
                 {**WINDOW, 'wall': 0, 'at': 1.7, 'width': 1.5, 'tag': 'W2'}, {**WINDOW, 'wall': 3, 'at': 0.8, 'width': 1.2, 'tag': 'W3'},
                 {**DOOR, 'wall': 4, 'at': 2.8, 'width': 0.9, 'hinge': 'end', 'opens': 'left', 'tag': 'D2'}, {**DOOR, 'wall': 6, 'at': 1, 'width': 0.9, 'hinge': 'start', 'opens': 'right', 'tag': 'D2'}]}],
    'grids': [{'name': 'A', 'x': 0}, {'name': 'B', 'x': 5}, {'name': 'C', 'x': 9}, {'name': 'D', 'x': 11.2}, {'name': '1', 'y': 7}, {'name': '2', 'y': 0}]}
R = 3  # the rounded corner, a quarter of a circle
CORNER = {'name': 'Round corner', 'wallThickness': 0.2, 'levels': [{'name': 'Ground floor', 'height': 3, 'outline': [[0, 0], [12, 0], [12, 8 - R], [12 - R, 8], [0, 8]],
    'walls': [[[6, 0], [6, 8], 0.1]], 'curves': [{'wall': 2, 'bow': -R * (1 - math.sqrt(0.5))}, {'wall': 4, 'bow': 1.1}],
    'rooms': [{'name': 'Office', 'at': [9, 3]}, {'name': 'Shop', 'at': [3.5, 3]}],
    'openings': [{**DOOR, 'wall': 0, 'at': 2, 'width': 0.9, 'hinge': 'end', 'opens': 'left'}, {**WINDOW, 'wall': 2, 'at': 1.2, 'width': 2}, {**DOOR, 'wall': 5, 'at': 3, 'width': 0.8, 'hinge': 'start', 'opens': 'right'},
                 {**DOOR, 'wall': 4, 'at': 3.2, 'width': 1, 'hinge': 'start', 'opens': 'right'}]}],
    'grids': [{'name': 'A', 'x': 0}, {'name': 'B', 'x': 6}, {'name': 'C', 'x': 12}, {'name': '1', 'y': 8}, {'name': '2', 'y': 0}]}


def walls(b):
    """[(points along it every few centimetres, thickness, where a distance along it is)] for each wall."""
    lv = b['levels'][0]
    o, bows, out = lv['outline'], {c['wall']: c['bow'] for c in lv.get('curves') or []}, []
    for i, (a, z, t) in enumerate([(o[i], o[(i + 1) % len(o)], (lv.get('sides') or [b['wallThickness']] * len(o))[i]) for i in range(len(o))] + [(w[0], w[1], w[2]) for w in lv['walls']]):
        L = math.dist(a, z)
        at = Curve(a, z, bows[i]).at if i in bows else lambda s, a=a, z=z, L=L: (a[0] + (z[0] - a[0]) * s / L, a[1] + (z[1] - a[1]) * s / L)
        L = Curve(a, z, bows[i]).length if i in bows else L
        out.append(([at(L * k / 100) for k in range(101)], t, at, i in bows))
    return out


PAST = {**ROUND, 'name': 'Round end past the last grid line', 'grids': [g for g in ROUND['grids'] if g['name'] != 'D']}  # so the plan's part of the sheet, found by its grid, cuts it off
for b in (ROUND, PAST, CORNER):
    for kind in ('pdf', 'dxf'):
        with tempfile.TemporaryDirectory() as d:
            job = rd.Job(Path(d), cap=0)
            draw_building.draw(b, job.dir / f'input.{kind}')
            rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
            back, lv = json.loads((job.dir / 'building.json').read_text()), None
            want, got = walls(b), walls(back)
            assert len(got) == len(want) and sum(w[3] for w in got) == sum(w[3] for w in want), (kind, back['levels'][0])
            off = 0
            for line, t, _, bent in got:  # every wall read lies on one that was drawn, and is as thick
                near = lambda w: max(min(math.dist(p, q) for q in w[0]) for p in line)
                like = min(want, key=near)
                assert near(like) < 0.07 and like[3] == bent and abs(like[1] - t) < 0.005, (kind, line[0], line[-1], near(like))  # the points themselves are up to 9 cm apart
                off = max(off, max(min(abs((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0])) / math.dist(q, r) for q, r in [min(zip(like[0], like[0][1:]), key=lambda e: math.dist(p, e[0]) + math.dist(p, e[1]))]) for p in line))
            for line, _, _, bent in want:  # and the other way: nothing drawn is left out, but for the ends inside another wall
                assert min(sum(min(math.dist(p, q) for q in w[0]) > 0.07 for p in line) for w in got) <= (8 if bent else 4), (kind, line[0], line[-1])
            assert off < 0.02, off
            P = lambda b, all_: sorted((o['kind'], o.get('tag') or '', *(round(sum(v) / 2, 3) for v in zip(all_[o['wall']][2](o['at']), all_[o['wall']][2](o['at'] + o['width']))), o['width'], o.get('door')) for o in b['levels'][0]['openings'])
            left = P(back, got)
            assert len(left) == len(b['levels'][0]['openings']), left
            for o in P(b, want):
                hit = min(left, key=lambda h: (h[0] != o[0], math.dist(h[2:4], o[2:4])))
                assert hit[:2] == o[:2] and math.dist(hit[2:4], o[2:4]) < 0.04 and abs(hit[4] - o[4]) < 0.03 and hit[5] == o[5], (kind, o, hit)
                left.remove(hit)
            assert sorted(r['name'] for r in back['levels'][0]['rooms']) == sorted(r['name'] for r in b['levels'][0]['rooms'])
            print(f"ok  {b['name']}, {kind.upper()}: {len(want)} walls, {sum(w[3] for w in want)} of them curved, no more than {off * 1000:.0f} mm off, and all {len(b['levels'][0]['openings'])} doors and windows in their places")
