# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "fonttools==4.63.0", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Scanned drawings:  uv run --quiet tools/test_scans.py

Made-up floors are drawn, then turned into scans: askew, folded, unevenly lit, grainy, dusty (tools/pretend_scan.py). What is read from
the pictures is scored against the exact answers. A sheet fed in sideways or upside down must do nearly as well (a door more or less changes from scan to scan), the scanner's own text layer must make no
difference, every part must be marked to be checked, and a scan too coarse to read is refused in plain words. Sheets as surveyors draw old buildings,
with a scale bar, no grid, walls blacked in, a round end, and dimension lines as heavy and as close together as a wall's, must be read too. A schedule that is a photo on a page of a
CAD drawing gives its sizes too. No API key and no cost.
tools/benchmark.py ours --scan 200 does the same with all 72 benchmark drawings.
"""
import argparse, contextlib, io, json, tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pdfplumber
import pypdfium2

import benchmark
import draw_building
import pretend_scan
import read_drawing as rd
import scale
import scans
import schedules
import see_text
import test_curves

CASES = {  # which drawing, how it is scanned, and the least it has to score
    'at 1:50': ('01-plain', {'dpi': 200, 'turn': 1.2}, 0.9),
    'at 1:100, hatched': ('02-hatched', {'dpi': 200, 'turn': -0.7}, 0.9),
    'fed in sideways': ('01-plain', {'dpi': 200, 'turn': 0.5, 'side': 1}, 0.85),
    'upside down, with no door swings drawn': ('04-bare', {'dpi': 200, 'turn': -0.4, 'side': 2}, 0.9),
    'in colour, fed in the other way': ('04-coloured', {'dpi': 200, 'turn': 0.7, 'side': 3, 'colour': True}, 0.9),
    'with a text layer of its own': ('01-plain', {'dpi': 200, 'turn': 1.2}, 0.9),  # the first one again: the layer may not change the reading
    'of an office, with a row of toilet cubicles': ('07-office', {'dpi': 200, 'turn': 0.4, 'seed': 6}, 0.93),  # thin panels in pieces that look like dashes, and a wall's face that comes out thinner than the rest of it
    'too coarse': ('02-plain', {'dpi': 50}, None),
}


SURVEYS = {  # how the sheet is drawn, and the least its walls, doors and windows have to score
    'with its walls blacked in and only a scale bar': ('01-plain', {'fill': 0.05}, 0.95),
    'whose dimension lines look like walls': ('01-plain', {'bar': 'rows', 'weight': 0.3}, 0.95),
    'with a round end, blacked in': ('ROUND', {'fill': 0.05}, None),  # the score knows no curves
}


def read(name, how, layer, survey=None):
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
        job = rd.Job(Path(d), cap=0)
        drawing = benchmark.HOME / 'drawings' / f'{name}.pdf'
        if survey:
            drawing = job.dir / 'drawn.pdf'
            draw_building.draw(test_curves.ROUND if name == 'ROUND' else json.loads(benchmark.answer(name).read_text()), drawing, [], {'bar': True, 'marks': False, 'frame': 3, **survey})
        pretend_scan.scan(drawing, job.dir / 'input.pdf', **how)
        if layer:  # as many scanners write it: words over a picture that still lies askew
            see_text.add_text(job.dir / 'input.pdf', job.dir / 'with.pdf')
            (job.dir / 'with.pdf').replace(job.dir / 'input.pdf')
        try:
            rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
        except rd.Stop as e:
            return str(e), job.s
        return json.loads((job.dir / 'building.json').read_text()), job.s


def photo(name, title):
    """A CAD drawing whose schedule was pasted in as a photo: slightly askew, soft, and a JPEG. title: whether the page also says in letters what it is."""
    from PIL import Image, ImageFilter, ImageOps
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
        job = rd.Job(Path(d), cap=0)
        doc = pypdfium2.PdfDocument(benchmark.HOME / 'drawings' / f'{name}.pdf')
        at = next(i for i in range(len(doc)) if 'SCHEDULE' in doc[i].get_textpage().get_text_range())
        im = doc[at].render(scale=150 / 72).to_pil().convert('L')
        l, t, r, b = ImageOps.invert(im).getbbox()
        im = im.crop((l - 30, t - 30, r + 30, b + 30)).rotate(-1, expand=True, fillcolor=255, resample=Image.BICUBIC).filter(ImageFilter.GaussianBlur(0.7))
        jpeg = io.BytesIO()
        im.save(jpeg, 'JPEG', quality=70)
        w, h = im.width * 0.48, im.height * 0.48
        c = canvas.Canvas(str(job.dir / 'photo.pdf'), pagesize=(w + 200, h + 200))
        if title:
            c.drawString(50, h + 150, 'DOOR AND WINDOW SCHEDULE')
        c.drawImage(ImageReader(jpeg), 50, 100, w, h)
        c.save()
        doc.import_pages(pypdfium2.PdfDocument(job.dir / 'photo.pdf'), index=at)
        del doc[at + 1]
        doc.save(job.dir / 'input.pdf')
        doc.close()
        with pdfplumber.open(job.dir / 'input.pdf') as pdf:
            assert not schedules.schedules(pdf, str(job.dir / 'input.pdf')), 'the schedule can still be read as text'
        rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
        return json.loads((job.dir / 'building.json').read_text()), job.s


def ruler():
    """The scale of a sheet from its scale bar, and from what is written by it, as badly as either may be read."""
    for text, points in (('18" = 1-011', 9), ('I"= 4\'- 0"', 18), ('I" = A\'-O"', 18), ('SCALE 316" = 1\'-0"', 13.5), ('1/4 inch = 1 foot', 18), ('1" = 20\'', 3.6), ('3/4" = 1\'-0"', 54)):
        got = scale.in_words(scale.INCHES.search(scale.clean(text))) * 0.3048
        assert abs(got - points) < 0.01, f'{text}: {got} points a foot, not {points}'
    with tempfile.TemporaryDirectory() as d:
        draw_building.draw(json.loads(benchmark.answer('01-plain').read_text()), Path(d) / 'a.pdf', [], {'bar': True, 'marks': False})
        with pdfplumber.open(Path(d) / 'a.pdf') as pdf:
            page = pdf.pages[0]
            words = page.extract_words(extra_attrs=['size', 'upright'])
            of = next(w for w in words if w['text'] == 'FEET')
            low = lambda w: abs(w['top'] - of['top']) < 25 and w['text'].isdigit()
            nought, rest = next(w for w in words if low(w) and w['text'] == '0'), [w for w in words if not (low(w) and w['text'] == '0')]
            bare = [w for w in words if abs(w['top'] - of['top']) > 5]
            said = {**of, 'x0': nought['x0'] - 80, 'x1': nought['x0'] - 30, 'top': nought['top'], 'bottom': nought['bottom']}
            exact = scale.bars(page, words)[0]
            assert exact[1] == 0.3048 and exact[2] == [0, 5, 10, 15], exact
            for case, some, unit in (('its nought not read', rest, 0.3048), ('no unit by it', bare, None), ('neither', [w for w in bare if w in rest], ()), ('a bar in centimetres', [{**w, 'text': 'CM'} if w is of else w for w in rest], ()),
                                     ('the scale in words beside it', [*(w for w in bare if w in rest), {**said, 'text': f'1:{round(72 / 0.0254 / (exact[0] / 0.3048))}'}], 0.3048)):
                got = scale.bars(page, some)
                assert (not got) if unit == () else got and got[0][1] == unit and abs(got[0][0] / exact[0] - 1) < 0.005, f'{case}: {got}'
    print('ok  the scale from a scale bar: with a number of it missing, and with its unit from the words beside it, but never from a row of numbers alone')


def titles():
    """A title lettered by hand, its words so far apart that each stands alone, still names its storey on a scan. On a CAD sheet nothing is joined."""
    def sheet(*words, tag='Scan'):
        at, out = 100, []
        for text in words:
            out.append({'text': text, 'size': 25, 'x0': at, 'x1': at + 15 * len(text), 'top': 500, 'bottom': 525})
            at = out[-1]['x1'] + 38
        return SimpleNamespace(objects={'image': [{'tag': tag}]}, extract_words=lambda **_: [*out, {'text': 'STORE', 'size': 15, 'x0': 400, 'x1': 470, 'top': 300, 'bottom': 315}])
    names = lambda page: [t['text'] for t in rd.storeys_on(page)]
    assert names(sheet('FIRST', 'FLOOR', 'PLAN,', 'MAIN BUILDING')) == ['FIRST FLOOR PLAN, MAIN BUILDING']
    assert names(sheet('SECOND', 'FLOOR PLAN')) == ['SECOND FLOOR PLAN']
    assert names(sheet('ROOF', 'PLAN')) == names(sheet('FLOOR', 'TILES')) == []
    assert names(sheet('SECOND', 'FLOOR PLAN', tag=None)) == ['FLOOR PLAN']
    print('ok  a title whose words stand far apart names its storey')



if __name__ == '__main__':
    sheet = np.full((400, 400), 250, np.uint8)
    sheet[100:103, 50:200] = sheet[200:203, 50:90] = 188  # as pale as a grey wall's face in the shadow of a fold: one long line, and one short mark
    kept = scans.ink(sheet)
    assert kept[101, 60:190].all() and not kept[195:210].any(), 'a long pale line is a line, and a short one is dirt'
    print('ok  a long pale line is kept as a line, and a short pale mark is not')
    ruler()
    titles()
    for name, title in (('01-plain', True), ('02-office', False)):
        b, s = photo(name, title)
        true = {o['tag']: o for lv in json.loads(benchmark.answer(name).read_text())['levels'] for o in lv['openings'] if o.get('tag')}
        got = [o for o in b['levels'][0]['openings'] if o.get('tag') and (name != '02-office' or o['kind'] == 'door')]
        assert len(got) > 5 and all(abs(o[k] - true[o['tag']][k]) < 0.002 for o in got for k in ('width', 'height')), [(o['tag'], o['width'], o['height']) for o in got]
        assert any('read from a picture of the schedule' in d for d in s['floors'][0]['doubts']), s['floors'][0]['doubts']
        print(f"ok  a schedule that is a photo on a page{'' if title else ' that has no title'}: {len(got)} openings with the sizes it gives, and marked to be checked")
    with ProcessPoolExecutor(3) as ex:
        surveyed = {case: ex.submit(read, name, {'dpi': 200, 'turn': 0.6}, False, how) for case, (name, how, _) in SURVEYS.items()}
        got, scores = dict(zip(CASES, ex.map(read, *zip(*[(n, how, 'layer' in case) for case, (n, how, _) in CASES.items()])))), {}
    for case, (name, _, least) in CASES.items():
        b, s = got[case]
        if least is None:
            assert isinstance(b, str) and 'Nothing was charged' in b or 'could be measured' in b, f'{case}: {b}'
            print(f'ok  a scan {case} is refused:', b[:110])
            continue
        assert not isinstance(b, str), f'{case}: {b}'
        score, wrong = benchmark.score_floor(json.loads(benchmark.answer(name).read_text()), b)
        scores[case] = score['score']
        assert score['score'] >= least, f'{case}: {score} {wrong}'
        lv = b['levels'][0]
        assert lv['sheet']['scan'] and not any(m['sure'] for m in [w[3] for w in lv['walls']] + lv['openings'] + [lv['sheet']['outline']]), f'{case}: a part of a scan passes for sure'
        assert any('this is a scan' in d for d in s['floors'][0]['doubts']), s['floors'][0]['doubts']
        print(f"ok  a scan {case}: {score['score']:.2f} (walls {score['walls']:.2f}, doors {score['doors']:.2f}, windows {score['windows']:.2f}), and every part is marked to be checked")
    a, b = scores['at 1:50'], scores['with a text layer of its own']
    assert abs(a - b) < 0.02, f'the text layer changed the reading: {a} without, {b} with it'
    for case, (name, _, least) in SURVEYS.items():
        b, s = surveyed[case].result()
        assert not isinstance(b, str), f'{case}: {b}'
        assert any('from the scale bar on the sheet' in line for line in s['log']), s['log']
        if least:
            score, wrong = benchmark.score_floor(json.loads(benchmark.answer(name).read_text()), b)
            assert score['score'] >= least, f'{case}: {score} {wrong}'
            print(f"ok  a survey sheet {case}: {score['score']:.2f}")
            continue
        lv = b['levels'][0]
        bows, sides = {round(abs(c['bow']), 1): c['wall'] for c in lv.get('curves') or []}, len(lv['outline'])
        assert sorted(bows) == [0.8, 2.2] and bows[2.2] < sides <= bows[0.8], lv.get('curves')
        glass = sorted((o['at'], o['width']) for o in lv['openings'] if o['wall'] == bows[2.2])
        assert len(glass) == 2 and all(abs(w - 1.8) < 0.1 for _, w in glass) and sum(o['kind'] == 'door' for o in lv['openings']) == 3, lv['openings']
        print(f'ok  a survey sheet {case}: both curves, the two windows in the outer one and the door in the inner one')
