# /// script
# requires-python = ">=3.12"
# dependencies = ["ezdxf==1.4.5", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Checks the room outline files (lib/outlines.ts) with programs that are not ours. Free, no network once uv has the packages:

    uv run --quiet tools/check_outlines.py [building.json ...]   # no files: the samples and the demo clinic

ezdxf must open each DXF and find nothing to repair; its layers, texts and closed outlines must give back every room's
name, number and area, by both area rules; the GeoJSON must hold the same shapes. No two rooms may overlap, and to the
middle of the walls the clinic's rooms must add up to its floor. Needs pnpm install: the files come from lib/ through node.
"""
import io
import json
import subprocess
import sys
from pathlib import Path

import ezdxf
from ezdxf.lldxf.encoding import decode_dxf_unicode
from shapely import unary_union
from shapely.geometry import Polygon, shape
from shapely.validation import explain_validity

ROOT = Path(__file__).resolve().parent.parent
CODE = """
import { readFileSync } from 'node:fs';
import { outlineOf, SAMPLES } from './lib/building.ts';
import { roomsOf } from './lib/rooms.ts';
import { toDxf, toGeoJson } from './lib/outlines.ts';
const files = JSON.parse(readFileSync(0, 'utf8'));
const all = files.length ? files.map((f) => JSON.parse(readFileSync(f, 'utf8'))) : [...SAMPLES, JSON.parse(readFileSync('public/samples/clinic.json', 'utf8'))];
if (!files.length) { // a name that would break a careless writer, and a room standing inside another
  const odd = structuredClone(SAMPLES[1]);
  odd.name = 'Odd one'; odd.levels[0].openings = []; odd.levels[0].walls = [[[4, 3], [8, 3], 0.1], [[8, 3], [8, 5], 0.1], [[8, 5], [4, 5], 0.1], [[4, 5], [4, 3], 0.1]];
  odd.levels[0].rooms = [{ name: 'Caf\\u00e9\\n0\\nEOF', number: '1', at: [1, 1] }, { name: 'Lift', at: [6, 4] }];
  all.push(odd);
}
console.log(JSON.stringify(all.flatMap((b) => b.levels.flatMap((lv) => ['faces', 'centres'].map((rule) => ({ b: b.name, lv: lv.name, rule, floor: outlineOf(lv), rooms: roomsOf(b, lv, rule), dxf: toDxf(b, lv, rule), geo: toGeoJson(b, lv, rule) }))))));
"""
made = subprocess.run(['node', '--input-type=module', '-e', CODE], cwd=ROOT, input=json.dumps([str(Path(p).resolve()) for p in sys.argv[1:]]), capture_output=True, text=True)
assert made.returncode == 0, made.stderr

# an outline of a real reading may touch itself at one point (2 in 183 did): its area is right, and only our own buildings must be free of it
mend = lambda p: p.buffer(0) if sys.argv[1:] and explain_validity(p).startswith('Ring Self-intersection') else p
worst = 0.0
for f in json.loads(made.stdout):
    where = f"{f['b']}, {f['lv']}, {f['rule']}"
    doc = ezdxf.read(io.StringIO(f['dxf']))
    audit = doc.audit()
    assert not audit.errors and not audit.fixes, (where, audit.errors, audit.fixes)
    assert doc.units == ezdxf.units.M, 'Revit takes a drawing without a unit for inches'
    space = doc.modelspace()
    rings = lambda layer: [Polygon([v.dxf.location.vec2 for v in e.vertices]) for e in space.query(f'POLYLINE[layer=="{layer}"]') if e.is_closed]
    texts = lambda layer: [decode_dxf_unicode(e.dxf.text) for e in space.query(f'TEXT[layer=="{layer}"]')]
    outer, holes = [mend(r) for r in rings('ROOM-OUTLINE')], rings('ROOM-HOLE')
    assert len(outer) == len(f['rooms']) > 0, where
    rooms = [o.difference(unary_union([h for h in holes if o.buffer(1e-5).contains(h) and h.area < o.area - 1e-3])) for o in outer]
    file = json.loads(f['geo'])
    assert not {'coordinates', 'geometries', 'geometry', 'properties'} & set(file), 'names the GeoJSON standard (RFC 7946, 7.1) keeps for other parts'
    for got, r, geo in zip(rooms, f['rooms'], file['features'], strict=True):
        flat = mend(shape(geo['geometry']))
        assert got.is_valid and flat.is_valid and abs(got.area - r['area']) < 1e-3 and flat.symmetric_difference(got).area < 1e-3, (where, r['name'], got.area, r['area'], flat.area)
        assert geo['properties']['name'] == r['name'] and geo['properties']['number'] == r['number'] and Polygon(geo['geometry']['coordinates'][0]).exterior.is_ccw, where
    clean = lambda key: sorted(' '.join(r[key].split()) if '\n' in r[key] else r[key] for r in f['rooms'] if r[key])
    assert sorted(texts('ROOM-NAME')) == clean('name') and sorted(texts('ROOM-NUMBER')) == clean('number'), (where, texts('ROOM-NAME'))
    said = texts('ROOM-AREA')
    assert all(t.endswith(' m2') for t in said) and all(abs(a - b) < 0.0051 for a, b in zip(sorted(float(t[:-3]) for t in said), sorted(r['area'] for r in f['rooms']), strict=True)), (where, said)
    over = sum(a.intersection(b).area for i, a in enumerate(rooms) for b in rooms[i + 1:])
    floor = Polygon(f['floor']).area
    # walls read from a real drawing are a hair off square, so moved outlines may overlap by a sliver: at most a thousandth of the floor
    slack = floor / 1000 if sys.argv[1:] and f['rule'] == 'centres' else 1e-3
    assert over < slack and sum(r.area for r in rooms) < floor + slack, (where, over, floor)
    worst = max(worst, over)
    if f['rule'] == 'centres' and not sys.argv[1:]:
        near = 1e-2 if 'round end' in f['b'] else 1e-3  # where a curve leaves a wall at a slant, the corner between them is cut off by a hair
        assert abs(sum(r.area for r in rooms) - floor) < near, (where, sum(r.area for r in rooms), floor)
    if not sys.argv[1:]:
        print(f"ok  {where}: {len(rooms)} room(s), {sum(r.area for r in rooms):.2f} m2")
print(f'ok  every file opens in ezdxf with nothing to repair, and gives back the rooms it was made from (rooms overlap by {worst:.4f} m2 at most)')
