# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "fonttools==4.63.0", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Drawings whose words are shapes and not text:  uv run --quiet tools/test_seen.py

The demo clinic is exported twice, with its text as text and as outlines, and must come back as the same building on the same grid
at the same scale, also when its pages are stored on their side. A number read wrong has to be noticed by its sum, and the floor
refused with the reason. Scans have their own test, tools/test_scans.py. No API key and no cost.
"""
import argparse, contextlib, io, json, os, sys, tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pypdfium2 as pdfium

import draw_building
import read_drawing as rd
import scale
import see_text
import test_grids

CLINIC = json.loads((Path(__file__).resolve().parent.parent / 'public/samples/clinic.json').read_text())


def read(how, change=None, misread=None):
    """The clinic drawn one way and read without AI: the building, or why not, and what the reader found."""
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
        job = rd.Job(Path(d), cap=0)
        draw_building.draw(json.loads(json.dumps(CLINIC)), job.dir / 'input.pdf', None if not how else [], how)
        if change:
            change(job.dir / 'input.pdf')
        look = see_text.look
        if misread:
            see_text.look = misread(look)
        try:
            rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
        except rd.Stop as e:
            return str(e), job.s, None
        finally:
            see_text.look = look  # the next case may run in this process
        return json.loads((job.dir / 'building.json').read_text()), job.s, [{k: f[k] for k in ('name', 'gx', 'gy', 'ppm', 'level')} for f in job.kept('steps.json')['floors']]


def on_its_side(path):  # the same sheets with their content turned and the page turned back, as some programs store them
    import ctypes
    import pypdfium2.raw as raw
    doc = pdfium.PdfDocument(path)
    for page in doc:
        w, h = page.get_size()
        raw.FPDFPage_TransFormWithClip(page, ctypes.byref(raw.FS_MATRIX(0, 1, -1, 0, h, 0)), ctypes.byref(raw.FS_RECTF(0, w, h, 0)))
        page.set_mediabox(0, 0, h, w); page.set_cropbox(0, 0, h, w); page.set_rotation(90)
    doc.save(str(path) + '.new'); doc.close()
    os.replace(str(path) + '.new', path)


def middle_bay(look):  # the second of the three 6000s across is taken for an 8000
    def wrong(*a):
        out = look(*a)
        across = sorted((w for w in out if w[0] == '6000' and not w[5]), key=lambda w: w[1])
        return [('8000', *w[1:]) if w is across[1] else w for w in out]
    return wrong


CASES = {
    'text': ({},), 'outlines': ({'outlined': True},), 'outlines, pages on their side': ({'outlined': True}, on_its_side),
    'one bay misread': ({'outlined': True}, None, middle_bay),
    'no grid, no dimensions': ({'outlined': True, 'stated': True, 'frame': 3},),
}

if __name__ == '__main__':
    with ProcessPoolExecutor(3) as ex:
        got = dict(zip(CASES, ex.map(read, *zip(*[(*c, None, None)[:3] for c in CASES.values()]))))
    plain, _, true = got['text']
    for n in ('outlines', 'outlines, pages on their side'):
        b, s, floors = got[n]
        assert not isinstance(b, str), f'{n}: {b}'
        worst = 0
        for t, f in zip(true, floors, strict=True):
            assert (f['name'], f['level'], set(f['gx']), set(f['gy'])) == (t['name'], t['level'], set(t['gx']), set(t['gy'])), f'{n}: another floor or grid: {f}'
            assert abs(f['ppm'] / t['ppm'] - 1) < 0.001, f"{n}: {f['ppm']} points per metre, and it is {t['ppm']}"
            for axis in ('gx', 'gy'):
                assert all(abs(f[axis][k] - v) < 0.6 for k, v in t[axis].items()), f'{n}: a grid line is a centimetre off'
        for t, lv in zip(plain['levels'], b['levels'], strict=True):
            want, have = test_grids.parts(plain, t), test_grids.parts(b, lv)
            off = [min((d for q in have if (d := test_grids.far(p, q)) is not None), default=99) for p in want]
            assert len(want) == len(have) and max(off) < 0.06, f'{n}: {[(p, round(d, 2)) for p, d in zip(want, off) if d >= 0.06]}'
            tags = lambda v: sorted((q['kind'], q.get('tag') or '', str(q.get('hinge')), str(q.get('opens')), round(q['width'], 2)) for q in v['openings'])
            assert tags(t) == tags(lv), f'{n}: {set(tags(t)) ^ set(tags(lv))}'
            worst = max(worst, *off)
        assert all(any('read from their shapes' in d for d in f['doubts']) for f in s['floors']), f'{n}: the page does not say that the words were read from shapes'
        print(f'ok  {n}: the same building, grid and scale as from text, everything within {worst * 100:.1f} cm')
    b, s, _ = got['no grid, no dimensions']  # only words say how large it is, and round each sheet runs a frame of two lines that are a wall's thickness apart
    assert not isinstance(b, str), b
    for t, lv in zip(plain['levels'], b['levels'], strict=True):
        size = lambda v: [max(p[k] for p in v['outline']) - min(p[k] for p in v['outline']) for k in (0, 1)]
        assert all(abs(p - q) < 0.03 for p, q in zip(size(t), size(lv))) and (len(lv['walls']), len(lv['openings'])) == (len(t['walls']), len(t['openings'])), (size(lv), len(lv['walls']), len(lv['openings']))
    assert '1:50' in s['warning'], s['warning']
    print('ok  a scale that is only written, on sheets with a double frame: the same walls, doors and windows, and the page says that nothing was there to check the scale by')
    why, s, _ = got['one bay misread']
    assert '6000 + 8000 + 6000 does not come to the 18000 written beside it' in why, why
    print('ok  a number misread:', why)

    # a set of which every page takes 100 seconds of work is told so after a page or two, not when the time one file is given runs out
    import resource, time
    clock, (real, add, limit) = iter(range(0, 10 ** 6, 100)), (time.process_time, see_text.add_text, resource.getrlimit)
    time.process_time, resource.getrlimit = lambda: next(clock), lambda _: (1200, 1205)
    done = []
    see_text.add_text = lambda path, out, note: [(note(i, 50), done.append(i)) for i in range(33)]
    try:
        rd.see(rd.Job(Path(tempfile.mkdtemp()), cap=0), 33, False)
        raise AssertionError('a set that takes an hour was begun')
    except rd.Stop as e:
        assert len(done) < 2 and 'all 33 pages' in str(e), (done, e)
    finally:
        time.process_time, see_text.add_text, resource.getrlimit = real, add, limit
    print('ok  a set too long to read from its shapes is told so after its first pages')

    # the sum itself, on a row of three bays of 5, 6 and 7 m at 10 points per metre
    gx, page = {'A': 0, 'B': 50, 'C': 110, 'D': 180}, type('Page', (), {})()
    scale.measured = lambda *_: []
    word = lambda t, x, y: {'text': t, 'x0': x - 5, 'x1': x + 5, 'top': y, 'bottom': y + 7, 'size': 7, 'upright': True}
    row = lambda *n: [word(t, x, 20) for t, x in zip(n, (25, 80, 145))]
    total = lambda t: [word(t, 90, 5)]
    for words, ppm, right in ((row('5000', '6000', '7000') + total('18000'), 10, True), (row('5.00', '6.00', '7.00') + total('18.00'), 10, True), (row('500', '600', '700') + total('1800'), 10, True),
                              (row('5000', '6000', '1000') + total('18000'), 10, False), (row('5000', '6000', '7000') + total('19000'), 10, False), (row('5000', '6000', '7000'), 10, False),
                              (row('5000', '6000') + total('18000'), 10, False), (row('5000', '6000', '7000') + total('18000'), 12, False)):
        ok, said = scale.adds_up(page, None, words, gx, ppm)
        assert bool(ok) == right and (said == 10 if right else isinstance(said, str)), (ok, said)
    print('ok  a row counts only when its parts come to its total, at the scale found')
