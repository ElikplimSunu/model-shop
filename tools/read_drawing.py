# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["anthropic==2.4.0", "ezdxf==1.4.5", "pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Reads an architectural drawing set (a CAD PDF with a text layer, or a DXF) into a Model Shop building, with Claude.

    uv run tools/read_drawing.py <job dir>          # the job dir holds input.pdf or input.dxf; writes status.json, building.json, check-<n>.jpg

A DXF is first laid out as PDF pages (tools/dxf_sheets.py), and read as those. A free check then has the words of a PDF with no dimension numbers read from their shapes (tools/see_text.py).
The steps: 1 sort the pages (from their own titles; Claude looks at the sheets these leave open), 2 find each floor (grid lines and scale
measured from the PDF's own text, never the written scale), 3 walls, doors and windows and 4 furniture (one Claude
reading each per floor, then the walls measured from the drawing's own lines, free), 5 stack the floors by their
level marks, 6 draw every reading over its plan for checking.
After step 2 it stops, so nothing costly starts unseen: started again with a go.json in the job dir, {"floors": [0, 2]}, it reads those.
Every finished step, floor and answer of a model is kept in the job dir (steps.json, floor-<n>.json, answer-<hash>.json) and used again,
so a reading that was stopped, cancelled or failed picks up where it was, and nothing is asked or paid for twice.
--lines reads walls, doors and windows from the drawing's own lines instead (tools/read_lines.py): no model, no key, no
cost, no furniture. It finds the floor plans itself too, so --boxes is only for a sheet where that goes wrong.
Dev flags: --boxes <json> skips step 1 with known plan boxes; --only <names>; --stop-after sort|find; --yes; --cap <dollars>.
The PDF is a stranger's file, so two processes share the work: this one holds the key and talks to the models, and starts the
one that opens the PDF, shut in with no key and no network (tools/shut_in.py). That one asks for each reading over a pipe.
The API key comes from ANTHROPIC_API_KEY (the app passes it on from .env.local).
Another model can do any of the three jobs (sort, walls, furniture): DRAWING_MODELS names a server that speaks the OpenAI
chat format, as llama-server, vLLM and Ollama do, for example  DRAWING_MODELS="walls=http://127.0.0.1:8080/v1#its-name".
"""
import argparse, base64, faulthandler, hashlib, io, json, math, os, re, signal, statistics, subprocess, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pdf_walls  # tools/pdf_walls.py, beside this script
import scale  # tools/scale.py
import shut_in  # tools/shut_in.py

MODEL, PRICE_IN, PRICE_OUT = 'claude-opus-5-5', 4 / 1e6, 20 / 1e6  # dollars per token; thinking is billed as output
MAX_OUT, SIDE, PER_FLOOR = 32000, 2576, 0.50  # output cap per call; picture side (Claude's full resolution); $ per floor (measured 17 Nov: two floors, walls and furniture, $0.98 and $1.02)
KINDS = ['desk', 'table', 'chair', 'armchair', 'sofa', 'cabinet', 'counter', 'sink', 'fridge', 'wc', 'basin', 'planter', 'stair', 'landing']  # lib/building.ts SHAPES
LABEL = re.compile(r"([A-Z]{1,2}|\d{1,2})(\.\d|['\u2019\u2032]{1,2})?")  # grid bubble text: A, 12, and lines put in between later: B.1, 4.5, A'


faulthandler.enable()  # a crash inside PDFium (native code) still leaves a trace in the log
PDFIUM = threading.Lock()  # PDFium is not thread-safe: two floors rendering at once killed the reader outright (17 Nov)


class Stop(Exception):
    """A reason to stop, said in words the page can show."""


# ---------- progress, written for the app to poll ----------

class NoGrid(Stop):
    """A plan whose grid was not found: there may be none."""


class Job:
    def __init__(self, folder: Path, cap: float):
        self.dir, self.cap, self.lock = folder, cap, threading.Lock()
        self.s = {'stage': 'start', 'log': [], 'cost': 0.0, 'cap': cap, 'floors': [], 'done': False, 'error': None, 'sent': {}}
        self.reserved, self.models = 0.0, {}
        self.reply = None  # who answers a question: the models themselves, or the process outside that holds the key

    def carry_on(self):  # an earlier run on this drawing: what it cost and what it sent still counts
        try:
            old = json.loads((self.dir / 'status.json').read_text())
            self.s.update(cost=float(old.get('cost') or 0), sent=dict(old.get('sent') or {}), log=list(old.get('log') or []))
        except (OSError, ValueError, TypeError, AttributeError):
            pass

    def keep(self, name: str, what):  # whole or not at all
        tmp = self.dir / f'{name}.tmp'
        tmp.write_text(json.dumps(what))
        os.replace(tmp, self.dir / name)

    def kept(self, name: str):
        try:
            return json.loads((self.dir / name).read_text())
        except (OSError, ValueError):
            return None

    def save(self):
        tmp = self.dir / 'status.tmp'
        tmp.write_text(json.dumps(self.s, indent=1))
        os.replace(tmp, self.dir / 'status.json')

    def log(self, msg: str, **changes):
        with self.lock:
            self.s['log'] = (self.s['log'] + [f"{time.strftime('%H:%M:%S')} {msg}"])[-40:]
            self.s.update(changes)
            self.save()
        print(msg, flush=True)

    def floor(self, i: int, **changes):
        with self.lock:
            self.s['floors'][i].update(changes)
            self.save()

    def sending(self, who: str, content: list):  # what left this computer, for the page to say
        with self.lock:
            self.s['sent'][who] = self.s['sent'].get(who, 0) + sum(c['type'] == 'image' for c in content)
            self.save()

    # spend control: every call books its worst case before it starts, so four floors at once cannot overshoot the cap
    def book(self, tokens_in: int) -> float:
        worst = tokens_in * PRICE_IN + MAX_OUT * PRICE_OUT
        with self.lock:
            if self.s['cost'] + self.reserved + worst > self.cap:
                raise Stop(f"the ${self.cap:.2f} cap for this drawing would be passed (spent ${self.s['cost']:.2f})")
            self.reserved += worst
        return worst

    def settle(self, worst: float, cost: float):
        with self.lock:
            self.reserved -= worst
            self.s['cost'] = round(self.s['cost'] + cost, 3)
            self.save()


# ---------- the models: Claude, or another one for any of the jobs ----------

def picture(im, quality=88) -> dict:
    buf = io.BytesIO()
    im.convert('RGB').save(buf, 'JPEG', quality=quality)
    return {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': base64.b64encode(buf.getvalue()).decode()}}


def parse(text: str):
    blocks = re.findall(r'```(?:json)?\s*(.*?)```', text, re.S)
    starts = [i for i in (text.find('{'), text.find('[')) if i >= 0]
    for s in blocks[-1:] + ([text[min(starts):]] if starts else []):
        try:
            return json.loads(s)
        except ValueError:
            pass
    raise ValueError('the answer was not valid JSON')


def models() -> dict:
    """Which jobs another model does instead of Claude, from DRAWING_MODELS: {job: url#name}."""
    out = {}
    for part in filter(None, (p.strip() for p in os.environ.get('DRAWING_MODELS', '').split(','))):
        what, _, url = part.partition('=')
        if what not in ('sort', 'walls', 'furniture') or not url.startswith(('http://', 'https://')):
            raise Stop(f'DRAWING_MODELS has "{part}": write it as sort=, walls= or furniture= and the address of a model server')
        out[what] = url
    return out


def claude(job: Job, client, content: list, tokens_in: int) -> str:
    worst = job.book(tokens_in)
    job.sending(f'Claude ({MODEL}) at Anthropic', content)
    cost = 0.0
    try:
        with client.messages.stream(model=MODEL, max_tokens=MAX_OUT, output_config={'effort': 'high'},
                                    messages=[{'role': 'user', 'content': content}]) as s:
            m = s.get_final_message()
        cost = m.usage.input_tokens * PRICE_IN + m.usage.output_tokens * PRICE_OUT
    finally:
        job.settle(worst, cost)
    if m.stop_reason == 'refusal':
        raise Stop('Claude declined to read this page')
    if m.stop_reason == 'max_tokens':
        raise ValueError('the answer was cut off at the length limit')
    return ''.join(b.text for b in m.content if b.type == 'text')


def other_model(job: Job, url: str, content: list) -> str:
    base, _, name = url.partition('#')
    job.sending(f'the model server at {base}', content)
    parts = [c if c['type'] == 'text' else {'type': 'image_url', 'image_url': {'url': f"data:{c['source']['media_type']};base64,{c['source']['data']}"}} for c in content]
    body = json.dumps({'model': name or 'default', 'max_tokens': MAX_OUT, 'messages': [{'role': 'user', 'content': parts}]}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(base.rstrip('/') + '/chat/completions', body, {'Content-Type': 'application/json'}), timeout=900) as r:
            c = json.load(r)['choices'][0]
        text = c['message']['content']
    except (OSError, ValueError, LookupError, TypeError) as e:
        raise Stop(f'the model at {base} did not answer ({type(e).__name__}: {e})')
    if c.get('finish_reason') == 'length':
        raise ValueError('the answer was cut off at the length limit')
    return text or ''


def set_up(job: Job, jobs: set):
    """Who does each job, and how: checked before anything is asked. Gives back the function that asks."""
    job.models = models() if jobs else {}
    client = None
    if jobs - job.models.keys():
        if not os.environ.get('ANTHROPIC_API_KEY'):
            raise Stop('no ANTHROPIC_API_KEY: add it to .env.local and restart the app')
        import anthropic
        client = anthropic.Anthropic(max_retries=5)  # a new key's rate limits: four floors at once may hit them
    return lambda what, content, tokens_in: other_model(job, job.models[what], content) if what in job.models else claude(job, client, content, tokens_in)


def ask(job: Job, what: str, content: list, check, tokens_in: int):
    """One reading by the model that does this job; one retry when the answer is unusable. Returns the checked JSON.
    An answer that was good is kept, and the same question to the same model is not asked again."""
    asked = hashlib.sha256(json.dumps([what, job.models.get(what, MODEL), content]).encode()).hexdigest()
    name = f'answer-{asked[:24]}.json'
    d = job.kept(name)
    if d is not None:
        return d
    for attempt in (1, 2):
        try:
            d = parse(job.reply(what, content, tokens_in))
            check(d)
            job.keep(name, d)
            return d
        except (ValueError, KeyError, TypeError, IndexError) as e:
            if attempt == 2:
                raise Stop(f'two unusable answers ({e})')
            content = content + [{'type': 'text', 'text': f'Your previous answer could not be used: {e}. Reply again, with only the JSON.'}]


# ---------- step 1: sort the pages ----------

SORT = """These are pages of one architectural drawing set, each labelled with its page number. For every page, say what it is, and give every separate floor plan drawn on it.
Reply with only JSON:
{"project": "the building's name if written, else null",
 "pages": [{"page": 1, "kind": "cover | floor plans | elevations | sections | legend | schedule | details | site | other",
   "plans": [{"name": "the plan's title as written, e.g. First floor plan",
              "type": "floor | part | finishes | roof | ceiling | site | other",
              "level": "the floor level in metres as written on the drawing (e.g. +2.80 gives 2.8, -5.60 gives -5.6), or null if not written",
              "box": [left, top, right, bottom]}]}]}
box: fractions from 0 to 1 of the page width and height, enclosing the whole plan with its grid bubbles and dimension lines, but no other drawing and not the title block. plans is [] on pages without floor plans. type "floor" is ONLY the general arrangement plan of a whole storey (walls, doors, furniture of the full floor); an enlarged or partial plan (one apartment, room, stair, toilet, foyer, core) is "part"; a finishes, flooring or furniture-layout plan of a storey is "finishes"; a reflected ceiling plan is "ceiling". If a storey has several whole-storey plans, only one of them is "floor"."""


def sort_pages(job, pdf, only):
    """What the model makes of the pages numbered in `only`: the ones their own text does not settle."""
    pages, project = [], None
    step = 1 if 'sort' in job.models else 20  # a small model on a server of your own has room for one sheet at a time
    for start in range(0, len(only), step):
        content, some = [], only[start:start + step]
        for i in (n - 1 for n in some):
            p = pdf.pages[i]
            im = p.to_image(resolution=1200 * 72 / max(p.width, p.height)).original
            content += [{'type': 'text', 'text': f'Page {i + 1}:'}, picture(im, 75)]
        content.append({'type': 'text', 'text': SORT})
        job.log(f"Sorting page(s) {', '.join(map(str, some))} of {len(pdf.pages)}")
        d = ask(job, 'sort', content, lambda d: d['pages'][0]['kind'] and [pdf.pages[int(p['page']) - 1] for p in d['pages']], tokens_in=1600 * (len(content) // 2) + 1500)
        if len(some) == 1 and len(d['pages']) == 1:
            d['pages'][0]['page'] = some[0]  # asked about one page, a small model may call it page 1 whatever its number
        pages += [p for p in d['pages'] if int(p['page']) in some]
        project = project or d.get('project')
    plans = []
    for pg in pages:
        p = pdf.pages[int(pg['page']) - 1]
        for pl in pg.get('plans') or []:
            if pl.get('type') != 'floor':
                continue
            l, t, r, b = pl['box']
            pad = 0.03
            box = [max(0, (l - pad) * p.width), max(0, (t - pad) * p.height), min(p.width, (r + pad) * p.width), min(p.height, (b + pad) * p.height)]
            lv = pl.get('level')
            plans.append({'page': int(pg['page']), 'name': pl['name'], 'level': float(lv) if isinstance(lv, (int, float)) or (isinstance(lv, str) and re.fullmatch(r'[+-]?\d+(\.\d+)?', lv)) else None,
                          'box': box})
    return project, plans, {int(pg['page']): str(pg.get('kind') or 'other')[:20] for pg in pages}


SHORT = r'\b(?:GF|[LU]GF|[1-9]\d?F|B[1-9]F?)(?=\b|plan)'  # GF PLAN, 1F PLAN, B1 PLAN, and 1FPLAN as it is read from shapes
STOREY = re.compile(rf'^(?=.*(?:\b|\dF|GF|B\d)[pdr]lans?\b)(?=.*(?:(?:\b|first|second|third|fourth|fifth|ground|main|upper|lower)(?:floor|level|storey|story|basement|cellar|ground|mezzanine|attic|penthouse)\b|{SHORT}))(?!.*\b((roof|site)(?!\s*(and|&|/|\+))|ceiling|key|finish|finishes|foundation|framing|part|enlarged|detail|details)\b)', re.I)


def same_storey(a, b, names):
    """Whether two plans' names are for one storey: both name it, or one says no more than floor plan in a set where every other names the same one."""
    from levels import storey
    bare = lambda n: not re.sub(r"\b(overall|general|floor|plans?|proposed|existing|new|the|page|\d+)\b|[^a-z]", '', n, flags=re.I)
    x, y = storey(a), storey(b)
    if x is not None and y is not None:
        return x == y
    said = {storey(n) for n in names if not bare(n)}
    return x is not y and bare(a if x is None else b) and len(said) == 1 and None not in said


def in_order(label):
    """Where a grid name comes in its row: letters or numbers, then A, A', B, B.1, B.2, C ... Z, AA."""
    main, extra = LABEL.fullmatch(label).groups()
    return main.isdigit(), (int(main), '') if main.isdigit() else (len(main), main), extra or ''


def runs(words, along, across):
    """Rows (along=0) or columns (along=1) of grid bubbles: text of one size on one line. A label seen twice starts another plan's row."""
    rows = []
    for w in sorted(words, key=lambda w: centre(w)[across]):
        for r in rows:
            if abs(centre(r[-1])[across] - centre(w)[across]) < 0.25 * w['size']:
                r.append(w); break
        else:
            rows.append([w])
    out = []
    for r in rows:
        r.sort(key=lambda w: centre(w)[along])
        cut = [[]]
        for w in r:
            if w['text'] in [v['text'] for v in cut[-1]]:
                cut.append([])
            cut[-1].append(w)
        for c in cut:  # A, B, C or 4, 3, 2: in order, or it is a line of ordinary words
            names = [in_order(w['text']) for w in c]
            if len(c) > 1 and len({k[0] for k in names}) == 1 and names in (sorted(names), sorted(names, reverse=True)):
                out.append(c)
    return out


def paper(page):
    """The part of a sheet that is drawn on: inside its printed frame, whose two lines pass for a wall round everything. A frame runs along
    at least three sides of the sheet, near its edge and nearly as long as it, with next to no words beyond it: a building has its title there."""
    size, whole = (page.width, page.height), [0, 0, page.width, page.height]
    lines = [(a[0], -a[1], b[0], -b[1]) for a, b, *_ in pdf_walls.strokes(page, whole, 0, 0, 1, colours=lambda c: True)]
    # a survey's printed sheet has a wider margin to be bound by, with the printer's own small words in it: believed only when the frame goes all the way round
    for margin, share, step, least in ((0.1, 0.02, 0.03, 3), (0.15, 0.12, 0.05, 4)):
        out, sides = list(whole), 0
        for side in range(4):  # left, top, right, bottom
            k, far = side % 2, side > 1
            off = lambda v: size[k] - v if far else v  # how far in from this edge
            said = sorted(off((c['x0'] + c['x1']) / 2 if k == 0 else (c['top'] + c['bottom']) / 2) for c in page.chars)
            rows = {}
            for l in lines:
                if abs(l[k] - l[k + 2]) < 0.004 * size[1 - k] and off(l[k]) < margin * size[k]:
                    rows.setdefault(round(off(l[k]) / 3), []).append(l)
            edge = None
            for at in sorted(rows):
                near = sorted(sorted((l[1 - k], l[3 - k])) for d in (0, 1, 2) for l in rows.get(at + d, ()))
                long, end = 0, 0
                for a, z in near:
                    long, end = long + max(0, z - max(a, end)), max(end, z)
                deep = max(off(l[j]) for l in rows[at] for j in (k, k + 2)) + 2
                if long > 0.8 * size[1 - k] and (edge is None or deep - edge < step * size[k]) and sum(v < deep for v in said) <= share * len(said):
                    edge = deep
            if edge:
                sides += 1
                out[side] = size[k] - edge if far else edge
        if sides >= least:
            return out
    return whole


def beside(here, page):
    """The box of each plan on a page: what `here` says of it, and a margin for what is drawn past that, but not into the plan beside it."""
    out, whole = [], paper(page) if here else None
    for h in here:
        box, pad = list(whole), 0.15 * max(h[2] - h[0], h[3] - h[1])
        for k in range(4):
            far = h[k] - pad if k < 2 else h[k] + pad
            for o in here:
                level = min(h[3], o[3]) > max(h[1], o[1]) if k % 2 == 0 else min(h[2], o[2]) > max(h[0], o[0])
                if o is not h and level and (o[(k + 2) % 4] <= h[k] if k < 2 else o[(k + 2) % 4] >= h[k]):
                    mid = (h[k] + o[(k + 2) % 4]) / 2
                    far = max(far, mid) if k < 2 else min(far, mid)
            box[k] = max(box[k], far) if k < 2 else min(box[k], far)
        out.append(box)
    return out


def gap(h, t):
    """How far a title stands from a plan."""
    return max(h[0] - t['x1'], t['x0'] - h[2], 0) + max(h[1] - t['bottom'], t['top'] - h[3], 0)


def on_the_edge(row, k, page):
    """Whether a row of labels is the sheet's own: letters and numbers evenly along its border, by which people say where on the paper to look."""
    size, at, spots = (page.width, page.height), centre(row[0])[1 - k], [centre(w)[k] for w in row]
    steps = [b - a for a, b in zip(spots, spots[1:])]
    return min(at, size[1 - k] - at) < 0.04 * min(size) and spots[-1] - spots[0] > 0.45 * size[k] and max(steps) < 1.05 * min(steps)


def plans_on(page, words, titles):
    """The plans whose grid bubbles stand along two sides of them, each as the box of its bubbles."""
    here = []
    words = [w for w in words if w['upright'] and LABEL.fullmatch(w['text'])]
    for size in sorted({round(w['size']) for w in words}, reverse=True):
        same = [w for w in words if abs(w['size'] - size) <= 0.5]
        for row in runs(same, 0, 1):
            xs, y = [centre(w)[0] for w in row], centre(row[0])[1]
            span = xs[-1] - xs[0]
            if span < 0.08 * page.width or on_the_edge(row, 0, page):
                continue  # a little table of letters
            best = None
            for col in runs(same, 1, 0):
                ys, x = [centre(w)[1] for w in col], centre(col[0])[0]
                off = max(xs[0] - x, x - xs[-1])  # how far beside the row's ends, and the row above or below the column's
                if in_order(row[0]['text'])[0] == in_order(col[0]['text'])[0] or ys[-1] - ys[0] < 0.08 * page.height or on_the_edge(col, 1, page) or not 0 <= off < 0.6 * span or not -0.6 < (ys[0] - y) / (ys[-1] - ys[0]) < 1.6:
                    continue
                if best is None or off < best[0]:
                    best = off, [min(xs[0], x), min(ys[0], y), max(xs[-1], x), max(ys[-1], y)]
            if best and not any(min(best[1][2], h[2]) > max(best[1][0], h[0]) and min(best[1][3], h[3]) > max(best[1][1], h[1]) for h in here):
                here.append(best[1])  # bubbles on all four sides give the same plan again: once is enough
    here.sort(key=lambda h: (int(h[1] / page.height * 2.5), h[0]))
    out = []
    for h, box in zip(here, beside(here, page)):
        pad = 0.15 * max(h[2] - h[0], h[3] - h[1])
        near = min((t for t in titles if gap(h, t) < 0.4 * (h[3] - h[1])), key=lambda t: (gap(h, t) > pad * 2, -round(t['size']), gap(h, t)), default=None)
        if near:
            out.append((near, box))
    return out


def bare_plans_on(page, words, titles):
    """The plans of a page with no grid: where pairs of lines make walls that hang together, each under the title nearest to it."""
    import read_lines
    whole = paper(page)
    size = scale.by_lines(page, whole, words) or (scale.by_bar(page, whole, words, near=titles[0]) or scale.by_sums(page, whole, words) or [None])[0]
    if not size:
        lines = lines_of(page)
        size = next((w for t in titles for w in [scale.written(page, lines, t)] if w), None)
    if not size:
        return []
    k = size[0]
    here = [[x0 * k, -y1 * k, x1 * k, -y0 * k] for x0, y0, x1, y1 in read_lines.clusters(page, whole, k)]
    large = lambda h: (h[2] - h[0]) * (h[3] - h[1])

    def strip(h):
        """Is it the band of a title block, along one side of the sheet?"""
        long = [(h[k + 2] - h[k]) / (whole[k + 2] - whole[k]) for k in (0, 1)]
        return any(long[k] > 0.5 and long[1 - k] < 0.3 and min(abs(h[3 - k] - whole[3 - k]), abs(h[1 - k] - whole[1 - k])) < 0.08 * (whole[3 - k] - whole[1 - k]) for k in (0, 1))
    boxes, out = beside(here, page), []
    plans = [h for h in here if not strip(h)] or here
    big = [h for h in plans if large(h) > 0.05 * max(map(large, plans))]  # letters drawn as lines, in a title block, hang together like walls
    for t in titles:
        near = min((h for h in big if gap(h, t) < 0.6 * (h[3] - h[1])), key=lambda h: gap(h, t), default=None)
        if near and not any(near is h for _, h in out):
            out.append((t, near))
    if not out and titles and all(same_storey(t['text'], titles[0]['text'], []) for t in titles):  # its name stands only in the title block, far from the plan
        out = [(max(titles, key=lambda t: t['size']), max(big, key=large))] if big else []
    return [(t, boxes[here.index(h)]) for t, h in out]


def lines_of(page):
    """The page's words, those of one line together, as its titles are written."""
    return page.extract_words(extra_attrs=['size'], keep_blank_chars=True, x_tolerance_ratio=0.6)


def storeys_on(page):
    """The lines that name a storey. By hand a title is often spaced so wide that its words stand apart, so on a scan they are joined."""
    import read_lines
    lines = lines_of(page)
    titles = [t for t in lines if STOREY.search(t['text'])]
    if not read_lines.scanned(page):
        return titles
    out = []
    for t in titles or [t for t in lines if re.fullmatch(r'\W*(floor|storey|story|level|plan)\W*', t['text'], re.I)]:
        row, last = [t], None
        while last != len(row):  # its neighbours of about the same size, no further off than twice that
            last = len(row)
            row += [w for w in lines if not any(w is r for r in row) and 0.7 < w['size'] / t['size'] < 1.4 and abs(w['bottom'] - t['bottom']) < 0.4 * t['size']
                    and any(-0.2 * t['size'] < max(w['x0'] - r['x1'], r['x0'] - w['x1']) < 2 * t['size'] for r in row)]
        row.sort(key=lambda w: w['x0'])
        whole = {**t, 'text': ' '.join(w['text'] for w in row), 'x0': row[0]['x0'], 'x1': row[-1]['x1'], 'top': min(w['top'] for w in row), 'bottom': max(w['bottom'] for w in row)}
        if len(row) == 1 or len(whole['text']) > 60 or not STOREY.search(whole['text']):
            whole = t
        if STOREY.search(whole['text']) and not any(whole['text'] == o['text'] and whole['x0'] == o['x0'] for o in out):
            out.append(whole)
    return out


KIND = [(k, re.compile(w, re.I)) for k, w in (  # a CAD program can leave the spaces out: FRONTSIDEELEVATION
    ('cover', r'\b(cover|title) sheet\b|\b(list|index|register) of drawings\b|\bdrawings? (list|index|register)\b'), ('schedule', r'schedules?\b'), ('legend', r'legends?\b|\babbreviations\b'),
    ('site', r'\b(site|block|location|key|master) ?plans?\b'), ('details', r'\bdetails?\b|\benlarged\b|\bpart(ial)? plans?\b'), ('elevations', r'elevations?\b'), ('sections', r'(?<!inter)(?<!cross-)sections?\b|\bsection ?[a-z0-9]'),
    ('other', r'\b(roof|rf|ceiling|rcp|finish(es)?|foundation|footing|framing|drainage|electrical|lighting|demolition)( [a-z]+){0,2} ?(plans?|layouts?)\b|\bperspectives?\b'))]


def kind_of(titles):
    """What the titles of a page make it, or None when they do not say, or say two things as loudly. `titles`: its lines of words.
    A title is larger than most of the page, or stands there twice: under the drawing and in the title block."""
    short = [t for t in titles if len(t['text'].strip()) <= 60]
    twice = [plain(t['text']) for t in short if len(t['text'].split()) <= 4 and any(w.search(t['text']) for _, w in KIND)]
    said = [(t['size'], k) for t in short for k in [next((k for k, w in KIND if w.search(t['text'])), None)] if k]
    most = max((size for size, _ in said), default=0)
    if not said or any(re.search(r'\bplans?(?![a-z])|plans?\b', t['text'], re.I) and not any(w.search(t['text']) for k, w in KIND if k in ('site', 'details', 'other')) for t in short):
        return None  # no title, or a word of a plan somewhere: many a floor plan has General notes or Legend as its largest words
    if most < 1.3 * statistics.median(t['size'] for t in titles) and len(set(twice)) == len(twice):
        return None  # words in passing
    top = {k for size, k in said if size > 0.9 * most}
    return top.pop() if len(top) == 1 else 'other'


def titles_of(path):
    """The runs of words on each page with their heights, by the quick text reader: a big set would take minutes with the thorough one."""
    import pypdfium2 as pdfium
    with PDFIUM:
        doc = pdfium.PdfDocument(path)
        for i in range(len(doc)):
            page = doc[i]
            text, high, out = page.get_textpage(), page.get_height(), []
            for k in range(text.count_rects()):
                x0, y0, x1, y1 = text.get_rect(k)
                for said in {' '.join(line.split()) for line in text.get_text_bounded(x0, y0, x1, y1).splitlines()} - {''}:  # two where words read from shapes lie over others
                    out.append({'text': said, 'x0': x0, 'x1': x1, 'top': high - y1, 'bottom': high - y0, 'size': min(y1 - y0, x1 - x0) if len(said) > 2 else y1 - y0, 'upright': True})
            yield i + 1, out
            text.close(); page.close()
        doc.close()


def by_text(pdf, path, all_=False):
    """Step 1 on this computer, free: the plans that the text of a set gives, what each page is, and the pages it does not settle.
    `all_`: also the plans of a page that may hold another. A page is settled as floor plans when each title on it that names a storey stands by a plan, and as something else by its own title."""
    plans, kinds, open_ = find_plans(pdf, path), {}, []
    for n, titles in list(titles_of(path)):
        found, storeys = {plain(p['name']) for p in plans if p['page'] == n}, [t for t in titles if len(t['text']) <= 60 and STOREY.search(t['text'])]
        if found:
            least = 0.7 * min((t['size'] for t in storeys if plain(t['text']) in found), default=0)  # the sheet's own name in the title block may say something else
            kinds[n] = 'floor plans' if {plain(t['text']) for t in storeys if t['size'] > least} <= found else None
        else:
            kinds[n] = kind_of(titles)
            page = pdf.pages[n - 1]
            if kinds[n] in ('elevations', 'sections', 'details', 'schedule', 'legend') and plans_on(page, titles, [{'x0': 0, 'x1': page.width, 'top': 0, 'bottom': page.height, 'size': 0, 'text': ''}]):
                kinds[n] = None  # bubbles along two sides, so it holds a plan of some kind, whatever its largest words are
        if not kinds[n]:
            open_.append(n)
    return [p for p in plans if all_ or p['page'] not in open_], {n: k for n, k in kinds.items() if k}, open_


def plain(name):
    """A title without its spaces, its scale and the page put behind it, since one title is often written in two ways."""
    return re.sub(r'\W+|_', '', re.sub(r'\(page \d+\)$|\b(scale)?\W*1 ?: ?\d+.*', '', name, flags=re.I)).lower()


def find_plans(pdf, path):
    """The floor plans of a set with no model: a plan has grid bubbles of one size along two sides, letters one way and numbers
    the other; a section or an elevation has them along one. Its name is the nearest title, which has to name a storey.
    A page where none stands straight is tried at the angle its grid has; a set with no grid at all is searched for walls."""
    import pypdfium2 as pdfium
    with PDFIUM:  # the quick text reader first: most pages of a set say nothing of a plan
        doc = pdfium.PdfDocument(path)
        say = [i for i in range(len(doc)) if re.search('plan', re.sub(r'\s', '', doc[i].get_textpage().get_text_range()), re.I)]
        doc.close()
    plans, titled = [], []

    def add(n, found, **how):
        lines = lines_of(pdf.pages[n - 1]) if found and not how.get('turn') else []
        for t, box in found:
            says = scale.written(pdf.pages[n - 1], lines, t)
            plans.append({'page': n, 'name': re.sub(r'\b[DR](?=LANS?\b)', 'P', re.sub(r'\s+', ' ', t['text']).strip()[:80]), 'level': None, 'box': box, 'title': t['size'], **({'says': says} if says else {}), **how})

    for i in say:
        page = pdf.pages[i]
        titles = storeys_on(page)
        if not titles:
            continue
        titled.append((page, titles))
        words = page.extract_words(extra_attrs=['size', 'upright'])
        found = plans_on(page, words, titles)
        add(page.page_number, found)
        if found:
            titled.pop()
        for turn in [] if found else angles(page, words):
            there = turned(pdf, page.page_number, turn)
            found = plans_on(there, turned_words(page, there, turn), [moved([w], page, there, turn)[0] for w in titles])
            add(page.page_number, found, turn=turn)
            if found:
                titled.pop()
                break
    names = [p['name'] for p in plans]
    for page, titles in titled:  # with a grid on other sheets, only for a storey that none of them shows
        if titles := [t for t in titles if not any(same_storey(t['text'], n, [t['text'], *names]) for n in names)]:
            add(page.page_number, bare_plans_on(page, page.extract_words(extra_attrs=['size', 'upright']), titles), bare=True)
    for i, p in enumerate(plans):  # two plans with one name would be read, listed and picked as one
        if p['name'] in [q['name'] for q in plans[:i]]:
            p['name'] += f" (page {p['page']})"
    return plans


def plans_by_unit(page, k):
    """The plans of a drawing that names none, when its file says how large it is (k points to the metre): each large group of walls is one."""
    import read_lines
    here = [[x0 * k, -y1 * k, x1 * k, -y0 * k] for x0, y0, x1, y1 in read_lines.clusters(page, paper(page), k)]
    large = lambda h: (h[2] - h[0]) * (h[3] - h[1])
    big = sorted((h for h in here if large(h) > 0.05 * max(map(large, here))), key=lambda h: (h[0], h[1]))
    return [{'page': page.page_number, 'name': f'Plan {i}' if len(big) > 1 else 'Floor plan', 'level': None, 'box': b, 'title': 0, 'bare': True} for i, b in enumerate(beside(big, page), 1)]


def named_by_hand(pdf, n):
    """The plan on a page that a person says holds one, whatever its titles say: by its grid, by its walls, or else the whole page."""
    page = pdf.pages[n - 1]
    words, titles = page.extract_words(extra_attrs=['size', 'upright']), [t for t in lines_of(page) if 3 <= len(t['text'].strip()) <= 60 and re.search(r'[^\W\d]{3}', t['text'])]
    grid = plans_on(page, words, titles)
    found = grid or bare_plans_on(page, words, sorted(titles, key=lambda t: (not re.search('plan', t['text'], re.I), -t['size']))[:1])[:1]
    return [{'page': n, 'name': f"{re.sub(r'[ ]+', ' ', t['text']).strip()[:60]} (page {n})", 'level': None, 'box': box, 'title': t['size'], **({} if grid else {'bare': True})} for t, box in found] \
        or [{'page': n, 'name': f'Page {n}', 'level': None, 'box': [0, 0, page.width, page.height], 'title': 0}]


# ---------- a plan drawn at an angle: its page is turned until the grid is straight ----------

def straight(c):
    """Whether a letter is written level, within a degree."""
    return abs(math.atan2(c['matrix'][1], c['matrix'][0])) < math.radians(1)


def level_words(page):
    from pdfplumber.utils import extract_words
    # turning leaves sizes and places a hair apart, where a word is letters of one size on one line
    words = extract_words([{**c, 'size': round(c['size'], 1)} for c in page.chars if straight(c)], extra_attrs=['size', 'upright'])
    return [{**w, **{k: round(w[k], 2) for k in ('x0', 'x1', 'top', 'bottom')}} for w in words]


def angles(page, words, box=None):
    """At which angles a page's grid may stand, counter-clockwise in degrees, the likeliest first: that of a row of bubbles and the
    column square to it, and that of the words written aslant."""
    inside = lambda o: not box or box[0] <= (o['x0'] + o['x1']) / 2 <= box[2] and box[1] <= (o['top'] + o['bottom']) / 2 <= box[3]
    quarter = lambda deg: (deg + 45) % 90 - 45
    bubbles, best = [w for w in words if inside(w) and w['upright'] and LABEL.fullmatch(w['text'])], []
    for size in {round(w['size']) for w in bubbles}:
        same = [w for w in bubbles if abs(w['size'] - size) <= 0.5]
        rows = {True: [], False: []}
        for number in rows:
            row = sorted((w for w in same if in_order(w['text'])[0] == number), key=lambda w: in_order(w['text']))
            for a in row[:60]:
                for b in row[:60]:
                    (ax, ay), (bx, by) = centre(a), centre(b)
                    far = math.hypot(bx - ax, by - ay)
                    if in_order(a['text']) >= in_order(b['text']) or far < 0.08 * page.width:
                        continue
                    ux, uy = (bx - ax) / far, (by - ay) / far
                    on = [((centre(w)[0] - ax) * ux + (centre(w)[1] - ay) * uy, in_order(w['text'])) for w in row if abs((centre(w)[0] - ax) * uy - (centre(w)[1] - ay) * ux) < 0.25 * size]
                    on = [q for q in on if -1 < q[0] < far + 1]
                    if [k for _, k in sorted(on)] == sorted({k for _, k in on}):  # each name once, in order, from the first to the last
                        rows[number].append((len(on), math.degrees(math.atan2(-uy, ux)), far))
            rows[number] = sorted(rows[number], reverse=True)[:40]
        for n, one, l in rows[True]:
            for m, other, k in rows[False]:
                if n + m >= 5 and abs(quarter(one - other)) < 0.6:
                    best.append((n + m, l + k, quarter(one if l > k else other)))
    found = [max(best)[2]] if best else []
    slant = {}
    for c in page.chars:
        if inside(c) and not straight(c):
            deg = round(quarter(math.degrees(math.atan2(c['matrix'][1], c['matrix'][0]))), 1)
            slant[deg] = slant.get(deg, 0) + 1
    found += [d for d, n in sorted(slant.items(), key=lambda i: -i[1])[:2] if n >= 10]
    return [round(d, 2) for i, d in enumerate(found) if abs(d) >= 0.5 and not any(abs(d - e) < 0.3 for e in found[:i])]


def to_turned(x, y, page, there, turn):
    """A point of the page, from its top left corner, on the turned one: both turn about their middles."""
    a = math.radians(turn)
    dx, dy = x - page.width / 2, y - page.height / 2
    return there.width / 2 + dx * math.cos(a) - dy * math.sin(a), there.height / 2 + dx * math.sin(a) + dy * math.cos(a)


def moved(group, page, there, turn):
    """Level words that belong together where the turned page has them, still level: their middle moves, and they keep their places round it."""
    x, y = (min(w['x0'] for w in group) + max(w['x1'] for w in group)) / 2, (min(w['top'] for w in group) + max(w['bottom'] for w in group)) / 2
    cx, cy = to_turned(x, y, page, there, turn)
    return [{**w, 'x0': w['x0'] + cx - x, 'x1': w['x1'] + cx - x, 'top': w['top'] + cy - y, 'bottom': w['bottom'] + cy - y} for w in group]


def together(words):
    """Words in groups: those a space apart on a line, and the lines close under each other, such as a room's name over its number."""
    groups = []
    for w in sorted(words, key=lambda w: (w['top'], w['x0'])):
        def joins(v):
            s = max(v['size'], w['size'])
            apart, under = max(v['x0'], w['x0']) - min(v['x1'], w['x1']), max(v['top'], w['top']) - min(v['bottom'], w['bottom'])
            return abs(v['size'] - w['size']) < 1.5 and (abs(v['bottom'] - w['bottom']) < 0.3 * s and apart < 0.8 * s or apart < 0 and under < 0.9 * s)
        met = [g for g in groups if any(joins(v) for v in g)]
        groups = [g for g in groups if not any(g is m for m in met)] + [[*(v for g in met for v in g), w]]
    return groups


def turned_words(page, there, turn):
    """The words of a turned page: those written along the plan, which are level there, and those that were level on the sheet."""
    return level_words(there) + [w for w in pdf_walls.words_on(there) if not w['upright']] + [w for g in together(level_words(page)) for w in moved(g, page, there, turn)]


TURNED, TURNING = {}, threading.Lock()


def turned(pdf, n, turn):
    """Page n of the set turned clockwise by `turn` degrees, so that a plan standing at that angle is straight. Kept beside the drawing."""
    import ctypes, pdfplumber, pypdfium2 as pdfium
    import pypdfium2.raw as raw
    source = Path(pdf.path)
    out = source.parent / f'turned-{n}-{turn:g}.pdf'
    with TURNING:
        if out not in TURNED:
            with PDFIUM:
                doc, new = pdfium.PdfDocument(source), pdfium.PdfDocument.new()
                new.import_pages(doc, [n - 1])
                page, a = new[0], math.radians(-turn)
                l, b, r, t = page.get_cropbox()
                c, s, w, h = math.cos(a), math.sin(a), r - l, t - b
                W, H = abs(w * c) + abs(h * s), abs(w * s) + abs(h * c)
                x, y = (l + r) / 2, (b + t) / 2
                m = raw.FS_MATRIX(c, s, -s, c, W / 2 - x * c + y * s, H / 2 - x * s - y * c)
                raw.FPDFPage_TransFormWithClip(page, ctypes.byref(m), ctypes.byref(raw.FS_RECTF(0, H, W, 0)))
                page.set_mediabox(0, 0, W, H); page.set_cropbox(0, 0, W, H)
                new.save(out)
                new.close(); doc.close()
            TURNED[out] = pdfplumber.open(out)
        return TURNED[out].pages[0]


def page_of(pdf, f):
    """The page a plan is measured on: its own, or that one turned."""
    return turned(pdf, f['page'], f['turn']) if f.get('turn') else pdf.pages[f['page'] - 1]


# ---------- step 2: find each floor ----------

def centre(w):
    return (w['x0'] + w['x1']) / 2, (w['top'] + w['bottom']) / 2


def label_lines(words, box):
    """Grid lines from the bubble text: labels of one size in a row are vertical lines, in a column horizontal ones.
    When a neighbouring plan's bubbles fall inside the box, the set nearest this plan's other grid lines wins."""
    c = [w for w in words if LABEL.fullmatch(w['text']) and w['upright']]
    found = {}
    for axis, along, across, span in (('x', 0, 1, box[2] - box[0]), ('y', 1, 0, box[3] - box[1])):
        groups = []
        for w in sorted(c, key=lambda w: (-w['size'], centre(w)[across])):
            for g in groups:
                if abs(g[0]['size'] - w['size']) < 0.5 and abs(centre(g[0])[across] - centre(w)[across]) < 0.25 * w['size']:  # hand-placed bubbles wander a little
                    g.append(w); break
            else:
                groups.append([w])
        found[axis] = []
        for g in groups:
            lines = {}
            for w in g:
                lines.setdefault(w['text'], centre(w)[along])
            pos, main = sorted(lines.values()), sorted(v for t, v in lines.items() if not in_order(t)[2])  # B.1 may stand close to B, as far as their bubbles allow
            near = lambda at: min((b - a for a, b in zip(at, at[1:])), default=0)
            if len(pos) < 2 or near(pos) < 1.2 * g[0]['size'] or len(main) != 1 and near(main) < 0.03 * span:
                continue  # one bubble, or a little table of letters
            found[axis].append(((round(g[0]['size']), len(lines)), centre(g[0])[across], lines))  # bubble text is the largest on a plan

    def pick(axis, other):  # biggest text, most lines, then nearest the span of the other axis's lines
        if not found[axis]:
            return {}
        lo, hi = (min(other.values()), max(other.values())) if other else (0, 0)
        gap = lambda at: max(lo - at, at - hi, 0) if other else 0
        return max(found[axis], key=lambda g: (g[0], -gap(g[1])))[2]
    gx = pick('x', {})
    gy = pick('y', gx)
    return pick('x', gy), gy


def on_strokes(page, words, at, k):
    """Grid lines where they are drawn and not where their letters stand: a letter's middle is a point or so off its line, 2 cm on the building.
    The line looked for begins at the letter's bubble. When one has none, all stay as they were, so that the bays keep their widths."""
    along, aside = (('x0', 'x1'), ('top', 'bottom')) if k == 0 else (('top', 'bottom'), ('x0', 'x1'))
    thin = [((s[along[0]] + s[along[1]]) / 2, s[aside[0]], s[aside[1]]) for s in [*page.lines, *page.rects] if abs(s[along[1]] - s[along[0]]) < 0.8 and s[aside[1]] - s[aside[0]] > 2]
    out = {}
    for text, v in at.items():
        w = next(w for w in words if w['text'] == text and abs(centre(w)[k] - v) < 0.01)
        mid, size = centre(w)[1 - k], w['size']
        by = [(abs(x - v), x) for x, a, z in thin if abs(x - v) < 0.3 * size and min(abs(a - mid), abs(z - mid)) < 2.5 * size]
        if not by:
            return at
        out[text] = min(by)[1]
    return out


LEVEL = re.compile(r'[+\-±]\d{1,3}\.\d{2,3}')  # a level mark: +2.80, -5.60, ±0.00


def level_mark(words):
    """The storey's level in metres: +2.80, or +9'-2" where the drawing is in feet."""
    marks = [w['text'] for w in words if LEVEL.fullmatch(w['text'])]
    if not marks:
        lines = sorted((w for w in words if w['upright']), key=lambda w: (round(w['top']), w['x0']))
        for i, w in enumerate(lines):  # its sign, feet and inches may be three words
            if w['text'][0] in '+\u00b1' or re.match(r'-\d', w['text']):
                said = [(k, scale.feet(' '.join(v['text'] for v in lines[i:i + k])[1:])) for k in (4, 3, 2, 1)]
                m = next((m for _, m in said if m is not None), None)
                if m is not None:
                    marks.append(f"{w['text'][0]}{m:.3f}")
    if any(m.startswith('±') for m in marks):
        return 0.0
    return float(statistics.mode(marks)) if marks else None


MAX_PAGES = 600


def open_pdf(path):
    """The drawing set, or a plain reason why it cannot be opened."""
    import pdfplumber, pypdfium2 as pdfium
    try:
        doc = pdfium.PdfDocument(path)
        n = len(doc)
        doc.close()
        if n > MAX_PAGES:
            raise Stop(f'this PDF has {n} pages, and at most {MAX_PAGES} are read. Send the floor plans alone')
        pdf = pdfplumber.open(path)
        if not n or not pdf.pages:
            raise Stop('this PDF has no pages')
        return pdf
    except (Stop, MemoryError):
        raise
    except Exception as e:  # whatever two PDF readers can say about a bad file
        if 'password' in f'{type(e).__name__} {e}'.lower():
            raise Stop('this PDF is locked with a password. Save a copy without one and send that')
        raise Stop('this file is damaged, or is not really a PDF, so it cannot be opened. Export it from the CAD program again')


def straighten(job, pdf):
    """The set as the rest reads it, and opened. Revit's PDF export puts the middle of the sheet at zero, and everything here counts from a corner;
    in some files one PDF reader finds fewer pages than the other. Then a copy is written with every sheet's corner at zero and its pages listed plainly."""
    import ctypes, pypdfium2 as pdfium
    import pypdfium2.raw as raw
    with PDFIUM:
        doc = pdfium.PdfDocument(job.dir / 'input.pdf')
        if len(doc) == len(pdf.pages) and all(abs(v) < 0.01 for p in pdf.pages for v in p.mediabox[:2]):
            doc.close()
            return pdf
        new = pdfium.PdfDocument.new()
        new.import_pages(doc)
        for page in new:
            l, b, r, t = page.get_mediabox()
            crop = page.get_cropbox()
            raw.FPDFPage_TransFormWithClip(page, ctypes.byref(raw.FS_MATRIX(1, 0, 0, 1, -l, -b)), None)
            raw.FPDFPage_TransformAnnots(page, 1, 0, 0, 1, -l, -b)
            page.set_mediabox(0, 0, r - l, t - b); page.set_cropbox(crop[0] - l, crop[1] - b, crop[2] - l, crop[3] - b)
        new.save(job.dir / 'straight.pdf')
        new.close(); doc.close()
    return open_pdf(job.dir / 'straight.pdf')


MAX_SEEN = 40  # pages whose words are read from their shapes, at some 5 to 15 seconds a page


def text_check(path):
    """How many dimension numbers the best page has as text. Step 2 measures every floor from them, so a set with none
    (a scan, or numbers drawn as lines) has them read from their shapes first."""
    import pypdfium2 as pdfium  # comes with pdfplumber; under a second for 107 pages
    with PDFIUM:
        doc = pdfium.PdfDocument(path)
        best = max((sum(1 for w in doc[i].get_textpage().get_text_range().split() if scale.NUMBER.fullmatch(w) or scale.feet(w))
                    for i in range(len(doc))), default=0)
        doc.close()
    # ponytail: counts number-like words on the best page, not on the plans; a set that passes can still stop at step 2
    # (after sorting) as before. Best page on 1 Dec: the two sets step 2 reads, 72 and 63; a set with its numbers drawn as lines, 1.
    return best


def barred(path):
    """Whether a page of a set with next to no dimensions has a scale bar, which gives the size as well."""
    import pdfplumber
    with pdfplumber.open(path) as pdf:
        return any(scale.bars(page, page.extract_words(extra_attrs=['size', 'upright'])) for page in pdf.pages)


def the_pdf(job):
    """The drawing to read: the one sent in, the copy of it with its sheets straight (straighten), or the one whose words were read from their shapes."""
    return next((f for f in (job.dir / 'seen.pdf', job.dir / 'straight.pdf') if f.exists()), job.dir / 'input.pdf')


def see(job, pages, scan):
    """Read the words of a set that has none as text, on this computer, into a copy of it; of a scan the lines too."""
    import see_text  # tools/see_text.py
    if pages > MAX_SEEN:
        raise Stop(f'no page of this PDF has its dimension numbers stored as text, and with {pages} pages it is too long to read them from their shapes '
                   f'(at most {MAX_SEEN}). Nothing was charged. Send the floor plans alone, or export the set again with its text as text')
    job.log(f'No page has its numbers as text, so the words of its {pages} page(s) are read from their shapes, on this computer: 10 seconds a page, or up to two minutes for a big sheet that is a picture')
    tmp = job.dir / 'seen.tmp'
    import resource
    most, used, began = resource.getrlimit(resource.RLIMIT_CPU)[0], time.process_time(), time.monotonic()

    def in_time(i):
        """Says so early when the work of the pages so far, for all of them, comes to more than one file is given (tools/shut_in.py)."""
        spent = time.process_time()
        if most != resource.RLIM_INFINITY and spent + (spent - used) / (i + 1) * (pages - i - 1) > most * (1.5 if i < 3 else 1):  # the first few may be the heavy ones
            each = (time.monotonic() - began) / (i + 1)
            raise Stop(f'its words have to be read from their shapes, and at some {each:.0f} seconds a page all {pages} pages would take about {max(1, round(each * pages / 60))} minutes, '
                       'more than one file is given. Nothing was charged. Send the floor plans alone')

    def scanned(i, n, k, turned):
        job.log(f'Page {i + 1} of {pages}: turned by {turned:.1f} degrees, {n} words, {k} lines')
        in_time(i)

    def seen(i, n):
        job.log(f'Page {i + 1} of {pages}: {n} words')
        if not scan:  # a scan's pages are done by now, and their words only written in
            in_time(i)
    with PDFIUM:
        if scan:
            import scans  # tools/scans.py
            scans.redraw(the_pdf(job), tmp, note=scanned)
        else:
            see_text.add_text(the_pdf(job), tmp, note=seen)
    if text_check(tmp) < 3 and not barred(tmp):
        tmp.unlink()
        raise Stop('no page of this PDF has its dimension numbers stored as text, and none could be read from its shapes either, so no floor can be measured. '
                   'Nothing was charged. A PDF exported so that its numbers can be selected with the cursor would work')
    os.replace(tmp, job.dir / 'seen.pdf')


ROOM_NO = re.compile(r'([A-Z]{1,2}[-.]?|\d{1,2}[-.])?\d{1,4}[A-Z]?|[A-Z0-9]{1,4}(-[A-Z0-9]{1,4}){0,2}-[A-Z]{0,4}\d{1,4}')  # G01, 201, 2.14, B-03, L2-GF-COM02
CODE = re.compile(r'[B-DF-HJ-NP-TV-XZ ]+')  # capitals without a vowel are a door's or a cupboard's tag, not a name
NOT_ROOMS = {'UP', 'DN', 'DOWN', 'VOID', 'PLAN', 'SCALE', 'NOTE', 'NOTES', 'NORTH', 'SECTION', 'ELEVATION', 'DETAIL', 'TYP', 'TYPICAL'}


def room_labels(words):
    """Room names from the text itself (no AI): lines of words stacked close together, holding a name and maybe a number on
    a line of its own. Gives (name, number or None, centre in points, the number's word).
    ponytail: a short note inside a room reads as its name too, and turned text is skipped; a list of a set's own room names would settle it."""
    lines = []
    for w in sorted((w for w in words if w['upright']), key=lambda w: (w['bottom'], w['x0'])):
        for ln in lines:  # the same line: the same size and foot, a space apart
            if abs(ln[-1]['bottom'] - w['bottom']) < 0.3 * w['size'] and abs(ln[-1]['size'] - w['size']) < 0.5 and -1 < w['x0'] - ln[-1]['x1'] < 0.8 * w['size']:
                ln.append(w); break
        else:
            lines.append([w])
    span = lambda ln: (ln[0]['x0'], ln[-1]['x1'])
    blocks = []
    for ln in sorted(lines, key=lambda ln: ln[0]['top']):
        (a, z), size = span(ln), ln[0]['size']
        for bl in blocks:  # the next line down: close under, and centred or lined up on the left
            (p, q), low = span(bl[-1]), max(w['bottom'] for w in bl[-1])
            if -0.3 * size < ln[0]['top'] - low < 0.9 * size and (abs((a + z) - (p + q)) < size or abs(a - p) < 0.3 * size):
                bl.append(ln); break
        else:
            blocks.append([ln])
    out = []
    for bl in blocks:
        name, number, used = [], None, []
        for ln in bl:
            t = ' '.join(w['text'] for w in ln)
            if len(ln) == 1 and ROOM_NO.fullmatch(t):
                number = number or ln[0]
            elif re.fullmatch(r"[^\W\d_][\w .,&/'()-]*", t) and (re.search(r'[^\W\d_]{3}', t) and not CODE.fullmatch(t) or t.upper().replace('.', '') in ('WC', 'W/C')):
                name.append(t); used += ln
        text = ' '.join(name)
        if name and len(text) <= 40 and not NOT_ROOMS & set(re.findall(r'\w+', text.upper())):
            used += [number] if number else []
            at = (min(w['x0'] for w in used) + max(w['x1'] for w in used)) / 2, (min(w['top'] for w in used) + max(w['bottom'] for w in used)) / 2
            out.append((text, number and number['text'], at, number))
    return out


def rooms_in(f, outline):
    """The floor's room labels in metres, those inside its outline: titles and notes round the plan are not rooms."""
    def inside(x, y):
        return sum((y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0) for (x0, y0), (x1, y1) in zip(outline, outline[1:] + outline[:1])) % 2 == 1
    out = []
    for name, number, (px, py), _ in room_labels(f['words']):
        x, y = (px - f['X0']) / f['ppm'], (f['Y0'] - py) / f['ppm']
        if inside(x, y):
            out.append({'name': name, **({'number': number} if number else {}), 'at': [round(x, 2), round(y, 2)]})
    return out


def within(words, box):
    return [w for w in words if w['x0'] >= box[0] and w['x1'] <= box[2] and w['top'] >= box[1] and w['bottom'] <= box[3]]


def words_in(pdf, page, plan, box):
    return within(turned_words(pdf.pages[plan['page'] - 1], page, plan['turn']) if plan.get('turn') else pdf_walls.words_on(page), box)


def find_floor(pdf, plan, own=None):
    """own: points per metre as the file itself says (a DXF knows its unit), a third way beside the two that read the numbers.
    A plan marked bare has no grid: its scale comes from its dimension lines and its place from its outside walls."""
    page = page_of(pdf, plan)
    box = plan['box']
    words = words_in(pdf, page, plan, box)
    if not words:
        raise Stop('this plan has no words that can be read, so it cannot be measured')
    gx, gy = ({}, {}) if plan.get('bare') else (on_strokes(page, words, at, k) for k, at in enumerate(label_lines(words, box)))
    if not plan.get('bare') and (len(gx) < 2 or len(gy) < 2):
        for turn in [] if plan.get('turn') else angles(page, words, box):
            there = turned(pdf, plan['page'], turn)
            at = [to_turned(x, y, page, there, turn) for x in (box[0], box[2]) for y in (box[1], box[3])]
            try:
                return find_floor(pdf, {**plan, 'turn': turn, 'box': [max(0, min(p[0] for p in at)), max(0, min(p[1] for p in at)), min(there.width, max(p[0] for p in at)), min(there.height, max(p[1] for p in at))]}, own)
            except Stop:
                pass
        raise NoGrid(f'grid bubbles not found in the text ({len(gx)} across, {len(gy)} down)')
    taken = [number for *_, number in room_labels(words) if number]  # rooms 201, 202, 203 in the middle of three bays would pass for 2 m dimensions
    said = [w for w in words if not any(w is n for n in taken) and not ('.' in w['text'] and (w['text'] in gx or w['text'] in gy))]  # nor is grid line 5.1 one
    grid, why = scale.by_grid(said, gx) if gx else (None, 'no grid, and no dimension lines whose numbers could be read, so the scale cannot be measured')
    lines = scale.by_lines(page, box, said)  # a second way, from the dimension lines themselves
    if grid and lines and abs(grid[0] / lines[0] - 1) > 0.01 and lines[1] >= 3 * grid[1]:
        grid = None  # one number that happens to stand midway between two grid lines, against a whole row that agrees
    sums, bar, seen = None, None, Path(pdf.path).name == 'seen.pdf'
    if not grid and not lines or seen:
        bar = scale.by_bar(page, box, said, page.extract_words(extra_attrs=['size', 'upright']), dict(zip(('x0', 'top', 'x1', 'bottom'), box)))
    if bar and not (grid or lines and abs(lines[0] / bar[0][0] - 1) < 0.01):  # its numbers fall into place by themselves, where three misread ones may agree by chance
        lines, way = bar[0], 'the scale bar'
    else:
        way = None
    if not grid and not lines:
        lines, sums = scale.by_sums(page, box, said) or (None, None)
    # none of these: the scale may still come from the other floors of the set, and before that is known, from the words under the plan
    ppm, votes, unit = grid or lines or ((own, 1, "the file's own unit") if own else (None, 0, why))
    told = plan.get('says') if not ppm else None
    if told:
        ppm, votes, unit = told[0], 1, 'metres'
    ways = [w for w in (('the numbers between the grid lines', grid and grid[0]), ('the numbers on the dimension lines', lines and lines[0]), ("the file's own unit", own)) if w[1]]
    first, other = ways[0] if ways else None, next((w for w in ways[1:] if abs(ways[0][1] / w[1] - 1) > 0.01), None)
    outside = None
    if plan.get('bare'):
        import read_lines
        if not ppm:
            raise Stop(why)
        face = read_lines.outside(page, box, 0, 0, ppm)[-1]
        if face is None:
            raise Stop('no grid, and no outside walls found to place it by')
        outside = face.bounds[0] * ppm, -face.bounds[1] * ppm  # the outer faces of its left and its bottom wall
    if seen and ppm and bar and abs(ppm / bar[0][0] - 1) < 0.02:
        sums = f'as {bar[1]}'
    if seen and ppm and not sums and not told:  # numbers recognised from their shapes: believed only when a row of them adds up, or they give the scale that is written
        by_words, measured_ = plan.get('says'), ppm
        sums, ppm = scale.adds_up(page, box, said, gx, ppm)
        if not sums and by_words and abs(measured_ / by_words[0] - 1) < 0.01:
            sums, ppm = f'they give the scale that is written on the sheet, {by_words[1]}', measured_
        if not sums:
            raise Stop(f'its numbers are not text and were read from their shapes, and {ppm}')
    mark = level_mark(words)
    level = mark if mark is not None else plan['level']
    return {**plan, 'level': level, 'level_from': 'mark' if mark is not None else ('Claude' if level is not None else None),
            'gx': gx, 'gy': gy, 'ppm': ppm, 'votes': votes, 'unit': unit, 'words': words, 'way': 'the grid' if grid else way or 'the dimension lines' if lines else 'the file' if own else None, **({'told': told[1]} if told else {}),
            'ways': (first, other) if other else None, **({'corner': outside} if outside else {}), **({'sums': sums} if sums else {}), **({'seen': True} if seen else {})}


def common_origin(floors):
    """The grid lines every floor shares, leftmost and lowest, so the floors stack on the same spot."""
    def pick(key, lowest):
        shared = set.intersection(*(set(f[key]) for f in floors))
        if not shared:
            return None
        ref = floors[0][key]
        return (max if lowest else min)(shared, key=lambda k: ref[k])
    return pick('gx', False), pick('gy', True)


# ---------- steps 3 and 4: read each floor ----------

def render(pdf, f):
    page = page_of(pdf, f)
    x0, t0, x1, t1 = f['box']
    dpi = min(200, SIDE * 72 / max(x1 - x0, t1 - t0))
    with PDFIUM:
        im = page.crop(f['box']).to_image(resolution=dpi).original.convert('RGB')
    k = dpi / 72
    f['px'] = lambda xm, ym: ((f['X0'] + xm * f['ppm'] - x0) * k, (f['Y0'] - ym * f['ppm'] - t0) * k)
    f['k'] = k
    return im


def frame_text(f, im):
    k, ppx = f['k'], f['ppm'] * f['k']
    x0, t0 = f['box'][0], f['box'][1]
    vx = ', '.join(f"{l} at x {(x - x0) * k:.0f} px ({(x - f['X0']) / f['ppm']:.2f} m)" for l, x in sorted(f['gx'].items(), key=lambda i: i[1]))
    hy = ', '.join(f"{l} at y {(y - t0) * k:.0f} px ({(f['Y0'] - y) / f['ppm']:.2f} m)" for l, y in sorted(f['gy'].items(), key=lambda i: i[1]))
    if f['gx'] and f['LX']:
        grid = f'Structural grid lines (the dash-dot lines through the lettered and numbered bubbles). Vertical: {vx}. Horizontal: {hy}. Trust the drawn line if it differs by a few px.'
        zero = f"on grid line {f['LX']}", f"on grid line {f['LY']}"
    else:
        grid, zero = 'This plan has no structural grid.', ('at the outer face of the leftmost outside wall', 'at the outer face of the lowest outside wall on the picture')
    return f"""The picture: {f['name']} (floor level {f['level']:+.2f} m), {im.width} by {im.height} px, rendered from the CAD drawing.

Known facts (measured from the drawing's own text; use them):
- Scale in this picture: {ppx:.2f} px per metre. Dimensions on the drawing are in {f['unit']}.
- {grid}
- Coordinate frame (metres): x = 0 {zero[0]}, increasing to the right; y = 0 {zero[1]}, increasing UP the picture. So x = (px - {(f['X0'] - x0) * k:.0f}) / {ppx:.2f} and y = ({(f['Y0'] - t0) * k:.0f} - py) / {ppx:.2f}."""


WALLS = """
What to produce (JSON, metres):
- wallThickness: the usual outside wall thickness, read from the drawing.
- outline: the exterior wall CENTRELINES of the main enclosed block, placed so the OUTER face is where the drawing has it (centreline = outer face moved inward by half the wall thickness). The outer face of a window wall is the outer edge of the columns, not the window line. A closed loop is implied.
- walls: every interior wall and partition drawn as a wall, including stair and lift shaft walls and toilet and office partitions. Not furniture, desks, cubicle screens or cupboards. Each wall is [start, end, thickness]: start and end on its centreline, thickness in metres between its two drawn faces (use a written dimension where there is one).
- openings: every door (kind "door", height 2.1, no sill) and every window or glazed panel in the outside walls, on all sides (kind "window"; sill 0.9 and height 1.5 unless the drawing gives them). Use the written figures and the door and window tags for widths and positions where they exist; scale from the picture otherwise.
- Leave out the escape stair outside the building, balconies, ramps, canopies and anything else outside the main block.

Types:
type Point = [number, number];
type Opening = { wall: number; at: number; width: number; height: number; sill?: number; kind?: 'door' | 'window' };
// wall: index; outline edges first (edge i runs outline[i] -> outline[i+1]; the last edge closes back to outline[0]), then interior walls in listed order
// at: distance from that wall's START point to the near edge of the opening, along the centreline
Rules: every opening has at >= 0 and at + width <= its wall's centreline length; at least 3 outline corners. A guess presented as a reading is worse than a gap.

Reply with only the JSON in one ```json block: {"wallThickness": number, "outline": Point[], "walls": [Point, Point, number][], "openings": Opening[]}"""

FITTINGS = """
The furniture and fittings: every piece drawn on this plan, as a JSON array of items:
  { "kind": K, "at": [x, y], "size": [w, d], "rot": degrees, "tag": "the drawing's tag or null" }
- at: the item's centre in plan. size: w along the item's own width, d its own depth, in metres, measured from the drawn symbol. rot: counter-clockwise turn in plan, in degrees. At rot 0 the item's FRONT faces DOWN the picture (-y): the side a person sits or stands at. So a chair whose sitter looks up the picture has rot 180; a desk worked from its right-hand side (+x) has rot 90.
- kind is one of: desk, chair, cabinet, table, sofa, armchair, wc, basin, sink, counter, fridge, planter, stair, landing.
- An L-shaped desk is TWO desk items (its two arms), each with the same tag.
- Leave out small things on desks and walls (computers, phones, lamps, bins, copiers, grab bars, driers, dispensers, mirrors). Include kitchen counters, sinks, fridges, toilets and basins, and the main stair.
- The main stair: each flight as kind "stair", size [flight width, flight run length], rot so that going UP means moving in the item's own -y direction turned by rot (rot 0: you climb down the picture), plus "from": height of its bottom above this floor and "to": height of its top. Each landing as kind "landing" with "h": its height above this floor. Floor to floor here is FLOOR_TO_FLOOR m.
- Furniture drawn without a tag still counts if it is clearly drawn. If the plan shows no furniture at all, reply [].

Reply with only the JSON array in one ```json block."""


def tags(f):
    out = []
    for w in f['words']:
        t = w['text']
        if re.fullmatch(r'[A-Z]{1,5}', t) and t not in f['gx'] and t not in f['gy']:
            x, y = centre(w)
            out.append(f"- {t} at ({(x - f['X0']) / f['ppm']:.2f}, {(f['Y0'] - y) / f['ppm']:.2f})")
    return out[:400]


def curves_of(lv):
    """The walls of a floor that are arcs, by their number."""
    from curves import Curve  # tools/curves.py
    walls = walls_of(lv) if lv.get('curves') else []
    return {c['wall']: Curve(*walls[c['wall']], c['bow']) for c in lv.get('curves') or []}


def edge_of(lv):
    """A floor's outline with its curved sides in short straight pieces."""
    bent = curves_of(lv)
    return [p for i, q in enumerate(lv['outline']) for p in (bent[i].points(step=0.2)[:-1] if i in bent else [q])]


def walls_of(lv):
    o = lv['outline']
    return [(o[i], o[(i + 1) % len(o)]) for i in range(len(o))] + [tuple(w[:2]) for w in lv.get('walls') or []]  # a third number is the wall's thickness


def grid_lines(floors, shared):
    """The grid in the building's frame (metres; x = 0 on line LX, y = 0 on line LY), for Revit users who set out from it.
    Floors on one origin and one scale pool their lines, the median per name; otherwise the first floor's grid alone."""
    xs, ys = {}, {}
    for f in floors if shared else floors[:1]:
        for name, x in f['gx'].items():
            xs.setdefault(name, []).append((x - f['X0']) / f['ppm'])
        for name, y in f['gy'].items():
            ys.setdefault(name, []).append((f['Y0'] - y) / f['ppm'])
    line = lambda axis, d: [{'name': n, axis: round(v, 3)} for n, v in sorted(((n, statistics.median(v)) for n, v in d.items()), key=lambda i: i[1])]
    return line('x', xs) + line('y', ys)


def num(v):
    return isinstance(v, (int, float)) and math.isfinite(v)


HOW = {'door': ('single', 'double', 'sliding', 'folding'), 'hinge': ('start', 'end'), 'opens': ('left', 'right')}  # how a door opens, when it is known


def clean_walls(d, note):
    pt = lambda p: isinstance(p, list) and len(p) == 2 and all(num(v) for v in p)
    outline = [p for p in d['outline'] if pt(p)]
    if len(outline) < 3:
        raise ValueError('the outline needs at least 3 corners')
    # an inside wall's third number is its thickness; one outside 5 cm to 60 cm is dropped and the wall keeps the building's
    own = lambda w: [round(w[2], 3)] if len(w) == 3 and num(w[2]) and 0.05 <= w[2] <= 0.6 else []
    wall = lambda w: w[:2] + ((own(w[:3]) or [round(t, 3) if num(t) else 0.2]) + [w[3]] if len(w) == 4 else own(w))  # a fourth says where it comes from
    t = d.get('wallThickness')
    lv = {'outline': outline, 'walls': [wall(w) for w in d.get('walls') or [] if isinstance(w, list) and len(w) in (2, 3, 4) and pt(w[0]) and pt(w[1])], 'openings': []}
    if len(d.get('sides') or []) == len(outline):
        lv['sides'] = d['sides']
    if d.get('maybe'):
        lv['maybe'] = d['maybe']
    if d.get('curves'):  # only the lines give these, never the model
        lv['curves'] = d['curves']
    segs, bent = walls_of(lv), curves_of(lv)
    dropped = 0
    for op in d.get('openings') or []:
        try:
            (ax, ay), (bx, by) = segs[op['wall']]
            L = bent[op['wall']].length if op['wall'] in bent else math.hypot(bx - ax, by - ay)
            if op['at'] < -0.01 or op['at'] + op['width'] > L + 0.01 or op['width'] <= 0:
                raise ValueError
            o = {'wall': op['wall'], 'at': max(0, op['at']), 'width': min(op['width'], L - max(0, op['at'])), 'height': op.get('height', 2.1)}
            if op.get('kind') == 'window':
                o.update(kind='window', sill=op.get('sill', 0.9))
                o['height'] = min(o['height'], 2.6 - o['sill'])
            else:
                o['kind'] = 'door'
                o.update({k: op[k] for k, ok in HOW.items() if op.get(k) in ok})
            o.update({k: op[k] for k in ('from', 'sure', 'framed') if k in op})
            lv['openings'].append(o)
        except (ValueError, TypeError, IndexError, KeyError):
            dropped += 1
    if dropped:
        note(f'{dropped} opening(s) did not fit their wall and were left out')
    return lv, t if num(t) and 0.08 <= t <= 0.6 else None


def clean_fittings(items, note):
    out, dropped = [], 0
    for it in items if isinstance(items, list) else []:
        try:
            if it['kind'] not in KINDS or not (len(it['at']) == 2 and all(num(v) for v in it['at'])) or not all(num(v) and v > 0 for v in it['size']):
                raise ValueError
            f = {'kind': it['kind'], 'at': it['at'], 'size': it['size'][:2], 'rot': it.get('rot') if num(it.get('rot')) else 0}
            for k in ('from', 'to', 'h'):
                if num(it.get(k)):
                    f[k] = it[k]
            out.append(f)
        except (KeyError, TypeError, ValueError):
            dropped += 1
    if dropped:
        note(f'{dropped} item(s) of an unknown kind or shape were left out')
    return out


def from_text(f, lv, rows):
    """The tags beside the doors and windows and their sizes in the schedule, from the text alone (no AI). Returns what to check."""
    import schedules  # tools/schedules.py
    words = [(w['text'].upper(), (x - f['X0']) / f['ppm'], (f['Y0'] - y) / f['ppm']) for w in f['words'] for x, y in [centre(w)]]
    bent, lines = curves_of(lv), walls_of(lv)
    for o in lv['openings']:  # in a curved wall, a door or window is matched on a straight line of its own, 2 m longer at each end
        if o['wall'] in bent:
            w, s = bent[o['wall']], o['at']
            p, q = w.at(s), w.at(s + o['width'])
            u = (q[0] - p[0]) / math.dist(p, q), (q[1] - p[1]) / math.dist(p, q)
            lines.append(((p[0] - 2 * u[0], p[1] - 2 * u[1]), (q[0] + 2 * u[0], q[1] + 2 * u[1])))
            o.update(wall=len(lines) - 1, at=2, bent=(o['wall'], s))
    doubts = schedules.apply(lv, words, lines, rows)
    for o in lv['openings']:
        if 'bent' in o:
            wall, s = o.pop('bent')
            o.update(wall=wall, width=min(o['width'], bent[wall].length))
            o['at'] = round(min(max(0, s + o['at'] - 2), bent[wall].length - o['width']), 3)
    return doubts


def placed(f):
    """What else about a floor is not sure: words read from their shapes, and a place found without a grid."""
    return [d for d, so in (('its names and tags: they are not text in this file and were read from their shapes' + ('' if f.get('told') else '. The size comes from the scale bar on the sheet' if f.get('way') == 'the scale bar' else '. The dimensions read that way add up'), f.get('seen')),
                            (f"every size: no dimension on this plan could be used, so the scale written on the sheet was, {f.get('told')}. If the sheet was ever printed at another size, all of it is too big or too small. Check one length that you know", f.get('told')),
                            (f"its place over the other floors: {'another floor has' if f['gx'] else 'there is'} no grid, so their left and bottom walls were put in line", f.get('over'))) if so]


def wider(page, f, others, sides):
    """The plan's part of the sheet, half as far again on some sides, but not onto the paper of another plan."""
    l, t, r, b = f['box']
    w, h = (r - l) / 2, (b - t) / 2
    new = [max(0, l - w) if 'left' in sides else l, max(0, t - h) if 'top' in sides else t, min(page.width, r + w) if 'right' in sides else r, min(page.height, b + h) if 'bottom' in sides else b]
    for x0, y0, x1, y1 in others:
        if x0 < new[2] and x1 > new[0] and y0 < new[3] and y1 > new[1]:
            new = [max(new[0], x1) if x1 <= l else new[0], max(new[1], y1) if y1 <= t else new[1], min(new[2], x0) if x0 >= r else new[2], min(new[3], y0) if y0 >= b else new[3]]
    return new


def by_lines(job, pdf, f):
    """What a floor's lines alone say: (level, the outside wall's thickness, what to check). ValueError when they show no walls. The plan's part of the
    sheet is made wider when its edge cuts the building off, as it does with a round end past the last grid line."""
    import read_lines  # tools/read_lines.py
    X, Y = [(x - f['X0']) / f['ppm'] for x in f['gx'].values()], [(f['Y0'] - y) / f['ppm'] for y in f['gy'].values()]
    page = page_of(pdf, f)
    with PDFIUM:  # one floor at a time: pdfplumber reads the shared file too
        look = lambda box: read_lines.read(page, box, f['X0'], f['Y0'], f['ppm'], (min(X), min(Y), max(X), max(Y)) if X else None)
        got = look(f['box'])
        if short := next((d for d in got[2] if d.startswith(read_lines.SHORT)), None):
            others = [p['box'] for p in job.s.get('plans', []) if p['page'] == f['page'] and p['name'] != f['name']]
            box = f['box'] if f.get('turn') and others else wider(page, f, others, [side for side in read_lines.SIDES if side in short])
            try:
                again = look(box)
            except ValueError:
                again = None
            if again and not any(d.startswith(read_lines.SHORT) for d in again[2]):
                got, f['box'] = again, box
                f['words'] = words_in(pdf, page, f, box)
    return got


def lines_floor(job, pdf, i, f, rows):
    """A floor from the drawing's own lines alone; what it could not place is listed, never guessed."""
    job.floor(i, state='walls')
    lv, thick, doubts = by_lines(job, pdf, f)
    im = render(pdf, f)
    frame_text(f, im)
    lv = {**clean_walls({**lv, 'wallThickness': thick}, lambda m: job.log(f"{f['name']}: {m}"))[0], 'fixtures': []}
    lv['sheet'] = sheet(job, pdf, i, f, im, {'from': 'lines', 'sure': not any(d.startswith('the outline') for d in doubts)})
    doubts += ([] if lv['walls'] else ['the inside walls: none were found in the lines']) + from_text(f, lv, rows) + placed(f)
    if job.s.get('scan'):  # traced from a picture: a person looks at every part of it
        for m in [w[3] for w in lv['walls'] if len(w) > 3] + lv['openings'] + [lv['sheet']['outline']]:
            m['sure'] = False
        lv['sheet']['scan'] = True
        doubts.append('all of it: this is a scan, a picture of a drawing, whose lines had to be traced. Every wall, door and window is marked to be checked')
    check(f, im, lv, job.dir / f"check-{i}.jpg")
    for d in doubts:
        job.log(f"{f['name']}: doubtful, {d}")
    job.floor(i, state='done', doubts=doubts, note=f"{len(lv['walls'])} inside walls, {sum(o['kind'] == 'door' for o in lv['openings'])} doors, "
              f"{sum(o['kind'] == 'window' for o in lv['openings'])} windows, {len(doubts)} doubtful")
    return lv, thick


def read_floor(job, pdf, i, f, legend, rows):
    note = lambda m: job.log(f"{f['name']}: {m}")
    try:  # before the picture is taken: this may find that it cuts the building off
        drawn = by_lines(job, pdf, f)[0]
    except Exception:  # lines that say nothing are no reason not to read the picture
        drawn = {}
    im = render(pdf, f)
    frame = frame_text(f, im)
    job.floor(i, state='walls')
    head = 'You are reading one floor plan of a building into an exact 3D building spec. Work from the picture.\n\n' + frame
    d = ask(job, 'walls', [picture(im), {'type': 'text', 'text': head + '\n' + WALLS}], lambda d: clean_walls(d, lambda m: None), 11000)
    lv, thick = clean_walls(d, note)
    job.floor(i, state='furniture')
    t = tags(f)
    brief = ('You are adding the furniture and fittings to one floor plan of a building, whose walls, doors and windows are already read. Work from the picture.\n\n' + frame
             + ('\n\nEvery short capital-letter tag in the drawing\'s text layer inside this plan, at its position in metres (the tag sits on or next to its symbol; '
                'some are room or door labels, not furniture):\n' + '\n'.join(t) if t else '')
             + (f'\n\nText of the drawing set\'s legend or schedule pages (tag meanings):\n{legend}' if legend else '')
             + '\n\nThe walls already read (do not change them; use them to place things):\n```json\n' + json.dumps(lv) + '\n```\n'
             + FITTINGS.replace('FLOOR_TO_FLOOR', f"{f.get('storey', 3.0):.2f}"))
    items = ask(job, 'furniture', [picture(im), {'type': 'text', 'text': brief}], lambda d: d if isinstance(d, list) else d['items'], 16000)
    lv['fixtures'] = clean_fittings(items if isinstance(items, list) else items['items'], note)
    doubts = []
    try:  # the drawing's own lines: measured wall positions and thickness, plus walls Claude missed (free)
        import read_lines  # tools/read_lines.py; here because only these two ways of reading need shapely
        there = page_of(pdf, f)
        with PDFIUM:  # one floor at a time: pdfplumber reads the shared file too
            page = there, f['box'], f['X0'], f['Y0'], f['ppm']
            sw = read_lines.swings(*page)
            segs = read_lines.no_leaves(pdf_walls.strokes(*page), sw)  # an open door's leaf is no wall face
        found, there_, rounds, out = read_lines.once(pdf_walls.pair_walls(segs)), lv, [], []
        if drawn.get('curves'):  # only the lines say how a wall that is an arc runs, and what stands in it
            there_, rounds, out = read_lines.curved_too(lv, drawn)
            deep = (drawn.get('sides') or [thick or 0.2] * len(drawn['outline'])) + [w[2] for w in drawn['walls']]
            found = [w for w in found if not read_lines.on_curve(w, [(c, deep[k]) for k, c in curves_of(drawn).items()])]
        merged, n = pdf_walls.merge_into(there_, found, segs, ring=edge_of(there_) if there_.get('curves') else None)
        marked = [[*w[:2], w[2] if len(w) > 2 else thick or 0.2, m] for w, m in zip(merged['walls'], merged['marks'])]
        for (a, z, t, bow, mark), its in rounds:  # after the straight ones, so that no wall's number changes
            k = len(merged['outline']) + len(marked)
            marked.append([a, z, t, mark])
            merged['curves'] = [*merged.get('curves', []), {'wall': k, 'bow': bow}]
            merged['openings'] += [{**o, 'wall': k} for o in its]
        lv = {**clean_walls({**merged, 'walls': marked, 'wallThickness': thick}, note)[0], 'fixtures': lv['fixtures']}
        note(f"{n['pdf_walls']} walls measured from the drawing's lines, {n['claude_walls_kept']} of Claude's kept as read" + (f"; {len(lv['curves'])} curved, from the lines" if lv.get('curves') else ''))
        doubts += out
        round_, lines = curves_of(lv), walls_of(lv)
        straight = [o for o in lv['openings'] if o['wall'] not in round_]
        read_lines.hang(straight, lines, read_lines.find_doors(sw, [(*w, thick or 0.2) for k, w in enumerate(lines) if k not in round_], segs)[0])
        for o in lv['openings']:  # a door is sure when its swing is drawn there too; from_text adds what has a tag
            if o['wall'] not in round_ or 'from' not in o:
                o.update({'from': 'ai', 'sure': 'door' in o})
    except Exception as e:  # never lose a paid reading to this step
        note(f"walls not measured from the drawing's lines ({type(e).__name__}: {e})")
    lv['sheet'] = sheet(job, pdf, i, f, im, {'from': 'ai', 'sure': True})  # within 1 cm on both hand-checked floors
    doubts += from_text(f, lv, rows) + placed(f)
    for d in doubts:
        job.log(f"{f['name']}: doubtful, {d}")
    check(f, im, lv, job.dir / f"check-{i}.jpg")
    job.floor(i, state='done', doubts=doubts, note=f"{len(lv['walls'])} inside walls, {sum(o['kind'] == 'door' for o in lv['openings'])} doors, "
                                    f"{sum(o['kind'] == 'window' for o in lv['openings'])} windows, {len(lv['fixtures'])} fittings")
    return lv, thick


# ---------- step 6: draw the reading over the plan ----------

SHEET_NO = re.compile(r'[A-Z]{1,3}[-.]?\d{1,4}(?:[-.]\d{1,3})?[A-Z]?')


def sheet_name(page):
    """The sheet's own number (A-101) from its title block: the biggest such word along the right or bottom edge. None if two are as big.
    Paper sizes and the tags of doors, windows and partitions look the same, and are not it."""
    words = [w for w in page.extract_words(extra_attrs=['size']) if SHEET_NO.fullmatch(w['text']) and not re.fullmatch(r'A[0-4]|(?:[EFI]?[DW]|DR|W[DN]|P)[-.]?\d{1,3}[A-Z]?', w['text']) and (w['x0'] > 0.8 * page.width or w['top'] > 0.85 * page.height)]
    big = max((w['size'] for w in words), default=0)
    names = {w['text'] for w in words if w['size'] > big - 0.1}
    return names.pop() if len(names) == 1 else None


def sheet(job, pdf, i, f, im, mark):
    """Keep the plan as a pale picture for the page to draw the reading on, and say where on it, and on the paper, a point in metres is."""
    from PIL import Image
    pale = Image.blend(im, Image.new('RGB', im.size, 'white'), 0.3)
    pale.thumbnail((2400, 2400))
    pale.save(job.dir / f'sheet-{i}.jpg', quality=80)
    s, X0, Y0 = pale.width / im.width, f['X0'], f['Y0']
    if f.get('turn'):  # where it is on the sheet as it was drawn
        X0, Y0 = to_turned(X0, Y0, page_of(pdf, f), pdf.pages[f['page'] - 1], -f['turn'])
    with PDFIUM:
        name = sheet_name(pdf.pages[f['page'] - 1])
    return {'picture': i, 'size': list(pale.size), 'at': [round(v * s, 2) for v in f['px'](0, 0)], 'scale': round(f['ppm'] * f['k'] * s, 4), 'page': f['page'], **({'name': name} if name else {}),
            'paper': {'at': [round(X0 * 25.4 / 72, 2), round(Y0 * 25.4 / 72, 2)], 'scale': round(f['ppm'] * 25.4 / 72, 4), **({'turn': f['turn']} if f.get('turn') else {})}, 'outline': mark}


def check(f, im, lv, path):
    from PIL import Image, ImageDraw
    im = Image.blend(im, Image.new('RGB', im.size, 'white'), 0.45)
    d = ImageDraw.Draw(im)
    P = f['px']
    bent = curves_of(lv)
    for i, (a, b) in enumerate(walls_of(lv)):
        d.line([P(*p) for p in (bent[i].points() if i in bent else (a, b))], fill=(40, 90, 220), width=5)
    for o in lv['openings']:
        if o['wall'] in bent:
            d.line([P(*p) for p in bent[o['wall']].points(o['at'], o['at'] + o['width'])], fill=(230, 120, 20) if o['kind'] == 'door' else (200, 30, 200), width=9)
            continue
        (ax, ay), (bx, by) = walls_of(lv)[o['wall']]
        L = math.hypot(bx - ax, by - ay) or 1
        s, e = o['at'] / L, (o['at'] + o['width']) / L
        d.line([P(ax + (bx - ax) * s, ay + (by - ay) * s), P(ax + (bx - ax) * e, ay + (by - ay) * e)],
               fill=(230, 120, 20) if o['kind'] == 'door' else (200, 30, 200), width=9)
    for it in lv.get('fixtures', []):
        (x, y), (w, dp), a = it['at'], it['size'], math.radians(it.get('rot', 0))
        R = lambda u, v: P(x + u * math.cos(a) - v * math.sin(a), y + u * math.sin(a) + v * math.cos(a))
        d.polygon([R(-w / 2, -dp / 2), R(w / 2, -dp / 2), R(w / 2, dp / 2), R(-w / 2, dp / 2)], outline=(220, 30, 30), width=3)
        d.line([R(0, -dp / 2), R(0, -dp / 2 - 0.15)], fill=(220, 30, 30), width=3)
    im.thumbnail((1600, 1600))
    im.save(path, quality=82)


# ---------- the whole run ----------

class Outside:
    """In the shut-in process: hands each question to the process outside, which holds the key, and waits for its answer."""
    def __init__(self, job, asks, answers):
        self.job, self.out, self.n, self.waiting, self.lock = job, os.fdopen(asks, 'w'), 0, {}, threading.Lock()
        threading.Thread(target=self.listen, args=(os.fdopen(answers),), daemon=True).start()

    def listen(self, answers):
        for line in answers:
            d = json.loads(line)
            box = self.waiting.pop(d['id'])
            box[1].update(d)
            box[0].set()

    def send(self, **q):
        come, d = threading.Event(), {}
        with self.lock:
            self.n += 1
            self.waiting[self.n] = come, d
            self.out.write(json.dumps({**q, 'id': self.n}) + '\n')
            self.out.flush()
        come.wait()
        with self.job.lock:  # what it cost and who got pictures, as counted outside
            self.job.s.update(cost=d['cost'], sent=d['sent'])
            self.job.save()
        if 'stop' in d:
            raise Stop(d['stop'])
        if 'bad' in d:
            raise ValueError(d['bad'])
        return d['ok']

    def ready(self, jobs):
        return self.send(do='ready', jobs=sorted(jobs))

    def __call__(self, what, content, tokens_in):
        return self.send(do='ask', what=what, content=content, tokens_in=tokens_in)


def answer(job, q):
    """Outside: one question from the shut-in process. It may have been taken over by the PDF, so nothing in it is taken on trust."""
    try:
        if q['do'] == 'ready':
            job.reply = set_up(job, set(q['jobs']) & {'sort', 'walls', 'furniture'})
            return {'ok': job.models}
        content, pictures, letters = [], 0, 0
        for c in q['content'][:100]:
            if c['type'] == 'text':
                content.append({'type': 'text', 'text': str(c['text'])}); letters += len(content[-1]['text'])
            else:
                data = base64.b64decode(c['source']['data'], validate=True)
                content.append({'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': base64.b64encode(data).decode()}}); pictures += 1
        if q['what'] not in ('sort', 'walls', 'furniture') or not job.reply:
            raise Stop('the reader asked for something it may not')
        return {'ok': job.reply(q['what'], content, max(int(q['tokens_in']), 1500 * pictures + letters // 4))}
    except Stop as e:
        return {'stop': str(e)}
    except Exception as e:
        return {'bad' if isinstance(e, (ValueError, KeyError, TypeError, IndexError)) else 'stop': f'{type(e).__name__}: {e}' if not isinstance(e, ValueError) else str(e)}


def outside(job, a):
    """Starts the process that opens the PDF, answers its questions, and has the last word in status.json."""
    job.save = lambda: None  # the one inside writes the progress
    (asks, asks_in), (answers_out, answers) = os.pipe(), os.pipe()
    # the plan boxes may lie outside the folder, so that one file is opened up too
    args = [Path(v).resolve() if v in (str(a.job), str(a.boxes)) else v for v in sys.argv[1:]]  # it starts in another folder
    job.carry_on()
    child = shut_in.start(Path(__file__).resolve(), args, job.dir, [a.boxes.resolve()] if a.boxes else [], (asks_in, answers_out), {'READER_PIPES': f'{asks_in},{answers_out}'})
    os.close(asks_in); os.close(answers_out)
    said, lock, cancelled = shut_in.watch(child), threading.Lock(), []

    def stop(*_):
        cancelled.append(1)
        child.terminate()
    signal.signal(signal.SIGTERM, stop)

    def one(line):
        q = json.loads(line)
        d = json.dumps({**answer(job, q), 'id': q['id'], 'cost': job.s['cost'], 'sent': job.s['sent']}).encode() + b'\n'
        with lock:
            try:
                while d:
                    d = d[os.write(answers, d):]
            except OSError:
                pass  # it is gone
    pool = ThreadPoolExecutor(4)

    def listen():
        with os.fdopen(asks) as f:
            for line in f:
                pool.submit(one, line)
    threading.Thread(target=listen, daemon=True).start()
    while child.poll() is None:
        try:
            child.wait(3 if cancelled else None)
        except subprocess.TimeoutExpired:
            child.kill()
    try:
        s = json.loads((job.dir / 'status.json').read_text())
        assert isinstance(s, dict)
    except (OSError, ValueError, AssertionError):
        s = dict(job.s)
    if cancelled:
        s.update(error='Cancelled.', done=True)
    elif not s.get('done') and (s.get('stage') != 'confirm' or child.returncode):  # one that asks which floors to read is not done, and well
        s.update(done=True, error='This file needs more memory than a drawing should, so reading it was stopped.' if said else
                 'This file takes far longer to read than a drawing should, so it was stopped.' if child.returncode in (-signal.SIGXCPU, -signal.SIGKILL) else
                 'This file made the reader stop, so nothing was read from it. It may be damaged: export it from the CAD program again.')
    s.update(cost=job.s['cost'], sent=job.s['sent'])  # as counted here, whatever the one inside wrote
    job.s = s
    Job.save(job)
    sys.stdout.flush()
    os._exit(1 if s.get('error') else 0)  # a model's answer that is still on its way is not waited for


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('job', type=Path)
    ap.add_argument('--boxes', type=Path, help='known plans: JSON list of {page, name, level, box: [x0, top, x1, bottom] in PDF points}')
    ap.add_argument('--only', help='comma-separated plan names to read')
    ap.add_argument('--stop-after', choices=['sort', 'find'])
    ap.add_argument('--yes', action='store_true', help='read every floor found without waiting for go.json')
    ap.add_argument('--cap', type=float, default=15.0)
    ap.add_argument('--lines', action='store_true', help="no AI and nothing sent anywhere: find the plans from their text and read them from the drawing's own lines")
    a = ap.parse_args()
    job = Job(a.job.resolve(), a.cap)
    pipes = os.environ.get('READER_PIPES')
    if not pipes:
        outside(job, a)
    held = shut_in.confine(job.dir, [a.boxes.resolve()] if a.boxes else [])
    print(f'Shut in by {held}', flush=True)
    job.reply = Outside(job, *map(int, pipes.split(',')))
    job.carry_on()

    def cancelled(*_):  # no lock here: the main thread may hold it; the atomic replace keeps the file whole
        job.s.update(error='Cancelled.', done=True)
        job.save()
        os._exit(1)
    signal.signal(signal.SIGTERM, cancelled)
    try:
        run(job, a)
    except Stop as e:
        job.log(f'Stopped: {e}', error=str(e)[0].upper() + str(e)[1:] + '.', done=True)
    except MemoryError:
        job.log('Out of memory', error='This file needs more memory than a drawing should, so reading it was stopped.', done=True)
    except Exception as e:  # anything unexpected still ends the run visibly
        job.log(f'Failed: {type(e).__name__}: {e}', error=f'Something went wrong: {type(e).__name__}: {e}', done=True)
        raise
    finally:
        if not job.s['done'] and job.s['stage'] != 'confirm':
            job.log('Stopped', done=True)


def code():
    """A mark of the reader itself: what an older one found is not used again."""
    return hashlib.sha256(b''.join(f.read_bytes() for f in sorted(Path(__file__).resolve().parent.glob('*.py')))).hexdigest()[:16]


def run(job, a):
    asked = (job.kept('asked.json') or {}).get('pages', [])  # pages that a person says hold a floor plan the sorting did not see
    how = [code(), a.lines, a.boxes.read_text() if a.boxes else None, asked]
    saved = job.kept('steps.json') if not a.stop_after else None
    if saved and saved['how'] == how:
        run_floors(job, a, open_pdf(the_pdf(job)), saved)
        return
    for f in job.dir.glob('floor-*.json'):  # read by an older reader, or in another way
        f.unlink()
    for f in ('seen.pdf', 'straight.pdf'):
        (job.dir / f).unlink(missing_ok=True)
    job.s['lines'] = a.lines  # no AI: the page says so from the start, and nothing below makes a client or picks a model
    job.log('Checking that the numbers are text (free)', stage='check')
    source, said = job.dir / 'input.pdf', None
    if (job.dir / 'input.dxf').exists():
        import dxf_sheets  # tools/dxf_sheets.py
        source = job.dir / 'input.dxf'
        try:
            said = dxf_sheets.lay_out(source, job.dir / 'input.pdf')
        except dxf_sheets.Bad as e:
            raise Stop(str(e))
        n = said['pages'].count('sheet')
        job.log(f"A DXF: {f'{n} paper sheet(s) and the model' if n and 'model' in said['pages'] else f'{n} paper sheet(s)' if n else 'the model'} laid out" + (f"; wall layers: {', '.join(said['layers'][:8])}" if said['layers'] else '; no layer is named for walls'))
        if said['missing']:
            job.log(f"This DXF only points to {len(said['missing'])} other drawing(s), which are not in it: {', '.join(said['missing'][:5])}. What they hold is not read. Bind them in the CAD program first")
    pdf = straighten(job, open_pdf(job.dir / 'input.pdf'))
    if not (said and said['areas']):  # with its unit known, a DXF can be measured without a single number
        import see_text
        with PDFIUM:
            scan = a.lines and see_text.scanned(the_pdf(job))
        job.s['scan'] = scan
        if scan or text_check(the_pdf(job)) < 5:
            see(job, len(pdf.pages), scan)
            pdf, job.s['seen'] = open_pdf(the_pdf(job)), True
    jobs = set() if a.lines else ({'sort'} if not a.boxes else set()) | ({'walls', 'furniture'} if not a.stop_after else set())
    if isinstance(job.reply, Outside):
        job.models = job.reply.ready(jobs)
    elif not job.reply:
        job.reply = set_up(job, jobs)
    for what, url in job.models.items():
        job.log(f"The {what} job goes to the model at {url.partition('#')[0]}, not to Claude")

    # 1. sort the pages
    kinds, unsure = {}, []
    if a.boxes:
        project, plans, legends = None, json.loads(a.boxes.read_text()), []
    elif a.lines:
        job.log(f'Step 1: finding the floor plans among {len(pdf.pages)} pages from their text (no AI)', stage='sort')
        project, (plans, kinds, unsure) = None, by_text(pdf, the_pdf(job), True)
        legends = []
        if not plans and not asked and said and said['areas']:  # a file drawn at full size needs no title and no number: its walls and its unit are enough
            n = len(pdf.pages)
            if k := dxf_sheets.scale_at(said, n, [0, 0, pdf.pages[-1].width, pdf.pages[-1].height]):
                plans = plans_by_unit(pdf.pages[-1], k)
                kinds |= {n: 'floor plans'} if plans else {}
        if not plans and not asked:
            raise Stop('no floor plan found without AI. This way needs a title such as First floor plan beside each plan, and either grid bubbles '
                       '(A, B, C and 1, 2, 3) as text along two of its sides or, for a building without a grid, dimension lines with their numbers')
    else:
        job.log(f'Step 1: sorting {len(pdf.pages)} pages', stage='sort')
        project, (plans, kinds, unsure) = None, by_text(pdf, the_pdf(job))
        if not plans:  # nothing its text says can be trusted to be all
            kinds, unsure = {}, [p.page_number for p in pdf.pages]
        if len(unsure) < len(pdf.pages):
            job.log(f"{len(pdf.pages) - len(unsure)} page(s) sorted by their own titles, on this computer" + ('' if unsure else '. No picture of a whole page is sent'))
        if unsure:
            project, more, seen = sort_pages(job, pdf, unsure)
            plans, kinds = sorted(plans + more, key=lambda p: p['page']), {**kinds, **seen}
        legends = [n for n, k in sorted(kinds.items()) if k in ('legend', 'schedule')]
    for n in asked:
        if 0 < n <= len(pdf.pages) and all(p['page'] != n for p in plans):
            plans += named_by_hand(pdf, n)
            kinds[n] = 'floor plans'
    plans.sort(key=lambda p: p['page'])
    if not a.boxes:
        job.s['pages'] = [{'page': p.page_number, 'kind': kinds.get(p.page_number) or 'not known', 'by': 'you' if p.page_number in asked else 'ai' if p.page_number in unsure and not a.lines else 'text'} for p in pdf.pages]
    if said and any(said['pages'][p['page'] - 1] == 'sheet' for p in plans):  # the same plans lie in the model too
        plans = [p for p in plans if said['pages'][p['page'] - 1] == 'sheet']
    job.log(f"Found {len(plans)} floor plan(s): {', '.join(p['name'] for p in plans) or 'none'}")
    if not plans:
        raise Stop('no floor plans found in this drawing')
    if a.stop_after == 'sort':
        job.s['plans'] = [{k: p[k] for k in ('page', 'name', 'level', 'box')} for p in plans]
        job.log('Stopped after step 1', done=True)
        return

    # 2. find each floor
    job.log('Step 2: finding the grid and scale of each floor', stage='find')
    floors = []
    def look(p):
        try:
            floors.append(find_floor(pdf, p, dxf_sheets.scale_at(said, p['page'], p['box']) if said else None))
            f = floors[-1]
            job.log(f"{p['name']}: " + (f"no grid, " if 'corner' in f else f"grid {'-'.join(sorted(f['gx'], key=f['gx'].get))} by {'-'.join(sorted(f['gy'], key=f['gy'].get))}, ")
                    + (f"standing at {f['turn']:g} degrees on its sheet and turned straight, " if f.get('turn') else '')
                    + (f"{f['ppm']:.2f} pt per metre, from the scale written on the sheet, {f['told']}: no dimension could be used" if f.get('told') else f"{f['ppm']:.2f} pt per metre from {f['votes']} {'number' if f['way'] == 'the scale bar' else 'dimension'}(s) in {f['unit']}{ {'the grid': '', 'the dimension lines': ', from the dimension lines' + (': none is written between the grid lines' if f['gx'] else ''), 'the scale bar': ', from the scale bar on the sheet', 'the file': ': no dimension could be read'}[f['way']]}" if f['ppm'] else f"scale not measured here: {f['unit']}")
                    + ('; its numbers were read from their shapes' if f.get('seen') else '') + (f"; {f['sums']}" if f.get('sums') else ''))
        except Stop as e:
            left.append((p, e))
    left = []
    for p in plans:
        look(p)
    if any('corner' in f for f in floors):  # floors with a grid and floors without have only their walls in common
        import read_lines
        for f in floors:
            if 'corner' not in f and f['ppm'] and (face := read_lines.outside(page_of(pdf, f), f['box'], 0, 0, f['ppm'])[-1]) is not None:
                f['corner'] = face.bounds[0] * f['ppm'], -face.bounds[1] * f['ppm']
    if not floors and any(isinstance(e, NoGrid) for _, e in left):  # not one plan of the set has a grid: it is a building without
        again, left = left, []
        for p, e in again:
            look({**p, 'bare': True}) if isinstance(e, NoGrid) else left.append((p, e))
    for p, e in left:
        job.log(f"{p['name']}: left out, {e}")
        job.s.setdefault('left_out', []).append({'name': p['name'], 'why': str(e)})
    for f in floors:  # a floor that was measured says more than words, unless this one is drawn larger or smaller than that
        if f.get('told') and any(abs(g['ppm'] / f['ppm'] - 1) < 0.03 for g in floors if g['ppm'] and not g.get('told')):
            f['ppm'], f['votes'] = None, 0
            del f['told']
    for f in floors:
        if f.get('told'):
            f.setdefault('notes', []).append(f"scale as written, {f['told']}")
    measured = [f for f in floors if f['ppm']]
    if not measured:
        raise Stop('no floor could be measured: ' + (floors[0]['unit'] if floors else str(left[0][1])))
    pooled = statistics.median(g['ppm'] for g in [g for g in measured if not g.get('told')] or measured)
    for f in floors:  # a set's plans share one scale: pool the floors' readings, keep a clearly different one, fill a missing one
        if not f['ppm']:
            f['ppm'], f['unit'] = pooled, measured[0]['unit']
            job.log(f"{f['name']}: using the scale measured on the other floors ({pooled:.2f} pt per metre)")
        elif abs(f['ppm'] / pooled - 1) < 0.03:
            f['ppm'] = pooled
    measured = [f for f in measured if not f.get('told')] or measured
    agree = sum(abs(f['ppm'] / pooled - 1) < 0.03 for f in measured)
    if agree * 2 <= len(measured) and len(measured) > 1:  # most floors disagree: the numbers matched were not grid dimensions
        lo, hi = min(f['ppm'] for f in measured), max(f['ppm'] for f in measured)
        job.s['warning'] = (f'The scale could not be measured reliably: the floors give {lo:.0f} to {hi:.0f} pt per metre. '
                            'This drawing set writes its grid dimensions in a way the reader does not follow yet, so sizes would likely be wrong.')
        job.log(job.s['warning'])
        for f in floors:
            f.setdefault('notes', []).append('scale uncertain')
    for f in floors:  # a file whose unit is off by a factor of 25 or 1000 was only labelled wrong; the written numbers are right
        if f['ways'] and f['ways'][1][0] == "the file's own unit" and not 0.2 < f['ways'][0][1] / f['ways'][1][1] < 5:
            job.log(f"{f['name']}: the unit this file names does not fit the dimensions written in it, so the written ones are used")
            f['ways'] = None
    odd = [f for f in floors if f['ways']]
    if odd and 'warning' not in job.s:
        (one_, a_), (two_, b_) = odd[0]['ways']
        job.s['warning'] = (f"Two ways of measuring the scale do not agree on {', '.join(f['name'] for f in odd)}: {one_} and {two_} "
                            f"are {abs(a_ / b_ - 1) * 100:.0f} percent apart. Sizes there may be wrong: check a known length first.")
        job.log(job.s['warning'])
    for f in odd:
        if 'scale uncertain' not in f.get('notes', []):
            f.setdefault('notes', []).append('scale uncertain')
    told = [f for f in floors if f.get('told')]
    if told and 'warning' not in job.s:
        job.s['warning'] = (f"No dimension could be used on {', '.join(f['name'] for f in told)}, so sizes rest on the scale written on the sheet, {told[0]['told']}. "
                            'They are wrong if it was ever printed at another size: check a known length first.')
        job.log(job.s['warning'])
    bare = [f for f in floors if 'corner' in f]
    lx, ly = common_origin(floors)
    if bare:
        for f in bare:
            f.setdefault('notes', []).append('placed by its outside walls' if f['gx'] else 'no grid: placed by its outside walls')
            f['over'] = len(bare) > 1
        job.log(('Not every floor has a grid' if any(f['gx'] for f in bare) else 'No grid') + ': each floor is placed by the outer faces of its left and bottom walls' + (', so check that they stand over each other as they should' if len(bare) > 1 else ''))
    elif lx is None or ly is None:
        job.log('The floors share no grid line, so each floor is placed on its own grid and they may not line up')
    for f in floors:
        if 'corner' in f:
            f['LX'], f['LY'], (f['X0'], f['Y0']) = None, None, f['corner']
            continue
        f['LX'] = lx if lx in f['gx'] else min(f['gx'], key=f['gx'].get)
        f['LY'] = ly if ly in f['gy'] else max(f['gy'], key=f['gy'].get)
        f['X0'], f['Y0'] = f['gx'][f['LX']], f['gy'][f['LY']]
    import levels as heights  # tools/levels.py
    said_up = heights.read(pdf, the_pdf(job), [(f['page'], f['box']) for f in floors if not f.get('turn')], least=2 if the_pdf(job).name == 'seen.pdf' else 1)
    for note in heights.place(floors, said_up):
        job.log(note)
    # levels: the written marks, then the sections; a floor without one is placed between its neighbours in sheet order (a guess, said so)
    for j, f in enumerate(floors):  # a storey drawn twice is one storey: as it is and as it will be, or whole and in parts
        twin = next((g for g in floors[:j] + [g for g in floors[j + 1:] if g['level'] is not None] if same_storey(f['name'], g['name'], [h['name'] for h in floors])), None)
        if twin and f['level'] is None:
            f['twin'] = twin['name']
    known = [(j, f['level']) for j, f in enumerate(floors) if f['level'] is not None]
    diffs = [(v1 - v0) / (j1 - j0) for (j0, v0), (j1, v1) in zip(known, known[1:])]
    step = statistics.median(diffs) if diffs else 3.0
    by_name = {f['name']: f for f in floors}
    for j, f in enumerate(floors):
        if f['level'] is None and 'twin' in f:
            continue
        if f['level'] is None:
            before = [k for k in known if k[0] < j]
            after = [k for k in known if k[0] > j]
            if before and after:
                (j0, v0), (j1, v1) = before[-1], after[0]
                f['level'] = v0 + (v1 - v0) * (j - j0) / (j1 - j0)
            elif before or after:
                j0, v0 = (before[-1] if before else after[0])
                f['level'] = v0 + step * (j - j0)
            else:
                f['level'] = step * j
            f['level'] = round(f['level'], 2)
            job.log(f"{f['name']}: no level mark found, placed at {f['level']:+.2f} m between its neighbours (a guess)")
            f.setdefault('notes', []).append('level guessed')
    for f in floors:
        if f['level'] is None:
            f['level'] = by_name[f['twin']]['level']
    floors.sort(key=lambda f: f['level'])
    steps = [b['level'] - a_['level'] for a_, b in zip(floors, floors[1:]) if b['level'] > a_['level']]
    for j, f in enumerate(floors):
        over = floors[j + 1] if j + 1 < len(floors) and floors[j + 1]['level'] > f['level'] else None
        f['storey'] = over['level'] - f['level'] if over else f['next'] - f['level'] if f.get('next') else statistics.median(steps) if steps else 3.0
        if not over and not f.get('next') or any('level guessed' in g.get('notes', []) for g in (f, over) if g):
            f['guessed'] = True
    for j, f in enumerate(floors):
        same = [g['name'] for g in floors[:j] if abs(g['level'] - f['level']) < 0.05]
        if same:  # another plan of a storey already listed
            f.setdefault('notes', []).append(f'same level as {same[0]}')
        if not f['votes'] and 'scale uncertain' not in f.get('notes', []):
            f.setdefault('notes', []).append('scale taken from the other floors')
    job.s['floors'] = [{'name': f['name'], 'level': f['level'], 'page': f['page'], 'state': 'waiting', 'note': ', '.join(f.get('notes', [])),
                        'pick': not any(n == 'scale uncertain' or n.startswith('same level') for n in f.get('notes', []))} for f in floors]
    job.s['estimate'] = 0 if a.lines else round(len(floors) * PER_FLOOR * len({'walls', 'furniture'} - job.models.keys()) / 2, 2)
    job.s['project'] = project
    job.save()
    if a.stop_after == 'find':
        job.s['found'] = [{k: f[k] for k in ('name', 'page', 'turn', 'level', 'box', 'ppm', 'votes', 'unit', 'gx', 'gy', 'LX', 'LY') if k in f} for f in floors]
        job.log('Stopped after step 2', done=True)
        return

    keep = ('lines', 'pages', 'seen', 'scan', 'warning', 'left_out', 'floors', 'estimate', 'project')
    saved = {'how': how, 'floors': floors, 'legends': legends, 'project': project, 'dxf': bool(said), 'shared': lx is not None and ly is not None, 's': {k: job.s[k] for k in keep if k in job.s},
             'openings': [[*key, sorted(sizes)] for key, sizes in said_up['openings'].items()], 'sides': said_up['sides'], 'roof': said_up['roof']}
    job.keep('steps.json', saved)
    run_floors(job, a, pdf, saved)


def run_floors(job, a, pdf, saved):
    """Steps 3 to 6, from what steps 1 and 2 found."""
    floors, legends, project = saved['floors'], saved['legends'], saved['project']
    job.s.update(json.loads(json.dumps(saved['s'])))
    if a.lines:
        job.models = {}
    elif isinstance(job.reply, Outside):
        job.models = job.models or job.reply.ready({'walls', 'furniture'})
    elif not job.reply:
        job.reply = set_up(job, {'walls', 'furniture'})
    # the go: which floors to read
    if not a.yes:
        go = job.kept('go.json')
        if go is None and a.lines and (job.dir / 'all').exists():  # free, and sent in with many others: every floor it would have ticked
            sure = [j for j, f in enumerate(job.s['floors']) if f['pick']]
            go = {'floors': sure} if sure else None
        if go is None:  # nothing is held up or lost by however long the choice takes
            job.log(f"Ready: {len(floors)} floor(s), about ${job.s['estimate']:.2f} to read them all. Waiting for the go.", stage='confirm')
            return
        pick = set(go.get('floors', []))
    else:
        pick = {j for j, f in enumerate(floors) if not a.only or f['name'] in a.only.split(',')}
    for j, f in enumerate(job.s['floors']):
        if j not in pick:
            f['state'] = 'skipped'
    chosen = [j for j in range(len(floors)) if j in pick]
    if not chosen:
        raise Stop('no floors chosen')

    # 3 and 4. read the chosen floors, four at a time
    legend = ''
    for n in legends[:3]:
        legend += (pdf.pages[n - 1].extract_text() or '')[:3000] + '\n'
    import schedules  # tools/schedules.py
    rows = schedules.schedules(pdf, the_pdf(job))
    if not job.s.get('scan'):  # a scanned sheet has been read this way as a whole
        try:
            with PDFIUM:
                photos = schedules.photographed(str(the_pdf(job)), rows)
        except ImportError:  # in a browser tab there is nothing to recognise words with
            photos = {}
        if photos:
            job.log(f"A schedule that is a picture: {len(photos)} tag(s) with their sizes, read from its shapes on this computer")
        rows = photos | rows
    if rows:
        job.log(f"Door and window schedule: {len(rows)} tag(s) with their sizes (no AI)")
    results = {}
    for j in chosen:
        if old := job.kept(f'floor-{j}.json'):
            results[j] = old['read']
            job.s['floors'][j] = old['said']
    if results:
        job.log(f"{len(results)} floor(s) read before, not read again")
    job.log(f"Step 3 and 4: reading {len(chosen) - len(results)} floor(s)", stage='read')

    def one(j):
        try:
            results[j] = lines_floor(job, pdf, j, floors[j], rows) if a.lines else read_floor(job, pdf, j, floors[j], legend.strip(), rows)
            job.keep(f'floor-{j}.json', {'read': results[j], 'said': job.s['floors'][j]})
        except Exception as e:  # a failed floor keeps its place in the stack; the others carry on
            msg = str(e) if isinstance(e, Stop) else f'{type(e).__name__}: {e}'
            job.floor(j, state='failed', note=msg)
            job.log(f"{floors[j]['name']}: failed, {msg}")

    with ThreadPoolExecutor(4) as ex:
        list(ex.map(one, [j for j in chosen if j not in results]))
    if not results:
        raise Stop('no floor could be read')

    # 5. stack: one level per chosen floor, in level order; a failed floor keeps its place with the outline below or above it
    slab = 0.2
    import levels as heights, read_lines  # tools/levels.py, tools/read_lines.py
    drawn_up = {'openings': {(name, kind): sizes for name, kind, sizes in saved.get('openings', [])}, 'sides': saved.get('sides', [])}
    thick = read_lines.wall_types([lv for lv, _ in results.values()], statistics.median([t for _, t in results.values() if t] or [0.2]))
    levels = []
    for j in chosen:
        f = floors[j]
        if j in results:
            lv = {**results[j][0], 'rooms': rooms_in(f, edge_of(results[j][0]))}  # from the drawing's text, never from a model
        else:
            near = min(results, key=lambda k: abs(k - j))
            lv = {**{k: v for k, v in results[near][0].items() if k in ('outline', 'sides')}, **({'curves': c} if (c := [c for c in results[near][0].get('curves') or [] if c['wall'] < len(results[near][0]['outline'])]) else {}), 'walls': [], 'openings': [], 'fixtures': []}
            f['name'] += ' (not read)'
        h = round(max(2.0, f['storey'] - (0 if f.get('eaves') else slab)), 2)  # no slab over a floor right under a pitched roof
        shown, usual = heights.heights(lv, f['name'], drawn_up, rows) if j in results else (0, 0)
        if shown:
            job.log(f"{floors[j]['name']}: {shown} door(s) and window(s) have their heights from the elevations")
        unsure = [*f.get('unsure', []), *([f"the storey's height, {h:.2f} m from floor to ceiling: no level mark says how high the next floor or the roof is"] if f.get('guessed') else []),
                  *(["the ceiling under the roof: it is taken to be as high as the eaves, because no mark gives it"] if f.get('eaves') else []),
                  *([f"the heights of {usual} of {len(lv['openings'])} doors and windows: no schedule or elevation gives them, so they are the usual ones"] if usual else [])]
        if unsure and j in results:
            job.floor(j, doubts=[*job.s['floors'][j].get('doubts', []), *unsure])
        lv['openings'] = [{**o, 'height': round(min(o['height'], h - o.get('sill', 0)), 3)} for o in lv['openings'] if h - o.get('sill', 0) > 0.3]
        levels.append({'name': f['name'], 'height': h, **({'assumed': True} if f.get('guessed') else {}), **lv})
    app = json.loads((Path(__file__).resolve().parent.parent / 'package.json').read_text())['version']
    named = Path((job.dir / 'name.txt').read_text(encoding='utf-8', errors='replace')).stem[:80] if (job.dir / 'name.txt').exists() else ''  # the file, as the person called it
    building = {'name': project or named or 'Building from a drawing', 'source': {'file': hashlib.sha256((job.dir / ('input.dxf' if saved['dxf'] else 'input.pdf')).read_bytes()).hexdigest(), **({'type': 'DXF'} if saved['dxf'] else {}), 'app': app, 'read': time.strftime('%Y-%m-%d'), 'ai': not a.lines}, 'wallThickness': round(thick, 3), 'slab': slab, 'levels': levels,
                'grids': grid_lines([floors[j] for j in chosen], saved['shared'] and not job.s.get('warning'))}
    if floors[chosen[0]]['level'] < 0:
        building['base'] = floors[chosen[0]]['level']
    if saved.get('roof') and chosen[-1] == len(floors) - 1 and chosen[-1] in results:
        up = max(0, floors[chosen[0]]['level'])  # the building stands on 0, whatever its plans count from
        over = {**saved['roof'], **{k: saved['roof'][k] - up for k in ('eaves', 'ridge')}}
        pitched, told = heights.roof(levels[-1], building['wallThickness'], building.get('base', 0) + sum(lv['height'] for lv in levels) + slab * (len(levels) - 1), over)
        if pitched:
            building['roof'] = pitched
            job.log(told[0].upper() + told[1:])
        else:
            job.floor(chosen[-1], doubts=[*job.s['floors'][chosen[-1]].get('doubts', []), told])
    first, mended = job.kept('building-read.json'), job.kept('building.json')
    if first and mended:  # a person has corrected it: their floors stay as they are, and only those that had not been read come in
        if not len(first['levels']) == len(mended['levels']) == len(levels):
            raise Stop('the corrected building has other floors than the drawing, so nothing in it was changed')
        job.keep('building-read.json', building)
        building = {**mended, 'levels': [new if old['name'].endswith(' (not read)') else own for old, own, new in zip(first['levels'], mended['levels'], levels)]}
    job.keep('building.json', building)
    job.log(f"Done: {len(results)} of {len(chosen)} floor(s) read, ${job.s['cost']:.2f} spent", stage='done', done=True)


if __name__ == '__main__':
    main()
