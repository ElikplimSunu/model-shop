# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""The drawing reader's free steps against drawings whose exact answers are known:  uv run --quiet tools/test_drawings.py

Draws the demo clinic (public/samples/clinic.json) as a CAD PDF with draw_building.py, then checks that the reader finds
its grid lines, scale and levels, and that the walls measured from the drawing's own lines have the right place and
thickness. Then the whole building is read from its lines alone (--lines) and must come back as it went in: outline,
walls, doors, windows, room names and room numbers. No API key and no cost.

The page's sample drawing (public/samples/clinic-drawing/) is this same reading, saved; it is compared with the fresh one
here, and written again by  uv run --quiet tools/test_drawings.py --save
"""
import argparse, json, math, shutil, sys, tempfile
from pathlib import Path

import pdfplumber

import draw_building, pdf_walls, schedules
import read_drawing as rd

ROOT = Path(__file__).resolve().parent.parent
b = json.loads((ROOT / 'public/samples/clinic.json').read_text())

def word(text, x, y, size=8):  # a word of the text layer, centred on x, y
    return {'text': text, 'x0': x - len(text) * size / 4, 'x1': x + len(text) * size / 4, 'top': y - size / 2, 'bottom': y + size / 2, 'size': size, 'upright': True}


# what counts as a room's name: words over a number, two lines of words, WC; not a tag, a dimension or a note word
page = [word('Meeting', 100, 100), word('room', 126, 100), word('2.14', 112, 110, 7), word('GENERAL', 300, 100), word('OFFICE', 300, 109), word('WC', 500, 100),
        word('CWSD', 100, 300), word('TC', 200, 300), word('6000', 300, 300), word('UP', 400, 300), word('+2.80', 500, 300), word('VOID', 600, 300)]
assert [(n, k) for n, k, *_ in rd.room_labels(page)] == [('Meeting room', '2.14'), ('GENERAL OFFICE', None), ('WC', None)], rd.room_labels(page)
assert all(rd.ROOM_NO.fullmatch(t) for t in ('G01', '201', '2.14', 'B-03', '12A')) and not any(rd.ROOM_NO.fullmatch(t) for t in ('+2.80', '6,000', '12500', 'A'))
print('ok  room names and numbers told from tags, dimensions and notes')

# the pages of a set sorted by their own words: the clinic's plans among a cover, details, sections and the like, and pages whose words do not say
with tempfile.TemporaryDirectory() as d:
    import pypdfium2 as pdfium
    from reportlab.pdfgen import canvas
    d, W, H = Path(d), draw_building.W, draw_building.H
    draw_building.draw(b, d / 'plans.pdf')
    WANT = [(['HARBOUR CLINIC', 'LIST OF DRAWINGS'], 'cover'), (['SECTION A-A', 'SECTION B-B'], 'sections'), (['NORTHSIDEELEVATION'], 'elevations'), (['TYPICAL WINDOW DETAILS'], 'details'), (['ROOF PLAN'], 'other'),
            (['SITE PLAN'], 'site'), (['WINDOW SCHEDULE'], 'schedule'), (['LEGEND'], 'legend'),
            (['GENERAL NOTES', 'LEGEND', 'FLOOR PLAN'], None), (['LEVEL 2 PLAN'], None), (['HARBOUR CLINIC'], None), ([], None)]  # the last four are shown to the model
    c = canvas.Canvas(str(d / 'rest.pdf'), pagesize=(W, H))
    for titles, _ in WANT:
        for k, t in enumerate(titles):
            c.setFont('Helvetica-Bold', 24 if k == 0 or t != 'FLOOR PLAN' else 9); c.drawString(200, 300 + 60 * k, t)
        c.setFont('Helvetica', 6)
        for k in range(12 if titles else 0):
            c.drawString(900, 300 + 9 * k, 'see the section of the specification on finishes')
        c.showPage()
    c.save()
    rest, plans = pdfium.PdfDocument(d / 'rest.pdf'), pdfium.PdfDocument(d / 'plans.pdf')
    rest.import_pages(plans, list(range(len(b['levels']))), 3)  # in the middle of the set
    rest.save(d / 'set.pdf')
    n = len(b['levels'])
    found, kinds, unsure = rd.by_text(rd.open_pdf(d / 'set.pdf'), str(d / 'set.pdf'))
    want = [k for _, k in WANT[:3]] + ['floor plans'] * n + [k for _, k in WANT[3:]]
    assert [p['page'] for p in found] == list(range(4, 4 + n)), found
    assert [kinds.get(i + 1) for i in range(len(want))] == want and unsure == [i + 1 for i, k in enumerate(want) if not k], (kinds, unsure)
    print(f'ok  a set of {len(want)} pages sorted by its own words, but for the {len(unsure)} that do not say what they are')

with tempfile.TemporaryDirectory() as d:
    job = rd.Job(Path(d), cap=0)  # a cap of nothing: any paid call would stop the test
    boxes = draw_building.draw(b, job.dir / 'input.pdf')
    rd.run(job, argparse.Namespace(boxes=job.dir / 'input.boxes.json', only=None, stop_after='find', yes=False, cap=0, lines=False))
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
        assert read.keys() == want.keys() and all(abs(read[n] - want[n]) < 0.002 for n in want), (read, want)
        # walls from the lines: every inside wall found along its length (less its doors, and its ends, which lie inside other walls), within 5 mm, and as thick to 5 mm
        segs = pdf_walls.strokes(pdf.pages[f['page'] - 1], f['box'], X0, Y0, ppm)
        found = pdf_walls.pair_walls(segs)
        for a, z, t in lv['walls']:
            n = max(1, round(math.dist(a, z) / 0.1))
            at = [(a[0] + (z[0] - a[0]) * i / n, a[1] + (z[1] - a[1]) * i / n) for i in range(n + 1) if 0.13 < math.dist(a, z) * i / n < math.dist(a, z) - 0.13]
            hit = [any(pdf_walls.seg_dist(p, w[0], w[1]) < 0.005 and abs(w[2] - t) < 0.005 for w in found) for p in at]
            assert sum(hit) / len(hit) > 0.9, (f['name'], a, z, t, sum(hit) / len(hit))
        print(f"ok  {f['name']}: grid, scale ({ppm:.2f} pt per metre) and level right, {len(lv['walls'])} inside walls measured")

    # the whole building from the lines alone: every wall, door and window of the clinic, and nothing else
    job = rd.Job(Path(d), cap=0)
    rd.run(job, argparse.Namespace(boxes=job.dir / 'input.boxes.json', only=None, stop_after=None, yes=True, cap=0, lines=True))
    assert job.s['cost'] == 0 and all(f['state'] == 'done' for f in job.s['floors']) and [len(f['doubts']) for f in job.s['floors']] == [0, 1] and 'how high' in job.s['floors'][1]['doubts'][0], job.s['floors']
    got = json.loads((job.dir / 'building.json').read_text())

    def parts(lv):  # each opening by its two ends, so neither the walls' order nor their direction matters
        o = lv['outline']
        lines = [(o[i], o[(i + 1) % len(o)]) for i in range(len(o))] + [w[:2] for w in lv['walls']]
        def ends(q):
            a, z = lines[q['wall']]
            return [tuple(a[k] + (z[k] - a[k]) * s / math.dist(a, z) for k in (0, 1)) for s in (q['at'], q['at'] + q['width'])]
        return lines, {kind: [ends(q) for q in lv['openings'] if q['kind'] == kind] for kind in ('door', 'window')}

    def same(p, q, tol):
        return min(max(math.dist(p[0], q[0]), math.dist(p[1], q[1])), max(math.dist(p[0], q[1]), math.dist(p[1], q[0]))) < tol

    def labels(lv):  # each room's name and number, and the point it is written at
        return sorted((r.get('number') or '', r['name'], *r['at']) for r in lv['rooms'])

    def hung(lv):  # each opening by its middle: its tag and sizes, and for a door the hinge's place and the way it opens, as points
        out = []
        for q in lv['openings']:
            o = lv['outline']
            a, z, *_ = ([(o[i], o[(i + 1) % len(o)]) for i in range(len(o))] + lv['walls'])[q['wall']]
            u = [(z[k] - a[k]) / math.dist(a, z) for k in (0, 1)]
            P = lambda s: tuple(a[k] + u[k] * s for k in (0, 1))
            side = {'left': 1, 'right': -1}.get(q.get('opens'), 0)
            out.append(((q['kind'], q.get('tag'), q['width'], q['height'], q.get('sill'), q.get('door'), 'hinge' in q, round(-u[1] * side), round(u[0] * side)),
                        P(q['at'] + (0 if q.get('hinge') == 'start' else q['width'] if 'hinge' in q else q['width'] / 2))))
        return out

    def same_doors(w, r):
        return len(w) == len(r) and all(any(p[0] == q[0] and math.dist(p[1], q[1]) < 0.06 for q in r) for p in w)

    def alike(w, r, tol):
        return len(w) == len(r) and all(any(same(p, q, tol) for q in r) for p in w)
    for lv, back in zip(b['levels'], got['levels'], strict=True):
        (want_lines, want), (lines, read) = parts(lv), parts(back)
        for what, w, r, tol in (('walls', want_lines, lines, 0.15), ('doors', want['door'], read['door'], 0.06), ('windows', want['window'], read['window'], 0.06)):
            assert alike(w, r, tol), (lv['name'], what, w, r)
        # how each door opens, and every opening's tag and sizes: the heights and sills are only in the schedule
        assert same_doors(hung(lv), hung(back)), (lv['name'], hung(lv), hung(back))
        for w, r in zip(labels(lv), labels(back), strict=True):  # nothing else in the plan (dimensions, level mark, title) may pass for a room
            assert w[:2] == r[:2] and math.dist(w[2:], r[2:]) < 0.15, (lv['name'], w, r)
        print(f"ok  {lv['name']} from its lines alone: {len(lines)} walls, {len(read['door'])} doors, {len(read['window'])} windows, {len(back['rooms'])} room names and numbers, none missing or extra")

    # a drawing that must not leave: page finding included, with every way out of this computer shut
    import socket
    def shut(*_, **__):
        raise AssertionError('the no-AI reading tried to reach the network')
    real, socket.socket.connect, socket.getaddrinfo = (socket.socket.connect, socket.getaddrinfo), shut, shut
    try:
        job = rd.Job(Path(d), cap=0)
        rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
    finally:
        socket.socket.connect, socket.getaddrinfo = real
    alone = json.loads((job.dir / 'building.json').read_text())
    assert job.s['cost'] == 0 and job.s['lines'] and job.s['sent'] == {} and [lv['name'].lower() for lv in alone['levels']] == [f"{lv['name']} plan".lower() for lv in b['levels']], alone['levels']
    for lv, back in zip(b['levels'], alone['levels'], strict=True):
        assert (len(back['walls']), len(back['openings'])) == (len(lv['walls']), len(lv['openings'])), back['name']
    print('ok  the same with nothing told and the network shut: both plans found by themselves, every wall, door and window there')

    # the page's saved sample is this reading, not an older one
    saved = ROOT / 'public/samples/clinic-drawing'
    if '--save' in sys.argv:
        saved.mkdir(exist_ok=True)
        for f in ('input.pdf', 'building.json', 'check-0.jpg', 'check-1.jpg', 'sheet-0.jpg', 'sheet-1.jpg'):
            shutil.copy(job.dir / f, saved / f)
    old = json.loads((saved / 'building.json').read_text())
    assert [labels(lv) for lv in old['levels']] == [labels(lv) for lv in got['levels']], 'the saved sample is out of date: run this with --save'
    for lv, back in zip(old['levels'], got['levels'], strict=True):  # to 5 mm: another computer may round the last digit otherwise
        (l0, o0), (l1, o1) = parts(lv), parts(back)
        assert alike(l0, l1, 0.005) and all(alike(o0[k], o1[k], 0.005) for k in o0), 'the saved sample is out of date: run this with --save'
    print("ok  the page's saved sample is the same reading")

    # the same set as Revit exports one, with zero in the middle of each sheet, and with a page that only one of the two PDF readers sees as one
    import ctypes, re
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    odd = Path(d) / 'odd'; odd.mkdir()
    doc = pdfium.PdfDocument(job.dir / 'input.pdf')
    for page in doc:
        W, H = page.get_size()
        raw.FPDFPage_TransFormWithClip(page, ctypes.byref(raw.FS_MATRIX(1, 0, 0, 1, -W / 2, -H / 2)), None)
        page.set_mediabox(-W / 2, -H / 2, W / 2, H / 2); page.set_cropbox(-W / 2, -H / 2, W / 2, H / 2)
    doc.save(odd / 'input.pdf'); doc.close()
    raws = (odd / 'input.pdf').read_bytes()
    second_page = [m.start() for m in re.finditer(rb'/Type\s*/Page\b(?!s)', raws)][1]
    (odd / 'input.pdf').write_bytes(raws[:second_page] + b'/Tipe' + raws[second_page + 5:])
    with pdfplumber.open(odd / 'input.pdf') as p:
        assert len(p.pages) == len(pdfium.PdfDocument(odd / 'input.pdf')) - 1 and p.pages[0].bbox[0] < -500, 'this set is not odd any more'
    rd.run(rd.Job(odd, cap=0), argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
    assert json.loads((odd / 'building.json').read_text())['levels'] == alone['levels']
    print('ok  a set with zero in the middle of its sheets and a badly listed page is read as the plain one is, to the last digit')

    # a second issue of the set for the page's comparison: two inside walls moved by 0.60 m and one outside door gone (lib/compare.test.ts finds just those)
    later = json.loads(json.dumps(b))
    one, two = later['levels']
    one['walls'][7][0][0] = one['walls'][7][1][0] = 13.4
    two['walls'][6][0][1] = two['walls'][6][1][1] = 7.6
    one['openings'] = [o for o in one['openings'] if not (o.get('tag') == 'D2' and o['wall'] < len(one['outline']))]
    assert len(one['openings']) == len(b['levels'][0]['openings']) - 1
    again = Path(d) / 'later'; again.mkdir()
    draw_building.draw(later, again / 'input.pdf')
    second = rd.Job(again, cap=0)
    rd.run(second, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
    saved = ROOT / 'public/samples/clinic-drawing-2'
    if '--save' in sys.argv:
        saved.mkdir(exist_ok=True)
        for f in ('input.pdf', 'building.json', 'sheet-0.jpg', 'sheet-1.jpg'):
            shutil.copy(again / f, saved / f)
    new, old = (json.loads((p / 'building.json').read_text()) for p in (again, saved))
    for lv, back, want in zip(old['levels'], new['levels'], later['levels'], strict=True):
        (l0, o0), (l1, o1), (l2, o2) = parts(lv), parts(back), parts(want)
        assert alike(l0, l1, 0.005) and all(alike(o0[k], o1[k], 0.005) for k in o0), 'the saved second issue is out of date: run this with --save'
        assert alike(l2, l1, 0.15) and all(alike(o2[k], o1[k], 0.06) for k in o2), want['name']
    print('ok  the second issue is read as it was drawn, and the page has that same reading')

    # ten walls picked at random, each followed back to the sheet it came from: on the paper the place it gives
    # lies between the wall's two drawn faces, and on the page's picture of the sheet those faces are the dark pixels beside it
    import random
    from PIL import Image
    rnd = random.Random(60)
    for _ in range(10):
        n = rnd.randrange(len(alone['levels']))
        lv = alone['levels'][n]; s = lv['sheet']; o = lv['outline']
        lines = [(o[i], o[(i + 1) % len(o)], alone['wallThickness']) for i in range(len(o))] + [w[:3] for w in lv['walls']]
        solid = [(w, at) for w in lines for at in (0.02, 0.98)]  # the ends: no door or window there
        (a, z, t), at = rnd.choice(solid)
        x, y = (a[k] + (z[k] - a[k]) * at for k in (0, 1))
        L = math.dist(a, z); nx, ny = -(z[1] - a[1]) / L, (z[0] - a[0]) / L
        px, py = ((s['paper']['at'][0] + x * s['paper']['scale']) * 72 / 25.4, (s['paper']['at'][1] - y * s['paper']['scale']) * 72 / 25.4)
        near = min(math.dist((px, py), (min(max(px, l['x0']), l['x1']), min(max(py, l['top']), l['bottom']))) for l in pdf.pages[s['page'] - 1].lines if l['linewidth'] > 0.5)
        assert near < t / 2 * 56.7 + 1, (lv['name'], a, z, near)
        im = Image.open(job.dir / f"sheet-{s['picture']}.jpg").convert('L')
        dark = [min(im.getpixel((round(s['at'][0] + (x + nx * d) * s['scale'] + i), round(s['at'][1] - (y + ny * d) * s['scale'] + j))) for i in (-2, -1, 0, 1, 2) for j in (-2, -1, 0, 1, 2)) for d in (-t / 2, t / 2)]
        assert min(dark) < 150 and s['name'] == f"A-{101 + n}", (lv['name'], a, z, dark, s)
    assert alone['source']['file'] == __import__('hashlib').sha256((job.dir / 'input.pdf').read_bytes()).hexdigest()
    marks = [w[3] for lv in alone['levels'] for w in lv['walls']] + [{k: o[k] for k in ('from', 'sure')} for lv in alone['levels'] for o in lv['openings']]
    assert all(m == {'from': 'lines', 'sure': True} for m in marks), marks  # a clean drawing: everything has a second sign
    print('ok  ten walls at random, each traced back to its lines on the paper and on the picture; every part says how it was found')

    # the scale: in feet and inches as three programs write them, from wall to wall where nothing is written between the grid lines, and both at once.
    # The same building drawn in each way must be measured alike to a thousandth
    ways = [{'units': u} for u in ('mm', 'cm', 'ft', 'ft spaced', 'ft signs')] + [{'units': u, 'dims': 'walls'} for u in ('mm', 'ft')] + [{'units': u, 'dims': 'both'} for u in ('mm', 'ft spaced')]
    true = 72 / 25.4 * 1000 / 50  # points a metre at 1:50
    for how in ways:
        one = Path(d) / ('scale-' + '-'.join(how.values()).replace(' ', '')); one.mkdir()
        draw_building.draw(b, one / 'input.pdf', None, how)
        job = rd.Job(one, cap=0)
        rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after='find', yes=True, cap=0, lines=True))
        found = job.s['found']
        assert len(found) == len(b['levels']) and not job.s.get('warning'), job.s.get('warning')
        assert all(abs(f['ppm'] / true - 1) < 0.001 and f['unit'] == ('feet and inches' if how['units'].startswith('ft') else how['units']) for f in found), (how, [(f['ppm'] / true, f['unit']) for f in found])
        assert [round(f['level'], 2) for f in found] == [0, 3.2], how
    # two ways that do not agree: the numbers between the grid lines of another job, over a drawing whose dimension lines say otherwise
    import scale
    said = scale.by_grid
    scale.by_grid = lambda words, gx: ((true * 1.05, 5, 'mm'), None)
    job = rd.Job(one, cap=0)
    rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after='find', yes=True, cap=0, lines=True))
    scale.by_grid = said
    assert 'do not agree' in job.s['warning'] and '5 percent' in job.s['warning'] and not any(f['pick'] for f in job.s['floors']), job.s
    for text, inches in {"12'-6\"": 150, "12' 6 1/2\"": 150.5, '12\u2019-6\u00bd\u201d': 150.5, "12'": 144, '3/4"': 0.75, "12' - 6\"": 150, '126': None, '12-6': None, "12'-14\"": None, '1/2': None, "A'": None, '1/0"': None}.items():
        got = scale.feet(text)
        assert (got is None) == (inches is None) and abs((got or 0) - (inches or 0) * 0.0254) < 1e-9, (text, got)
    assert [schedules.metres(t) for t in ("3'-0\"", '30"', "6'-8\"", '900', 'D1')] == [0.914, 0.762, 2.032, 0.9, None]  # and the sizes in a door schedule
    print(f"ok  the scale of one building drawn {len(ways)} ways, in mm, cm, feet and inches, from grid to grid and from wall to wall: all within 0.1 percent; two ways that disagree are said")
    # as real sets have it, each sheet with letters and numbers along its border. A storey drawn whole, then in parts, and again for another trade is one storey.
    # A floor at 1:100 without grid or dimensions, its scale only in words, under a floor at 1:50 with both: neither may borrow the other's scale, and they must stand over each other
    ground, first = b['levels']
    def read_set(folder, stop, *sheets):
        one = Path(d) / folder; one.mkdir()
        out = pdfium.PdfDocument.new()
        for lv, name, how in sheets:
            draw_building.draw({**b, 'levels': [{**lv, 'name': name}]}, one / 'part.pdf', [], {'zones': True, 'marks': False, **how})
            out.import_pages(pdfium.PdfDocument(one / 'part.pdf'))
        out.save(one / 'input.pdf')
        job = rd.Job(one, cap=0)
        rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=stop, yes=True, cap=0, lines=True))
        return job
    said = {'stated': True, 'scale': 100}
    job = read_set('whole-and-parts', 'find', (first, 'Overall floor', said), (first, 'Enlarged floor', {}), (first, 'First floor', {}))
    assert [f['name'] for f in job.s['found']] == ['FIRST FLOOR PLAN'], job.s['found']
    job = read_set('twice', 'find', (first, 'Overall floor', said), (first, 'First floor', said))
    assert [(f['name'], f['level'], f['pick']) for f in job.s['floors']] == [('OVERALL FLOOR PLAN', 0, True), ('FIRST FLOOR PLAN', 0, False)], job.s['floors']
    job = read_set('two-scales', None, (ground, 'Ground floor', said), (first, 'First floor', {}))
    lower, upper = json.loads((job.dir / 'building.json').read_text())['levels']
    assert '1:100' in job.s['warning'] and 'GROUND' in job.s['warning'] and 'FIRST' not in job.s['warning'], job.s['warning']
    assert [len(lv['openings']) for lv in (lower, upper)] == [len(lv['openings']) for lv in (ground, first)], [len(lv['openings']) for lv in (lower, upper)]
    ends = lambda lv: [f(p[k] for p in lv['outline']) for f in (min, max) for k in (0, 1)]
    assert max(abs(p - q) for p, q in zip(ends(lower), ends(upper))) < 0.03, (ends(lower), ends(upper))
    title = {'text': 'FIRST FLOOR PLAN', 'x0': 100, 'x1': 220, 'top': 100, 'bottom': 114, 'size': 14}
    a1 = type('Page', (), {'width': 841 * 72 / 25.4, 'height': 594 * 72 / 25.4})
    for text, metre in {'SCALE:1:150': 1000 / 150, '1/8" = 1\'-0"': 3.175 / 0.3048, "Scale 1/4''=1'-0''": 6.35 / 0.3048, 'SCALE 1 1/2" = 1\'-0"': 38.1 / 0.3048, '1" = 20\'': 25.4 / 6.096, '1:100 @ A3': 1000 / 100 * 841 / 420, 'SCALE 1 50': 20, 'Scale 1. 100': 10,
                        'RAMP 1:12': None, 'FALL 1:80': None, 'N.T.S.': None, 'DATE 11:100': None, 'SCALE 1 10 METRES': None}.items():  # in millimetres of paper
        got = scale.written(a1, [{**title, 'text': text, 'top': 120, 'bottom': 128, 'size': 8}], title)
        assert (got is None) == (metre is None) and (not got or abs(got[0] * 25.4 / 72 / metre - 1) < 1e-6), (text, got)
    print('ok  a storey drawn whole, in parts and for another trade is one storey; a floor whose scale is only written stands under one that has dimensions, and the page says so')
    # few wall types, however rough the lines: every wall drawn up to 4 mm too thick or thin, and one floor with a thick wall on one side
    # and a thin one on another. The list of types must be the one the building was given, and each outside wall must have its own
    for uneven in (False, True):
        rough = json.loads(json.dumps(b))
        given = [0.25] * 6
        if uneven:
            given[1], given[4] = 0.35, 0.15
        for lv in rough['levels']:
            lv['sides'] = [round(t + rnd.uniform(-0.004, 0.004), 4) for t in given]
            lv['walls'] = [[*w[:2], round(w[2] + rnd.uniform(-0.004, 0.004), 4)] for w in lv['walls']]
            for k in ('rooms', 'fixtures'):
                lv.pop(k, None)
        one = Path(d) / f'rough-{uneven}'; one.mkdir()
        draw_building.draw(rough, one / 'input.pdf')
        rd.run(rd.Job(one, cap=0), argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
        back = json.loads((one / 'building.json').read_text())
        types = {round(w[2] * 1000) for lv in back['levels'] for w in lv['walls']} | {round(t * 1000) for lv in back['levels'] for t in lv.get('sides') or [back['wallThickness']]}
        want = {round(w[2] * 1000) for lv in b['levels'] for w in lv['walls']} | {round(t * 1000) for t in given}
        assert len(types) == len(want) and all(min(abs(t - v) for v in want) <= 4 for t in types), (types, want)
        for lv in back['levels']:
            sides = lv.get('sides') or [back['wallThickness']] * 6
            assert all(abs(s - g) < 0.006 for s, g in zip(sides, reversed(given), strict=True)), (sides, given)  # the reader goes round the other way
            assert all(math.dist(p, q) < 0.01 for p, q in zip(lv['outline'], alone['levels'][0]['outline'], strict=True)), lv['outline']  # the middles, as on the clean drawing
        print(f"ok  lines up to 4 mm off, {'outside walls of three thicknesses' if uneven else 'one outside wall type'}: {len(types)} wall types, as drawn ({', '.join(map(str, sorted(types)))} mm)")

    # a harder set of doors: one slides, one folds, one has a tag the schedule does not list, and the schedule makes D3 wider than drawn
    odd = json.loads(json.dumps(b)); odd['levels'] = odd['levels'][:1]
    doors = [o for o in odd['levels'][0]['openings'] if o['kind'] == 'door']
    for o, how in zip(doors[1:3], ('sliding', 'folding')):
        o['door'] = how; o.pop('hinge'); o.pop('opens')
    doors[3]['tag'] = 'D9'
    tables = draw_building.schedule_of(odd)
    tables[0] = [r for r in tables[0] if r[0] != 'D9']
    next(r for r in tables[0] if r[0] == 'D3')[1] = '1100'
    job = rd.Job(Path(d), cap=0)
    boxes = draw_building.draw(odd, job.dir / 'input.pdf', tables)
    rd.run(job, argparse.Namespace(boxes=job.dir / 'input.boxes.json', only=None, stop_after=None, yes=True, cap=0, lines=True))
    back = json.loads((job.dir / 'building.json').read_text())['levels'][0]
    read = [o for o in back['openings'] if o['kind'] == 'door']
    assert sorted(o.get('door', '?') for o in read) == ['double', 'folding'] + ['single'] * (len(doors) - 3), read  # never a swing where none is drawn; the folding one is a gap with a tag, and the schedule says what it is
    d3 = [o for o in read if o.get('tag') == 'D3']
    assert d3 and all(o['width'] == 1.1 for o in d3), d3
    doubts = job.s['floors'][0]['doubts']
    assert sum('the schedule says 1.10 m' in m for m in doubts) == len(d3) and sum('D9: it is not in the schedule' in m for m in doubts) == 1, doubts
    assert sum(', but ' in m for m in doubts) == 1, doubts  # the sliding door is not found: its tag says it is there
    print(f"ok  a door that slides or folds is not called a swing ({len(read)} of {len(doors)} doors found), a schedule's size wins, and what disagrees is listed")
