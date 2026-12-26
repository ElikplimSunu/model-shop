# /// script
# requires-python = ">=3.12"
# dependencies = ["pdfplumber==0.11.10", "pypdfium2==5.16.1", "fonttools==4.63.0", "pillow==13.0.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Heights from sections and elevations:  uv run --quiet tools/test_levels.py

The demo clinic gets unusual storeys, sills and heads, and is drawn with elevations of its four sides and a section. Its plans carry no
level mark and no schedule, so every height that comes back right was read from those sheets. Without them the heights must be marked as
assumed, a plan and a section that disagree must be reported, and a schedule must win over an elevation. Roofs of every kind must come back
as they were drawn, and one whose slopes no elevation shows must be told of and left flat. No API key and no cost.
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


def read(how, schedule=False, b=None):
    b = b or building(0 if schedule else 0.1)  # a schedule has one row for a tag, on whatever storey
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


def house(plan, eaves, ridge, parts=None, **roof):
    """Two storeys of 2.70 m on this plan, with one inside wall, two doors, a window in each outside wall, and a roof. parts: the rectangles it stands on, each with the way its ridge runs."""
    sides = list(zip(plan, plan[1:] + plan[:1]))
    y = min(p[1] for p in plan) + 3
    level = {'height': 2.7, 'outline': plan, 'walls': [[[plan[0][0], y], [max(p[0] for p in plan if p[1] <= y <= max(q[1] for q in plan if q[0] == p[0])), y]]],
             'openings': [*({'wall': i, 'at': 0.8 + i * 0.1, 'width': 1.2 + 0.1 * i, 'height': 1.2, 'sill': 0.9, 'kind': 'window'} for i in range(len(sides))), {'wall': 0, 'at': 3.4, 'width': 1, 'height': 2.1, 'kind': 'door'}, {'wall': len(sides), 'at': 1, 'width': 0.9, 'height': 2.1, 'kind': 'door'}]}
    xs, ys = ({p[k] for p in plan} for k in (0, 1))
    return {'name': 'House', 'wallThickness': 0.25, 'levels': [{**level, 'name': 'Ground floor'}, {**level, 'name': 'First floor'}], 'roof': {'eaves': eaves, 'ridge': ridge, **roof, **({'parts': parts} if parts else {})},
            'grids': [*({'name': str(i + 1), 'x': x} for i, x in enumerate(sorted(xs | {2.6, 4.9}))), *({'name': 'ABCDEF'[i], 'y': y} for i, y in enumerate(sorted(ys | {1.9, 4.2})))]}


BOX, L, SQUARE = [[0, 0], [10, 0], [10, 7], [0, 7]], [[0, 0], [13, 0], [13, 6.6], [6, 6.6], [6, 11.4], [0, 11.4]], [[0, 0], [8, 0], [8, 8], [0, 8]]
WINGS = [[[0, 0, 13, 6.6], 'x'], [[0, 3.3, 6, 11.4], 'y']]
EVEN = [[0, 0], [13, 0], [13, 6], [6, 6], [6, 12], [0, 12]]
LONG, SHORT = {'views': 'long'}, {'views': 'short', 'marks': False}
ROOFS = [  # what it is, the house, how it is drawn, and whether the roof should come back
    ('one ridge across the sheet', house(BOX, 5.8, 8.4, along='x', overhang=0.3), LONG, True),
    ('one ridge up the sheet', house(BOX, 5.8, 9.1, along='y', overhang=0.5), SHORT, True),
    ('one ridge, no overhang', house(BOX, 5.6, 8, along='x', overhang=0), SHORT, True),
    ('one ridge on a square plan', house(SQUARE, 5.8, 8.4, along='y', overhang=0.3), LONG, True),
    ('hipped', house(BOX, 5.8, 8, hip=True, overhang=0.6), LONG, True),
    ('hipped to a point', house(SQUARE, 5.8, 8, hip=True, overhang=0.4), LONG, True),
    ('hipped over two wings', house(L, 5.8, 8, [[[0, 0, 13, 6.6], 'x'], [[0, 0, 6, 11.4], 'y']], hip=True, overhang=0.4), SHORT, True),
    ('a gable on each of two wings', house(L, 5.8, 8.6, WINGS, wings=True, overhang=0.4), LONG, True),
    ('a gable on each of two wings as wide as each other', house(EVEN, 5.8, 8.2, [[[0, 0, 13, 6], 'x'], [[0, 3, 6, 12], 'y']], wings=True, overhang=0.2), LONG, True),
    ('feet and inches', house(L, 5.8, 8.6, WINGS, wings=True, overhang=0.4), {**LONG, 'units': 'ft'}, True),
    ('one ridge up the sheet, on a section alone', house(BOX, 5.8, 9.1, along='y', overhang=0.5), {**LONG, 'cut': True}, True),
    ('one ridge across the sheet, on a section alone', house(BOX, 5.8, 8.4, along='x'), {**LONG, 'cut': True}, False),
    ('slopes not drawn', house(BOX, 5.8, 8.4, along='x'), {**LONG, 'plain': True}, False),
    ('rooms in the roof', house(BOX, 4.4, 8.4, along='x'), LONG, False),
]


def roofed(case):
    name, b, how, _ = case
    _, got, s = read(how, b=b)
    return got if isinstance(got, str) else got.get('roof'), ' / '.join(d for f in s.get('floors', []) for d in f.get('doubts', []))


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
    for text, want in {'(1F)': 1, 'FIRST FLOOR FFL': 1, 'ROOF LEVEL': 'R', 'L2-1F-SC14': None, 'FIRST FLOOR WINDOW HEAD': None, 'B1': -1, 'GF': 0, '1F PLAN': None, '2ND FLOOR': 2, 'GROUND ': 0, 'EAVES LEVEL': 'EAVES', 'TOP OF RIDGE': 'RIDGE', 'RIDGE TILE': None}.items():
        say(levels.named(text) == want, f'a mark beside {text} is for {want}', levels.named(text))
    say(levels.agreed([(0, 0.0), (1, 3.2), (1, 3.2), (1, 3.5)]) == {0: 0.0, 1: 3.2}, 'most marks decide a level')
    say(levels.agreed([(0, 0.0), (1, 3.2), (1, 3.5)]) == {0: 0.0}, 'two marks that differ decide nothing')
    say(levels.agreed([(0, 3.2), (1, 0.0)]) == {}, 'storeys out of order are not believed')

    with ProcessPoolExecutor() as pool:
        got, roofs = pool.map(one, CASES), pool.map(roofed, ROOFS)
        got, roofs = {name: rest for name, *rest in got}, list(roofs)
    for name in ('long', 'short', 'feet', 'with marks', 'scheduled'):
        b, r, doubts = got[name]
        wrong = right(b, r) if name != 'scheduled' else [w for w in right(b, r) if not w.startswith('inside')]
        say(not wrong, f'{name}: every storey, sill and head as drawn', '; '.join(sorted(set(wrong))[:6]))
        say('storey' not in doubts, f'{name}: no storey is called a guess', doubts)
    for (name, b, _, back), (r, doubts) in zip(ROOFS, roofs):
        want = {k: v for k, v in b['roof'].items() if k != 'parts'}
        same = isinstance(r, dict) and r.keys() == want.keys() and all(abs(r[k] - v) < 0.04 if type(v) in (int, float) else r[k] == v for k, v in want.items())
        if back:
            say(same and 'the roof: it is pitched' not in doubts, f'a roof, {name}: as drawn', (r, doubts))
        else:
            say(r is None and 'the roof: it is pitched' in doubts, f'a roof, {name}: told of, and left flat', (r, doubts))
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
