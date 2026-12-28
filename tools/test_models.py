# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""The whole drawing reader with a stand-in for the AI model, free:  uv run --quiet tools/test_models.py

A small server here speaks the OpenAI chat format, as llama-server, vLLM and Ollama do, and answers each job with the
demo clinic's own numbers (its first walls answer is no JSON, to test the retry). So this checks everything around the
model: the pages sorted, the prompts and pictures sent, the answers cleaned, the walls measured from the lines, the floors
stacked. It says nothing about how well any real model reads.
"""
import argparse, base64, json, math, os, re, subprocess, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pypdfium2

import draw_building
import read_drawing as rd

ROOT = Path(__file__).resolve().parent.parent
b = json.loads((ROOT / 'public/samples/clinic.json').read_text())
asked, boxes, refuse, lock = [], [], [], threading.Lock()  # refuse: a function that spoils some answers


def answer(text):
    if re.match(r'Page \d+:', text):
        W, H = draw_building.W, draw_building.H
        return 'sort', {'pages': [{'page': int(n), 'kind': 'other', 'plans': []} for n in re.findall(r'^Page (\d+):', text, re.M)]} if not text.startswith('Page 1:') else {'project': b['name'], 'pages': [{'page': p['page'], 'kind': 'floor plans', 'plans': [
            {'name': p['name'], 'type': 'floor', 'level': p['level'], 'furniture': True, 'box': [p['box'][0] / W, p['box'][1] / H, p['box'][2] / W, p['box'][3] / H]}]} for p in boxes]}
    lv = next(lv for lv in b['levels'] if f"The picture: {lv['name']} plan".lower() in text.lower())
    if 'You are adding the furniture' in text:
        return 'furniture', lv['fixtures']
    return 'walls', {'wallThickness': b['wallThickness'], **{k: lv[k] for k in ('outline', 'walls', 'openings')}}


class Model(BaseHTTPRequestHandler):
    def do_POST(self):
        q = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        parts = q['messages'][0]['content']
        assert self.path == '/v1/chat/completions' and q['model'] == 'stand-in'
        for p in parts:
            if p['type'] == 'image_url':
                assert base64.b64decode(p['image_url']['url'].removeprefix('data:image/jpeg;base64,'))[:2] == b'\xff\xd8'  # a JPEG
        said = '\n'.join(p['text'] for p in parts if p['type'] == 'text')
        what, d = answer(said)
        with lock:
            spoil = what == 'walls' and 'walls' not in asked
            asked.append(what)
        text = refuse[0](what, said) if refuse and refuse[0](what, said) else 'I cannot read this.' if spoil else f'Here it is.\n```json\n{json.dumps(d)}\n```'
        out = json.dumps({'choices': [{'message': {'content': text}, 'finish_reason': 'stop'}]}).encode()
        self.send_response(200); self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)

    def log_message(self, *_):
        pass


server = ThreadingHTTPServer(('127.0.0.1', 0), Model)
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}/v1#stand-in'
os.environ.pop('ANTHROPIC_API_KEY', None)  # nothing here may reach Claude
if len(sys.argv) == 3 and sys.argv[1] == '--serve':  # for tools/check_pages.mjs: the drawing set to upload, and the stand-in for as long as it is wanted
    boxes += draw_building.draw(b, Path(sys.argv[2]))
    print(url, flush=True)
    sys.stdin.read()
    raise SystemExit
how = dict(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=False)

with tempfile.TemporaryDirectory() as d:
    job = rd.Job(Path(d), cap=0)
    boxes += draw_building.draw(b, job.dir / 'input.pdf')
    os.environ['DRAWING_MODELS'] = f'sort={url},walls={url},furniture={url}'
    rd.run(job, argparse.Namespace(**how))
    (who, pictures), = job.s['sent'].items()  # what the page says was sent, and to whom
    assert who.startswith('the model server at http://127.0.0.1:') and pictures >= 2 + 2, job.s['sent']  # walls and furniture of two floors; the pages say themselves what they are
    assert job.s['cost'] == 0 and job.s['estimate'] == 0 and [f['state'] for f in job.s['floors']] == ['done', 'done'], job.s
    assert sorted(asked) == ['furniture', 'furniture', 'walls', 'walls', 'walls'], asked  # one walls answer asked for again
    got = json.loads((job.dir / 'building.json').read_text())
    for lv, back in zip(b['levels'], got['levels'], strict=True):
        assert (len(back['openings']), back['fixtures']) == (len(lv['openings']), lv['fixtures']), back['name']
        assert back['height'] == lv['height'] or lv is b['levels'][-1], back['name']  # no plan gives the top floor's height: it is assumed
        # the walls measured from the lines: each of the drawing's own, and none besides (an open door's leaf once made one)
        near = lambda w, v: max(min(math.dist(w[0], v[0]), math.dist(w[0], v[1])), min(math.dist(w[1], v[0]), math.dist(w[1], v[1]))) < 0.15 and abs(w[2] - v[2]) < 0.005
        assert len(back['walls']) == len(lv['walls']) and all(any(near(w, v) for v in back['walls']) for w in lv['walls']), (back['name'], back['walls'])
        assert back['outline'] == lv['outline'], back['name']
        print(f"ok  {lv['name']}: {len(back['walls'])} inside walls, {len(back['openings'])} doors and windows, {len(back['fixtures'])} pieces of furniture")

    # the same as the app starts it: the PDF opened by the shut-in process, every question asked by the one outside
    fresh = lambda: [f.unlink() for f in Path(d).glob('*.json') if f.name != 'input.boxes.json']
    fresh(); asked.clear()
    r = subprocess.run([sys.executable, str(ROOT / 'tools/read_drawing.py'), d, '--yes', '--cap', '0'], capture_output=True, text=True, timeout=120)
    s = json.loads((job.dir / 'status.json').read_text())
    assert r.returncode == 0 and s['done'] and not s['error'], (s, r.stdout[-2000:], r.stderr[-2000:])
    assert s['sent'] == job.s['sent'] and s['cost'] == 0 and sorted(asked) == ['furniture', 'furniture', 'walls', 'walls', 'walls'], (s['sent'], asked)
    assert json.loads((job.dir / 'building.json').read_text())['levels'] == got['levels']
    print('ok  the same building when the PDF is opened in a process without keys or network')

    # stopped after one floor, and started again: only what is missing is asked for. Then a floor that failed, read again beside a corrected one
    fresh(); asked.clear()
    def broken(what, text):
        if what == 'walls' and 'The picture: GROUND' in text or what == 'furniture' and 'The picture: FIRST' in text:
            return 'nothing to be read here'
    run = lambda *more: (subprocess.run([sys.executable, str(ROOT / 'tools/read_drawing.py'), d, '--cap', '0', *more], capture_output=True, text=True, timeout=120), json.loads((job.dir / 'status.json').read_text()))[1]
    refuse.append(broken)
    s = run()
    assert s['stage'] == 'confirm' and not s['done'] and not s['error'] and not asked, (s, asked)
    (job.dir / 'go.json').write_text('{"floors": [0, 1]}')
    s = run()
    assert s['done'] and s['error'] and [f['state'] for f in s['floors']] == ['failed', 'failed'], s
    assert sorted(asked) == ['furniture', 'furniture', 'walls', 'walls', 'walls'], asked  # each bad answer asked for twice; the first floor's walls were good
    refuse[:] = [lambda what, text: 'no' if 'The picture: GROUND' in text else None]
    asked.clear(); s = run()
    assert s['done'] and not s['error'] and [f['state'] for f in s['floors']] == ['failed', 'done'] and sorted(asked) == ['furniture', 'walls', 'walls'], (s, asked)  # the upper floor's walls came from before
    first = json.loads((job.dir / 'building.json').read_text())
    assert first['levels'][0]['name'].endswith('(not read)') and first['levels'][1] == got['levels'][1]
    (job.dir / 'building-read.json').write_text(json.dumps(first))
    first['levels'][1]['openings'].pop(); first['name'] = 'Corrected'  # by a person, on the page
    (job.dir / 'building.json').write_text(json.dumps(first))
    refuse.clear(); asked.clear(); s = run()
    last = json.loads((job.dir / 'building.json').read_text())
    assert [f['state'] for f in s['floors']] == ['done', 'done'] and sorted(asked) == ['furniture', 'walls', 'walls'] and s['sent'][who] > pictures, (s, asked)
    assert last['levels'][0] == got['levels'][0] and last['levels'][1] == first['levels'][1] and last['name'] == 'Corrected' and json.loads((job.dir / 'building-read.json').read_text())['levels'] == got['levels']
    asked.clear(); run()
    assert not asked, asked
    print('ok  a reading that stopped is picked up again: only what is missing is asked for, and corrections stay')
    fresh()

    # a page whose words do not say what it is: that page alone is asked about, and what comes back joins what was found here
    from reportlab.pdfgen import canvas
    c = canvas.Canvas(str(job.dir / 'more.pdf'), pagesize=(draw_building.W, draw_building.H)); c.drawString(100, 100, 'Sheet 9'); c.save()
    set_ = pypdfium2.PdfDocument(job.dir / 'input.pdf'); set_.import_pages(pypdfium2.PdfDocument(job.dir / 'more.pdf')); set_.save(job.dir / 'joined.pdf')
    pages = len(set_)
    os.replace(job.dir / 'joined.pdf', job.dir / 'input.pdf')
    asked.clear(); s = run()
    assert asked == ['sort'] and [(p['page'], p['by']) for p in s['pages']] == [(n, 'ai' if n == pages else 'text') for n in range(1, pages + 1)] and len(s['floors']) == 2 and sum(s['sent'].values()) == 1, (asked, s)
    print('ok  only a page that its own words do not settle is shown to the model')
    # a person says it holds a plan: it is looked at again, and when it cannot be measured the page says why
    (job.dir / 'asked.json').write_text(json.dumps({'pages': [pages]}))
    asked.clear(); s = run()
    assert not asked and s['pages'][-1] == {'page': pages, 'kind': 'floor plans', 'by': 'you'} and len(s['floors']) == 2 and s['left_out'][0]['name'].startswith('Page'), (asked, s)
    (job.dir / 'asked.json').unlink()
    print('ok  a page named by hand is searched for its plan')
    fresh()

    # a small model calls every page it is shown page 1: what it finds there belongs to the page it was asked about
    asked.clear()
    refuse.append(lambda what, text: what == 'sort' and json.dumps({'project': None, 'pages': [{'page': 1, 'kind': 'floor plans', 'plans': [{'name': 'Attic floor plan', 'type': 'floor', 'level': None, 'box': [0.1, 0.1, 0.9, 0.9]}]}]}))
    s = run(); refuse.clear()
    assert asked == ['sort'] and s['pages'][-1] == {'page': pages, 'kind': 'floor plans', 'by': 'ai'} and 'Attic floor plan' in [f['name'] for f in s['left_out'] + s['floors']], (asked, s)
    fresh()
    print('ok  a plan found on the page that was asked about is kept, whatever number the model gives that page')

    # one job left to Claude and no key: it says so instead of starting
    for setting, why in ((f'walls={url}', 'no ANTHROPIC_API_KEY'), ('wall=http://127.0.0.1', 'DRAWING_MODELS'), ('walls=claude', 'DRAWING_MODELS')):
        os.environ['DRAWING_MODELS'] = setting
        try:
            rd.run(rd.Job(Path(d), cap=0), argparse.Namespace(**how))
            raise SystemExit(f'"{setting}" should have stopped the reader')
        except rd.Stop as e:
            assert why in str(e), e
    # a model that is not there: the floor fails in plain words
    os.environ['DRAWING_MODELS'] = ','.join(f'{w}=http://127.0.0.1:9/v1' for w in ('sort', 'walls', 'furniture'))
    try:
        rd.run(rd.Job(Path(d), cap=0), argparse.Namespace(**how))
        raise SystemExit('a missing model server should have stopped the reader')
    except rd.Stop as e:
        assert 'did not answer' in str(e), e
print('ok  the model setting: wrong names, a missing key and a missing server each stop with a reason')
