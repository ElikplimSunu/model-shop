# /// script
# requires-python = ">=3.12"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "fonttools==4.63.0", "pillow==13.0.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Heights from sections and elevations:  uv run --quiet tools/test_levels.py

The demo clinic gets unusual storeys, sills and heads, and is drawn with elevations of its four sides and a section. Its plans carry no
level mark and no schedule, so every height that comes back right was read from those sheets. Without them the heights must be marked as
assumed, a plan and a section that disagree must be reported, and a schedule must win over an elevation. No API key and no cost.
"""
import argparse, contextlib, io, json, sys, tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import draw_building
import levels
import read_drawing as rd

CLINIC = json.loads((Path(__file__).resolve().parent.parent / 'public/samples/clinic.json').read_text())


def building(more=0.1):
    b = json.loads(json.dumps(CLINIC))
    for lv, h, up in zip(b['levels'], (3.65, 3.25), (0.0, more)):
        lv['height'] = h
        for o in lv['openings']:
            if 'sill' in o:  # one height for each width on a storey, none of them the usual 0.90 and 1.50
                o['sill'], o['height'] = round(0.6 + o['width'] / 5 + up, 2), round(1.2 + o['width'] / 4, 2)
            else:
                o['height'] = round(1.9 + o['width'] / 4, 2)
    return b


def read(how, schedule=False):
    b = building(0 if schedule else 0.1)  # a schedule has one row for a tag, on whatever storey
    with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
        job = rd.Job(Path(d), cap=0)
        draw_building.draw(json.loads(json.dumps(b)), job.dir / 'input.pdf', None if schedule else [], how)
        try:
            rd.run(job, argparse.Namespace(boxes=None, only=None, stop_after=None, yes=True, cap=0, lines=True))
        except rd.Stop as e:
            return b, str(e), job.s
        return b, json.loads((job.dir / 'building.json').read_text()), job.s


def compared(b, got):
    """[(what, should be, is, assumed)] of every storey and every opening of the reading, against the opening drawn at its place."""
    out = []
    for lv, r in zip(b['levels'], got['levels']):
        out.append(('storey', lv['height'], r['height'], bool(r.get('assumed'))))
        for o in r['openings']:
            sides = lv['outline'] if o['wall'] < len(r['outline']) else None
            like = [q for q in lv['openings'] if (q['wall'] < len(lv['outline'])) == bool(sides) and q['kind'] == o['kind'] and abs(q['width'] - o['width']) < 0.05]
            kind = f"{'outside' if sides else 'inside'} {o['kind']}"
            for part in ('height', 'sill') if o['kind'] == 'window' else ('height',):
                want = {q[part] for q in like}
                out.append((f'{kind} {part}', min(want, key=lambda v: abs(v - o[part])) if want else None, o[part], bool(o.get('assumed'))))
    return out


def right(b, got, both=True):
    """What is wrong with a reading whose sheets show everything: nothing outside may be assumed, or be more than 2 cm out."""
    if isinstance(got, str):
        return [got]
    rows = compared(b, got)
    bad = [f'{w}: {i} for {v}{", assumed" if a else ""}' for w, v, i, a in rows if not w.startswith('inside') and (a or v is None or abs(v - i) > 0.02)]
    bad += [f'{w}: not marked as assumed' for w, _, _, a in rows if w.startswith('inside') and not a]
    n = sum(w.startswith('outside') for w, *_ in rows)
    return bad + ([] if n > 30 else [f'only {n} heights to compare'])




def one(case):
    name, how, kw = case
    b, got, s = read(how, **kw)
    doubts = ' / '.join(d for f in s.get('floors', []) for d in f.get('doubts', []))
    return name, b, got, doubts


CASES = [
    ('long', {'views': 'long', 'marks': False}, {}),
    ('short', {'views': 'short', 'marks': False}, {}),
    ('feet', {'views': 'long', 'marks': False, 'units': 'ft'}, {}),
    ('with marks', {'views': 'long'}, {}),
    ('scheduled', {'views': 'long', 'marks': False}, {'schedule': True}),
    ('no views', {'marks': False}, {}),
    ('marks only', {}, {}),
]


def main():
    bad = 0

    def say(ok, text, more=''):
        nonlocal bad
        bad += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {text}{'' if ok else f': {more}'}")

    for text, want in {'GROUND FLOOR PLAN': 0, '5.100 (1F)': 1, '(RF)': 'R', '2F PLAN': 2, 'B1 PLAN': -1, 'BASEMENT': -1, 'LEVEL 03': 'L3', '2nd floor': 2, 'DOOR D1': None, 'Level 0 plan': 'L0'}.items():
        say(levels.storey(text) == want, f'{text} is {want}', levels.storey(text))
    for text, want in {'(1F)': 1, 'FIRST FLOOR FFL': 1, 'ROOF LEVEL': 'R', 'L2-1F-SC14': None, 'FIRST FLOOR WINDOW HEAD': None, 'B1': -1, 'GF': 0, '1F PLAN': None, '2ND FLOOR': 2}.items():
        say(levels.named(text) == want, f'a mark beside {text} is for {want}', levels.named(text))
    say(levels.agreed([(0, 0.0), (1, 3.2), (1, 3.2), (1, 3.5)]) == {0: 0.0, 1: 3.2}, 'most marks decide a level')
    say(levels.agreed([(0, 0.0), (1, 3.2), (1, 3.5)]) == {0: 0.0}, 'two marks that differ decide nothing')
    say(levels.agreed([(0, 3.2), (1, 0.0)]) == {}, 'storeys out of order are not believed')

    with ProcessPoolExecutor() as pool:
        got = {name: rest for name, *rest in pool.map(one, CASES)}
    for name in ('long', 'short', 'feet', 'with marks', 'scheduled'):
        b, r, doubts = got[name]
        wrong = right(b, r) if name != 'scheduled' else [w for w in right(b, r) if not w.startswith('inside')]
        say(not wrong, f'{name}: every storey, sill and head as drawn', '; '.join(sorted(set(wrong))[:6]))
        say('storey' not in doubts, f'{name}: no storey is called a guess', doubts)
    b, r, doubts = got['no views']
    say(not isinstance(r, str) and all(a for *_, a in compared(b, r)), 'no elevations: every height is marked as assumed', r if isinstance(r, str) else [c for c in compared(b, r) if not c[3]][:3])
    say("the storey's height" in doubts and 'the usual ones' in doubts, 'no elevations: both are among the doubts', doubts)
    b, r, doubts = got['marks only']
    say(not isinstance(r, str) and [bool(lv.get('assumed')) for lv in r['levels']] == [False, True], 'marks on the plans alone: only the top storey is assumed')

    floors = [{'name': 'Ground floor plan', 'level': 0.0, 'level_from': 'mark'}, {'name': 'First floor plan', 'level': 3.5, 'level_from': 'mark'}]
    levels.place(floors, {'levels': {0: 0.0, 1: 3.2}, 'pages': [3]})
    say(floors[1]['level'] == 3.5 and '+3.50' in floors[1]['unsure'][0] and '+3.20' in floors[1]['unsure'][0], 'a plan and a section that disagree: both are named, the plan is kept')
    floors = [{'name': 'Ground floor plan', 'level': 101.0, 'level_from': 'mark'}, {'name': 'First floor plan', 'level': None}]
    levels.place(floors, {'levels': {0: 0.0, 1: 3.2, 'R': 6.4}, 'pages': [3]})
    say((floors[1]['level'], round(floors[1]['next'], 2)) == (104.2, 107.4), 'plans that count from the sea: the sections move with them', floors)
    if bad:
        sys.exit(f'{bad} failed')


if __name__ == '__main__':
    main()
