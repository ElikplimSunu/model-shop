# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ifcopenshell==0.9.0.post1", "numpy==2.5.5", "pytest==9.2.0"]
# ///
"""Checks tools/to_ifc.py on the app's four samples, the demo clinic, the clinic as read back from its drawing, and harder buildings (mixed wall thickness, grids,
a basement below ground, a room inside a room, curved walls under a parapet). Free, no network once uv has the packages. From the project folder:

    uv run --quiet tools/check_ifc.py [building.json ...]   # no files: the built-in ones

Each file must pass IfcOpenShell's validator with the IFC2X3 rules (pytest runs them), and read back as 3D:
the outside size and height match the numbers, each storey's walls stand on its floor, each wall has its own
thickness in its type, every door and window sits inside its own hole, every slab outline is closed, and the
grid is written once, on the building, with every line named and in place. Each room is part of its storey, carries its
number and name, and its solid's own volume gives back the area written on it. Needs pnpm install: rooms come from lib/rooms.ts.
"""
import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element as ue
import ifcopenshell.util.placement as up
import ifcopenshell.util.shape

import to_ifc

ROOT = Path(__file__).resolve().parent.parent


def node(code, given=None):
    out = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT, input=json.dumps(given), capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


samples = node("import { SAMPLES } from './lib/building.ts'; console.log(JSON.stringify(SAMPLES))")
bungalow, house = samples[1], samples[2]
ring = {**bungalow, 'name': 'Bungalow, a room inside a room, one without a label', 'accepted': {'by': 'A. Person', 'on': '2026-12-26', 'app': '0.1.0', 'version': '0123456789ab'},  # its inner room is a hole in the outer one
        'levels': [{**bungalow['levels'][0], 'openings': [], 'walls': [[[4, 3], [8, 3], 0.1], [[8, 3], [8, 5], 0.1], [[8, 5], [4, 5], 0.1], [[4, 5], [4, 3], 0.1]],
                    'rooms': [{'name': 'Hall', 'number': '01', 'at': [1, 1]}]}]}
mixed = {**bungalow, 'name': 'Bungalow, thin inside walls, grids',
         'levels': [{**bungalow['levels'][0], 'walls': [[[6, 0], [6, 8], 0.115], [[6, 4], [12, 4], 0.15]]}],
         'grids': [{'name': 'A', 'x': 0}, {'name': 'B', 'x': 6}, {'name': 'C', 'x': 12}, {'name': '1', 'y': 0}, {'name': '2', 'y': 8}]}
basement = {**house, 'name': 'House over a basement', 'north': 90, 'base': -3.2, 'grids': [{'name': 'A', 'x': 0.5}, {'name': 'B', 'x': 8.5, 'y': None}, {'name': '1', 'y': 6.5}],
            'levels': [{**house['levels'][0], 'name': 'Basement'}] + house['levels']}

# a wall bent to the left, one to the right with a door and a window in them, under a flat roof with a parapet
round_ = {**bungalow, 'name': 'Bungalow with curved walls and a parapet', 'parapet': 0.6, 'balustrade': 0.4,
          'levels': [{**bungalow['levels'][0], 'curves': [{'wall': 1, 'bow': -1.5}, {'wall': 3, 'bow': 0.7}, {'wall': 4, 'bow': 0.9}]}]}

settings = ifcopenshell.geom.settings()
settings.set('use-world-coords', True)


def box(el):
    v = np.array(ifcopenshell.geom.create_shape(settings, el).geometry.verts).reshape(-1, 3)
    return v.min(0), v.max(0)


CLASS = {'stair': 'IfcStairFlight', 'landing': 'IfcSlab', 'wc': 'IfcFlowTerminal', 'basin': 'IfcFlowTerminal', 'sink': 'IfcFlowTerminal'}  # everything else is furniture
EXTRA = ('IfcStair', 'IfcStairFlight', 'IfcFlowTerminal', 'IfcFurnishingElement', 'IfcRailing', 'IfcSurfaceStyle')


def given(b, without=()):
    return node(f"import {{ forIfc }} from './lib/ifc.ts'; import {{ readFileSync }} from 'node:fs'; console.log(JSON.stringify(forIfc(JSON.parse(readFileSync(0, 'utf8')), {json.dumps(list(without))})))", b)


def extras(b, f):
    """Stairs, furniture, parapet, ground and colours: how many, of which class, and each one's place and size, worked out here from the numbers."""
    floor, n = b.get('base', 0), 0
    for storey, lv in zip(f.by_type('IfcBuildingStorey'), b['levels']):
        for i, t in enumerate(lv['things']):
            c, s = math.cos(math.radians(t['rot'])), math.sin(math.radians(t['rot']))
            pts = np.array([(t['at'][0] + x * c - y * s, t['at'][1] + x * s + y * c, floor + z) for x0, x1, y0, y1, z0, z1, _ in t['parts'] for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)])
            name = f"{'WC' if t['kind'] == 'wc' else t['kind'].capitalize()} {i + 1}"
            el, = [e for e in ue.get_decomposition(storey) if e.is_a(CLASS.get(t['kind'], 'IfcFurnishingElement')) and e.Name.split(',')[0] == name]
            a, z = box(el)
            assert np.allclose(a, pts.min(0), atol=1e-6) and np.allclose(z, pts.max(0), atol=1e-6), (el.Name, a, z, pts.min(0), pts.max(0))
            assert ue.get_materials(el), el.Name
            if t['kind'] == 'stair':
                assert el.NumberOfRiser == len(t['parts']) and el.Decomposes[0].RelatingObject.is_a('IfcStair') and abs(el.RiserHeight * el.NumberOfRiser - (pts[:, 2].max() - pts[:, 2].min())) < 1e-6, el
            n += 1
        floor += lv['height'] + b.get('slab', 0.2)
    round_roof = [w for w in f.by_type('IfcWall') if w.Name.startswith('Parapet')]
    assert len(round_roof) == (len(b['levels'][-1]['outline']) if b['parapet'] else 0)
    for w in round_roof:
        a, z = box(w)
        assert abs(a[2] - floor) < 1e-6 and abs(z[2] - floor - b['parapet']) < 1e-6 and w.ContainedInStructure[0].RelatingStructure.Name == b['levels'][-1]['name'], w
    assert len(f.by_type('IfcRailing')) == (len(round_roof) if b.get('balustrade') else 0)
    site = f.by_type('IfcSite')[0]
    assert bool(site.Representation) == bool(b['ground'])
    if b['ground']:
        a, z = box(site)
        ys = [g['y'] for g in b['ground']]
        assert abs(a[2] - min(ys) + 0.1) < 1e-6 and abs(z[2] - max(ys)) < 1e-6, (a, z, ys)
        plan = lambda pts: abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]))) / 2
        want = sum(plan(g['outline']) - sum(plan(h) for h in g['holes']) for g in b['ground'])
        got = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(settings, site).geometry) / 0.1
        assert abs(got - want) < 1e-3 * want, (got, want)
    if b['look']:
        shown = lambda el: {tuple(round(v, 4) for v in (m.diffuse.r(), m.diffuse.g(), m.diffuse.b())) for m in ifcopenshell.geom.create_shape(settings, el).geometry.materials}
        for el, names in [(f.by_type('IfcWallStandardCase')[0], ['outside'])] + [(w, ['frame', 'glass']) for w in f.by_type('IfcWindow')[:1]] + [(d, ['wood']) for d in f.by_type('IfcDoor')[:1]]:
            assert shown(el) == {tuple(b['look'][k]) for k in names}, (el.Name, shown(el), names)
    else:
        assert not f.by_type('IfcStyledItem')
    return n + len(round_roof)


def along(a, z, bow):
    """The point any way along a curved wall, found from three points of it: its ends and its middle."""
    a, z = np.array(a, float), np.array(z, float)
    u = (z - a) / np.linalg.norm(z - a)
    m = (a + z) / 2 + np.array([-u[1], u[0]]) * bow
    c = np.linalg.solve(2 * np.array([z - a, m - a]), [z @ z - a @ a, m @ m - a @ a])
    r, k0, km = np.linalg.norm(a - c), *(math.atan2(*(p - c)[::-1]) for p in (a, m))
    way = math.copysign(1, (km - k0 + math.pi) % (2 * math.pi) - math.pi)  # the short way from its start to its middle
    return lambda s: c + r * np.array([math.cos(k0 + way * s / r), math.sin(k0 + way * s / r)])


def bent_wall(el, bow, t, lv, i):
    """A curved wall is a true arc in the file, both its axis and its body, with its middle where the numbers put it and the size of a ring's part."""
    o = lv['outline']
    a, z = [(o[k], o[(k + 1) % len(o)]) for k in range(len(o))][i] if i < len(o) else lv['walls'][i - len(o)][:2]
    m, half = up.get_local_placement(el.ObjectPlacement), math.dist(a, z) / 2
    r = (half ** 2 + bow ** 2) / 2 / abs(bow)
    length = 4 * r * math.atan2(abs(bow), half)
    ways = {x.RepresentationIdentifier: x.Items[0] for x in el.Representation.Representations}
    axis = ways['Axis']
    c, start, end = (m @ [*p.Coordinates, 0, 1] for p in (axis.BasisCurve.Position.Location, axis.Trim1[0], axis.Trim2[0]))
    assert abs(axis.BasisCurve.Radius - r) < 1e-9 and np.allclose(start[:2], a, atol=1e-9) and np.allclose(end[:2], z, atol=1e-9), (el.Name, start, end)
    middle = along(a, z, bow)(length / 2)
    assert abs(math.dist(c[:2], middle) - r) < 1e-9 and np.allclose(along(a, z, bow)(length), z, atol=1e-9), el.Name
    assert sum(x.ParentCurve.is_a('IfcTrimmedCurve') for x in ways['Body'].SweptArea.OuterCurve.Segments) == 2, el.Name
    exact = ifcopenshell.geom.settings()
    exact.set('disable-opening-subtractions', True), exact.set('mesher-linear-deflection', 1e-5), exact.set('mesher-angular-deflection', 0.02)
    volume = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(exact, el).geometry)
    assert abs(volume - length * t * lv['height']) < 1e-3 * volume, (el.Name, volume, length * t * lv['height'])


def roof_of(b, f, ceiling):
    """A pitched roof: two slopes under one IfcRoof, up to the ridge, each as big as the numbers say, and walls from the ceiling up to it."""
    r, roof = b['roof'], f.by_type('IfcRoof')[0]
    slopes = roof.IsDecomposedBy[0].RelatedObjects
    boxes = [box(s) for s in slopes]
    assert len(slopes) == 2 and roof.ShapeType == 'GABLE_ROOF' and abs(max(z[2] for _, z in boxes) - r['ridge']) < 1e-6, boxes
    for s, want in zip(sorted(slopes, key=lambda s: s.Name), b['pitched']['slopes']):
        flat = np.array(want['outline'])
        got = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(settings, s).geometry)
        assert abs(got - np.prod(np.ptp(flat, axis=0)) * 0.2) < 1e-6, (s.Name, got)
    gables = [w for w in f.by_type('IfcWall') if w.Name.startswith('Gable')]
    assert gables and all(abs(box(w)[0][2] - ceiling) < 1e-6 and box(w)[1][2] < r['ridge'] for w in gables)
    assert abs(box(f.by_type('IfcCovering')[0])[0][2] - ceiling) < 1e-6


def check(b):
    b = given(b)
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / 'b.ifc'
        to_ifc.build(b).write(str(path))
        rules = subprocess.run([sys.executable, '-m', 'ifcopenshell.validate', '--rules', str(path)], capture_output=True, text=True)
        assert '0 error(s) found' in rules.stdout + rules.stderr, rules.stdout + rules.stderr
        f = ifcopenshell.open(str(path))
    more = extras(b, f)

    t0, slab, base = b['wallThickness'], b.get('slab', 0.2), b.get('base', 0)
    # outside size and height, from every wall and slab
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    for el in [*f.by_type('IfcWallStandardCase')] + [s for s in f.by_type('IfcSlab') if not s.Name.startswith('Roof slope')]:
        a, z = box(el)
        lo, hi = np.minimum(lo, a), np.maximum(hi, z)
    pts = [p for lv in b['levels'] for p in lv['slab']]
    want = [max(p[0] for p in pts) - min(p[0] for p in pts) + t0, max(p[1] for p in pts) - min(p[1] for p in pts) + t0]
    assert np.allclose((hi - lo)[:2], want, atol=0.02 if any(lv.get('curves') for lv in b['levels']) else 1e-6), (hi - lo, want)  # curves are cut into flat pieces to be measured; bent_wall looks at the true arcs
    pitched = b.get('pitched')
    top = base + sum(lv['height'] for lv in b['levels']) + slab * (len(b['levels']) - bool(pitched))
    if pitched:
        roof_of(b, f, top)
    assert abs(lo[2] - (base - slab)) < 1e-6 and abs(hi[2] - top) < 1e-6, (lo[2], hi[2], base - slab, top)

    # each storey's walls on its floor, each wall its own thickness
    floor, walls = base, 0
    for storey, lv in zip(f.by_type('IfcBuildingStorey'), b['levels']):
        assert storey.Name == lv['name'] and abs(storey.Elevation - floor) < 1e-9
        own = sorted((el for el in ue.get_decomposition(storey) if el.is_a('IfcWallStandardCase')), key=lambda el: int(el.Name.split()[-1]))  # wall N is the spec's wall N - 1
        thick = (lv.get('sides') or [t0] * len(lv['outline'])) + [w[2] if len(w) > 2 else t0 for w in lv.get('walls') or []]
        assert len(own) == len(thick)
        for el, t in zip(own, thick):
            a, z = box(el)
            assert abs(a[2] - floor) < 1e-6 and abs(z[2] - floor - lv['height']) < 1e-6, (el.Name, a[2], z[2], floor)
            layers = ue.get_material(el)
            assert abs(layers.ForLayerSet.MaterialLayers[0].LayerThickness - t) < 1e-9 and abs(layers.OffsetFromReferenceLine + t / 2) < 1e-9, el.Name
            assert ue.get_type(el).Name == f'Wall {round(t * 1000)} mm'
        for c in lv.get('curves') or []:
            bent_wall(own[c['wall']], c['bow'], thick[c['wall']], lv, c['wall'])
        walls += len(own)
        floor += lv['height'] + slab

    # rooms: part of their storey, named, standing on its floor, and as big as they say (volume over height, holes and all)
    floor, rooms = base, 0
    for storey, lv in zip(f.by_type('IfcBuildingStorey'), b['levels']):
        own = sorted((el for rel in storey.IsDecomposedBy for el in rel.RelatedObjects if el.is_a('IfcSpace')), key=lambda el: el.id())  # a relation keeps no order
        assert len(own) == len(lv['spaces']) > 0, (lv['name'], len(own))
        for i, (el, s) in enumerate(zip(own, lv['spaces'])):
            assert (el.Name, el.LongName) == (s['number'] or s['name'] or f'Room {i + 1}', s['name']), el
            a, z = box(el)
            assert abs(a[2] - floor) < 1e-6 and abs(z[2] - floor - lv['height']) < 1e-6, (el.Name, a[2], z[2])
            volume = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(settings, el).geometry)
            area = ue.get_psets(el, qtos_only=True)['BaseQuantities']['NetFloorArea']
            assert abs(volume / lv['height'] - area) < 1e-4 and abs(area - s['area']) < 1e-5, (el.Name, volume / lv['height'], area, s['area'])
        rooms += len(own)
        floor += lv['height'] + slab

    # every door and window inside its own hole (by GlobalId: names repeat)
    fills = f.by_type('IfcDoor') + f.by_type('IfcWindow')
    assert len(fills) == sum(len(lv.get('openings') or []) for lv in b['levels'])
    for el in fills:
        (a0, a1), (h0, h1) = box(el), box(el.FillsVoids[0].RelatingOpeningElement)
        assert np.all(a0 >= h0 - 1e-6) and np.all(a1 <= h1 + 1e-6), el.GlobalId

    # each door opens the way its numbers say. From the file alone: the style's word for it and the door's own axes give the hinge's
    # place and the side it opens to, in plan; both must be where the numbers put them. Unknown stays unknown
    ops = {'double': 'DOUBLE_DOOR_SINGLE_SWING', 'sliding': 'DOUBLE_DOOR_SLIDING', 'folding': 'DOUBLE_DOOR_FOLDING', None: 'NOTDEFINED'}
    doors = iter(sorted(f.by_type('IfcDoor'), key=lambda el: el.id()))
    for lv in b['levels']:
        o_ = lv['outline']
        lines = [(o_[i], o_[(i + 1) % len(o_)]) for i in range(len(o_))] + [w[:2] for w in lv.get('walls') or []]
        for o in lv.get('openings') or []:
            if o.get('kind') != 'door' and 'sill' in o:
                continue
            el = next(doors)
            op, m = ue.get_type(el).OperationType, up.get_local_placement(el.ObjectPlacement)
            assert el.Tag == o.get('tag') and (op == ops[o.get('door')] if o.get('door') != 'single' else op.startswith('SINGLE_SWING')), (o, op)
            if o.get('opens'):
                a, z = np.array(lines[o['wall']], float)
                bow = next((c['bow'] for c in lv.get('curves') or [] if c['wall'] == o['wall']), 0)
                at = o['at']
                if bow:  # the straight line between its two jambs, found by walking along the curve
                    way = along(a, z, bow)
                    a, z = way(at), way(at + o['width'])
                    at = (math.dist(a, z) - o['width']) / 2
                u = (z - a) / np.linalg.norm(z - a)
                left = np.array([-u[1], u[0]])
                assert np.allclose(m[:2, 1], left if o['opens'] == 'left' else -left), (o, m)
                if o['door'] == 'single':
                    hinge = (m @ [0 if op.endswith('LEFT') else o['width'], 0, 0, 1])[:2]
                    assert abs((hinge - a) @ u - (at + (0 if o['hinge'] == 'start' else o['width']))) < 1e-6, (o, op, hinge)

    # north: a direction in the plan, clockwise from up the sheet
    a = np.radians(b.get('north', 0))
    north = f.by_type('IfcGeometricRepresentationContext', include_subtypes=False)[0].TrueNorth
    assert np.allclose(north.DirectionRatios if north else (0, 1), (np.sin(a), np.cos(a))), north

    # who accepted these numbers goes with the building
    named = ue.get_psets(f.by_type('IfcBuilding')[0]).get('ModelShop_Acceptance', {})
    assert (named.get('AcceptedBy'), named.get('Version')) == ((b['accepted']['by'], b['accepted']['version']) if b.get('accepted') else (None, None)), named

    # every part of a reading says where it was read: how, how surely, and the place on the sheet
    if 'source' in b:
        for el in f.by_type('IfcWallStandardCase') + f.by_type('IfcDoor') + f.by_type('IfcWindow'):
            p = ue.get_psets(el)['ModelShop_Source']
            lv = next(lv for lv in b['levels'] if lv['name'] == ue.get_container(el).Name)
            assert p['ReadFrom'].startswith('The drawing') and p['Confidence'] in ('Sure', 'To check') and p['Sheet'] == lv['sheet']['name'] and p['DrawingSHA256'] == b['source']['file'], p
            if not el.is_a('IfcWallStandardCase'):
                (x0, y0, _), (x1, y1, _) = box(el)
                mm = [lv['sheet']['paper']['at'][0] + (x0 + x1) / 2 * lv['sheet']['paper']['scale'], lv['sheet']['paper']['at'][1] - (y0 + y1) / 2 * lv['sheet']['paper']['scale']]
                assert all(abs(float(v) - m) < 4 for v, m in zip([w for w in p['PlaceOnPaper'].split() if w.isdigit()], mm)), (p, mm)
    else:
        assert not any('ModelShop_Source' in ue.get_psets(el) for el in f.by_type('IfcWallStandardCase'))

    # every floor and roof outline closed: it ends where it starts, or Revit warns about each one
    for el in f.by_type('IfcSlab'):
        for item in el.Representation.Representations[0].Items:
            if item.is_a('IfcFacetedBrep'):  # a roof's slope: roof_of has looked at it
                continue
            pts = item.SweptArea.OuterCurve.Points
            assert pts[0].Coordinates == pts[-1].Coordinates, el.Name

    # one grid, hung on the building (Revit runs it through every floor; one per storey made repeats named A),
    # each line at its x or y in world coordinates
    grids = b.get('grids') or []
    tags = []
    if any('x' in g for g in grids) and any('y' in g for g in grids):
        want = {g['name']: g for g in grids}
        tags = sorted(want)
        found = f.by_type('IfcGrid')
        assert len(found) == 1 and found[0].ContainedInStructure[0].RelatingStructure.is_a('IfcBuilding'), found
        m = up.get_local_placement(found[0].ObjectPlacement)
        axes = list(found[0].UAxes) + list(found[0].VAxes)
        assert sorted(a.AxisTag for a in axes) == tags, axes
        for a in axes:
            ends = [m @ np.array([*p.Coordinates[:2], 0, 1]) for p in a.AxisCurve.Points]
            g = want[a.AxisTag]
            axis = 0 if 'x' in g else 1
            assert all(abs(e[axis] - g['x' if axis == 0 else 'y']) < 1e-6 for e in ends), (a.AxisTag, ends)
    else:
        assert not f.by_type('IfcGridAxis')
    print(f"ok  {b['name']}: {len(b['levels'])} storey(s), {walls} walls in {len(f.by_type('IfcWallType'))} type(s), {len(fills)} doors and windows, {rooms} room(s), {len(tags)} grid lines, {more} stairs, fittings and parapets, "
          f"{(hi - lo)[0]:.2f} x {(hi - lo)[1]:.2f} m, {lo[2]:+.2f} to {hi[2]:+.2f} m")


# a building with everything, and each kind of part left out in turn: it goes, the rest stays, and the walls, doors and windows do not change
full = {**house, 'name': 'House with everything', 'parapet': 0.6, 'balustrade': 0.5, 'site': [{'level': 0}, {'level': -1.2, 'outline': [[10, 0], [14, 0], [14, 4], [10, 4]]}], 'colors': {'outside': 'rgb(200, 100, 50)'},
        'levels': [{**house['levels'][0], 'fixtures': [{'kind': 'stair', 'at': [4, 3], 'size': [1, 3], 'rot': 90, 'to': 1.5}, {'kind': 'landing', 'at': [2, 3], 'size': [1, 1], 'h': 1.5}, {'kind': 'desk', 'at': [7, 5], 'size': [1.4, 0.7], 'rot': 30},
                                                       {'kind': 'wc', 'at': [1, 1], 'size': [0.4, 0.7]}, {'kind': 'planter', 'at': [8, 1], 'size': [0.5, 0.5]}]}] + house['levels'][1:]}


def count(f):
    return {c: len(f.by_type(c)) for c in (*EXTRA, 'IfcSlab')} | {'parapet': sum(w.Name.startswith('Parapet') for w in f.by_type('IfcWall')), 'ground': int(bool(f.by_type('IfcSite')[0].Representation))}


def kept(f):  # what a Revit user builds on: each wall, door and window by its place and size
    return sorted((el.is_a(), el.Name, *np.round(np.concatenate(box(el)), 6)) for c in ('IfcWallStandardCase', 'IfcDoor', 'IfcWindow') for el in f.by_type(c))


if not sys.argv[1:]:
    everything = to_ifc.build(given(full))
    whole, frame = count(everything), kept(everything)
    assert all(whole.values()), whole
    for part, gone in {'stairs': ('IfcStair', 'IfcStairFlight'), 'furniture': ('IfcFlowTerminal', 'IfcFurnishingElement'), 'parapet': ('IfcRailing', 'parapet'), 'site': ('ground',), 'colours': ('IfcSurfaceStyle',)}.items():
        f = to_ifc.build(given(full, [part]))
        got = count(f)
        assert got.pop('IfcSlab') == whole['IfcSlab'] - (part == 'stairs') and got == {k: v for k, v in {**whole, **dict.fromkeys(gone, 0), **({'IfcSurfaceStyle': got['IfcSurfaceStyle']} if part != 'colours' else {})}.items() if k != 'IfcSlab'}, (part, got)
        assert kept(f) == frame, part
    print(f'ok  stairs, furniture, parapet, ground and colours can each be left out ({whole}); walls, doors and windows stay the same to the micrometre')

for b in [json.load(open(p)) for p in sys.argv[1:]] or samples + [round_, mixed, basement, ring, full, json.loads((ROOT / 'public/samples/clinic.json').read_text()), json.loads((ROOT / 'public/samples/clinic-drawing/building.json').read_text())]:  # or the buildings named on the command line
    check(b)
