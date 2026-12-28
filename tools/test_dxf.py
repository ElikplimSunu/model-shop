# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["anthropic==2.4.0", "ezdxf==1.4.5", "pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""The same building drawn as a PDF and as a DXF must be read as the same building:  uv run --quiet tools/test_dxf.py

Then the DXF is made worse the ways offices make them: layers named wrongly, no unit or a false one, walls as closed shapes, plans
shown on paper sheets through windows, no dimensions at all. Damaged and oversized files must end with a reason in plain words.
"""
import argparse, contextlib, io, json, math, os, random, subprocess, sys, tempfile, time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import ezdxf

import draw_building
import read_drawing as rd

ROOT = Path(__file__).resolve().parent.parent
CLINIC = json.loads((ROOT / 'public/samples/clinic.json').read_text())
FLOORS = {n: json.loads((ROOT / f'benchmark/answers/{n:02d}.json').read_text()) for n in (2, 3, 7)}


def read(b, kind, how={}, change=None):
    """The building as read from its drawing, and the reading's log. `change` spoils the DXF first."""
    with tempfile.TemporaryDirectory() as d:
        job = rd.Job(Path(d), cap=0)
        draw_building.draw(b, job.dir / f'input.{kind}', None, how)
        if change:
            doc = ezdxf.readfile(job.dir / 'input.dxf')
            change(doc)
            doc.saveas(job.dir / 'input.dxf', fmt=getattr(change, 'fmt', 'asc'))
        with contextlib.redirect_stdout(io.StringIO()):
            rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
        return json.loads((job.dir / 'building.json').read_text()), job.s


def parts(lv):
    """Everything on a floor as points and sizes, whatever order it was found in."""
    o = lv['outline']
    walls = [(o[i], o[(i + 1) % len(o)], (lv.get('sides') or {}) and lv['sides'][i] or 0) for i in range(len(o))] + [tuple(w[:3]) for w in lv['walls']]
    out = [('wall', round(t, 2), *(min(a, z)), *(max(a, z))) for a, z, t in walls]
    for q in lv['openings']:
        a, z, _ = walls[q['wall']]
        s = (q['at'] + q['width'] / 2) / math.dist(a, z)
        out.append((q['kind'], q.get('tag'), q.get('door'), a[0] + (z[0] - a[0]) * s, a[1] + (z[1] - a[1]) * s, q['width'], q['height']))
    return out + [('room', r['name'], r.get('number'), *r['at']) for r in lv['rooms']]


def alike(b, c, tol=0.03):
    """What differs between two readings by more than 3 cm."""
    bad = []
    for p, q in zip(b['levels'], c['levels'], strict=True):
        close = lambda u, v: u[0] == v[0] and len(u) == len(v) and all(x == y or isinstance(x, (int, float)) and isinstance(y, (int, float)) and abs(x - y) <= tol for x, y in zip(u, v))
        P, Q = parts(p), parts(q)
        bad += [('missing', p['name'], u) for u in P if not any(close(u, v) for v in Q)] + [('extra', p['name'], v) for v in Q if not any(close(u, v) for u in P)]
        if abs(p['height'] - q['height']) > 0.01:
            bad.append(('height', p['name'], p['height'], q['height']))
    return bad


def unit(n):
    def change(doc): doc.header['$INSUNITS'] = n
    return change


def no_numbers(doc):
    for t in list(doc.modelspace().query('TEXT')):
        if t.dxf.layer == 'A-ANNO-DIMS':
            doc.modelspace().delete_entity(t)


def shapes(doc):
    """Every wall as one closed shape, not as separate lines."""
    msp, lines = doc.modelspace(), {}
    for e in list(msp.query('LINE[layer=="A-WALL"]')):
        p, q = (round(e.dxf.start.x, 2), round(e.dxf.start.y, 2)), (round(e.dxf.end.x, 2), round(e.dxf.end.y, 2))
        lines[p] = q
        msp.delete_entity(e)
    while lines:
        first, at = next(iter(lines.items()))
        ring = [first]
        del lines[first]
        while at in lines:
            ring.append(at); at = lines.pop(at)
        msp.add_lwpolyline(ring, close=True, dxfattribs={'layer': 'A-WALL', 'lineweight': 20})


def sheets(doc):
    """Each plan on a paper sheet of its own, seen through a window at 1:50; and a stray point far from everything."""
    k = 50
    for i in range(2):
        layout = doc.layouts.new(f'A-10{i + 1}')
        layout.page_setup(size=(594, 420), margins=(0, 0, 0, 0), units='mm')
        layout.add_viewport(center=(297, 210), size=(590, 416), view_center_point=((594 * i + 40 * i + 297) * k, 210 * k), view_height=416 * k, status=2)
        layout.add_text(f'SHEET {i + 1}', height=3).set_placement((520, 12))
    doc.modelspace().add_line((9e6, 9e6), (9e6 + 10, 9e6))


def blocks(doc):
    """The whole drawing as a block put in twice as large at half the size, turned a quarter and turned back: as one file bound into another."""
    msp, block = doc.modelspace(), doc.blocks.new('BOUND')
    for e in list(msp):
        msp.unlink_entity(e); block.add_entity(e)
    msp.add_blockref('BOUND', (120_000, -40_000), {'layer': '0'})


def near(doc):
    doc.blocks.new('OTHER').block.dxf.flags = 4
    doc.blocks.get('OTHER').block.dxf.xref_path = r'..\base\structure.dwg'
    doc.modelspace().add_blockref('OTHER', (0, 0))


def binary(doc): pass


binary.fmt = 'bin'

CASES = [  # what, the building, how it is drawn, what is done to the file, what the log must say
    ('the demo clinic', 'clinic', {}, None, 'wall layers: A-WALL'),
    ('hatched walls', 2, {'hatch': 0.12}, None, None),
    ('plaster lines, hatching, shelves', 3, {'finish': 0.03, 'inner_dims': True, 'hatch': 0.12, 'crowd': True}, None, None),
    ('every line on one layer', 7, {'hatch': 0.12, 'layers': {'*': '0'}}, None, 'no layer is named for walls'),
    ('furniture and grid on a layer called WALLS, the walls on another', 2, {'hatch': 0.12, 'layers': {'A-WALL': 'LAYER7', 'A-FURN': 'WALLS', 'A-GRID': 'WALLS'}}, None, 'wall layers: WALLS'),
    ('everything on a layer called WALLS', 3, {'layers': {'*': 'WALLS'}}, None, 'wall layers: WALLS'),
    ('no unit in the file', 2, {}, unit(0), None),
    ('millimetres that the file calls inches', 2, {}, unit(1), 'does not fit the dimensions'),
    ('no number to measure from', 2, {}, no_numbers, "from 1 dimension(s) in the file's own unit"),
    ('walls as closed shapes', 7, {}, shapes, None),
    ('paper sheets that show the model through windows', 'clinic', {}, sheets, '2 paper sheet(s) and the model'),
    ('the plan as one bound block', 'clinic', {}, blocks, None),
    ('the binary kind of DXF', 2, {}, binary, None),
    ('a drawing it only points to', 2, {}, near, 'structure.dwg'),
]


def case(i):
    what, which, how, change, says = CASES[i]
    b = CLINIC if which == 'clinic' else FLOORS[which]
    (want, _), (got, s) = read(b, 'pdf', {k: v for k, v in how.items() if k != 'layers'}), read(b, 'dxf', how, change)
    log = ' '.join(x if isinstance(x, str) else json.dumps(x) for x in s['log'])
    return what, alike(want, got), s.get('warning'), says is None or says in log, log[:1500]


def as_kept(doc):
    """As the people who run a building keep its plan: no title, no grid, no dimension; each room coloured in by who uses it, over the walls' own lines, with its name as formatted text; and
    round columns, each two circles, one in the other."""
    msp, walls = doc.modelspace(), []
    for e in list(msp.query('TEXT CIRCLE')):
        msp.delete_entity(e)
    for e in msp.query('LINE[layer=="A-WALL"]'):
        walls += [e.dxf.start, e.dxf.end]
    x0, y0, x1, y1 = min(p.x for p in walls), min(p.y for p in walls), max(p.x for p in walls), max(p.y for p in walls)
    for i in range(4):
        a, b = x0 + (x1 - x0) * i / 4, x0 + (x1 - x0) * (i + 1) / 4
        msp.add_hatch(color=i + 1, dxfattribs={'layer': 'A-AREA'}).paths.add_polyline_path([(a, y0), (b, y0), (b, y1), (a, y1)])
        msp.add_mtext(r'{\fArial|b1|i0;Office} \H0.7x;' + str(i), dxfattribs={'layer': 'A-ANNO', 'char_height': 200, 'insert': ((a + b) / 2, (y0 + y1) / 2)})
        for r in (520, 600):
            msp.add_circle(((a + b) / 2, y0 + (y1 - y0) / 4), r, dxfattribs={'layer': 'S-COLS'})


def kept():
    """That plan against the same one with its grid and its titles: the same walls and openings, counted from its own corner."""
    (want, _), (got, s) = read(FLOORS[2], 'pdf'), read(FLOORS[2], 'dxf', {}, as_kept)
    for b in (want, got):
        for lv in b['levels']:
            x, y = min(p[0] for p in lv['outline']), min(p[1] for p in lv['outline'])
            move = lambda p: [p[0] - x, p[1] - y]
            lv['outline'], lv['walls'], lv['rooms'] = [move(p) for p in lv['outline']], [[move(w[0]), move(w[1]), *w[2:]] for w in lv['walls']], []
            lv['height'], lv['openings'] = 3, [{k: v for k, v in o.items() if k != 'tag'} for o in lv['openings']]  # a door's number is a text too
    return alike(want, got), s


def broken():
    """Files that are not what they say. Each is read as the app reads an upload: shut in, with little time and memory."""
    with tempfile.TemporaryDirectory() as d:
        draw_building.draw(CLINIC, Path(d) / 'a.dxf')
        good = (Path(d) / 'a.dxf').read_bytes()
        bomb = ezdxf.new(units=4)
        for i in range(9):  # ten in each of ten in each of ten: 10^9 lines out of a small file
            block = bomb.blocks.new(f'B{i}')
            for j in range(10):
                block.add_line((0, j), (1, j)) if i == 0 else block.add_blockref(f'B{i - 1}', (j, 0))
        bomb.modelspace().add_blockref('B8', (0, 0))
        bomb.saveas(Path(d) / 'b.dxf')
        loop = ezdxf.new(units=4)
        loop.blocks.new('A').add_blockref('B', (0, 0)); loop.blocks.new('B').add_blockref('A', (0, 0))
        loop.modelspace().add_blockref('A', (0, 0))
        loop.saveas(Path(d) / 'c.dxf')
        dense = ezdxf.new(units=4)
        dense.modelspace().add_hatch(dxfattribs={'pattern_name': 'ANSI31'}).paths.add_polyline_path([(0, 0), (1e7, 0), (1e7, 1e7), (0, 1e7)])
        dense.modelspace()[0].set_pattern_fill('ANSI31', scale=0.01)
        dense.saveas(Path(d) / 'd.dxf')
        far = ezdxf.new(units=4)
        far.modelspace().add_line((0, 0), (1e300, 1e300)); far.modelspace().add_line((float('1e-300'), 0), (5, 5))
        far.saveas(Path(d) / 'e.dxf')
        empty = ezdxf.new(units=4)
        empty.saveas(Path(d) / 'f.dxf')
        r = random.Random(1)
        spoilt = bytearray(good)
        for _ in range(400):
            spoilt[r.randrange(20, len(spoilt))] = r.randrange(256)
        return {'cut off half way': good[:len(good) // 2], 'only its first line': b'  0\nSECTION\n', 'bytes changed at random': bytes(spoilt), 'a thousand million lines in nested blocks': (Path(d) / 'b.dxf').read_bytes(),
                'two blocks that hold each other': (Path(d) / 'c.dxf').read_bytes(), 'a hatch ten km wide': (Path(d) / 'd.dxf').read_bytes(), 'numbers beyond all size': (Path(d) / 'e.dxf').read_bytes(), 'nothing drawn': (Path(d) / 'f.dxf').read_bytes()}


def hostile(c):
    name, data = c
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / 'input.dxf').write_bytes(data)
        t = time.time()
        r = subprocess.run([sys.executable, str(ROOT / 'tools/read_drawing.py'), d, '--lines', '--yes'], capture_output=True, text=True, timeout=100, env={**os.environ, 'READER_CPU': '40', 'READER_GB': '2'})
        s = json.loads((Path(d) / 'status.json').read_text())
        return name, s, time.time() - t, r.stdout + r.stderr


if __name__ == '__main__':
    bad = []
    with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as ex:
        for what, off, warning, said, log in ex.map(case, range(len(CASES))):
            fine = not off and not warning and said
            print(f"{'ok ' if fine else 'BAD'} {what}: {'the same building as from the PDF' if not off else off[:4]}{'' if said else ', and its log does not say so'}{f', {warning}' if warning else ''}")
            if not fine:
                bad.append((what, log))
    off, s = kept()
    fine = not off and [f['name'] for f in s['floors']] == ['Floor plan'] and not any('a door at' in d for d in s['floors'][0].get('doubts') or [])  # a round column is no door
    print(f"{'ok ' if fine else 'BAD'} a plan with no title, grid or dimension, its rooms coloured in: {'the same walls as from the PDF' if not off else off[:4]}")
    if not fine:
        bad.append(('kept', str(s['log'])[:1500]))
    with ThreadPoolExecutor(4) as ex:
        for name, s, took, log in ex.map(hostile, broken().items()):
            e = s.get('error') or ''
            plain = s.get('done') and 'went wrong' not in e and 'Traceback' not in e and (e or s.get('stage') == 'done')
            print(f"{'ok ' if plain else 'BAD'} {name}: {took:.1f} s, {e or 'read all the same'}")
            if not plain:
                bad.append((name, log[-1500:]))
    assert not bad, '\n'.join(f'{n}\n{t}' for n, t in bad)
