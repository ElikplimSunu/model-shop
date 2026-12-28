# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ifcopenshell==0.9.0.post1", "numpy==2.5.5", "pytest==9.2.0"]
# ///
"""Checks tools/to_ifc.py on the app's four samples, the demo clinic, the clinic as read back from its drawing, and harder buildings (mixed wall thickness, grids,
a basement below ground, a room inside a room, curved walls under a parapet). Free, no network once uv has the packages. From the project folder:

    uv run --quiet tools/check_ifc.py [building.json ...]   # no files: the built-in ones

Each building is written twice, as IFC2X3 and as IFC4's Reference View. Each file must pass IfcOpenShell's validator with that version's own rules (pytest runs them), and read back as 3D:
the outside size and height match the numbers, each storey's walls stand on its floor, each wall has its own
thickness in its type, every door and window sits inside its own hole, every slab outline is closed, and the
grid is written once, on the building, with every line named and in place. Each room is part of its storey, carries its
number and name, and its solid's own volume gives back the area written on it. The IFC4 file must also keep to what buildingSMART's own definition of the
Reference View names (the .mvdxml file that comes with IfcOpenShell), with walls as big as the numbers less their doors and windows. This is not their validation service. Needs pnpm install: rooms come from lib/rooms.ts.
"""
import json
import math
import subprocess
import sys
import tempfile
import traceback
import xml.etree.ElementTree as ET
from concurrent.futures import ProcessPoolExecutor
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

# holes that touch each other, the floor, the ceiling and both, in a straight wall and in a curved one
holes = lambda w: [{'wall': w, 'at': a, 'width': z - a, 'height': up_, **({'kind': 'door'} if sill is None else {'sill': sill})} for a, z, sill, up_ in
                   ((0.2, 1, None, 2.1), (1, 2, 1, 1.1), (2.5, 3.5, None, 3), (4, 5, 0.5, 0.5), (5, 6, 1, 0.5), (6.2, 7, 1, 2))]
riddled = {**bungalow, 'name': 'Bungalow full of holes', 'levels': [{**bungalow['levels'][0], 'height': 3, 'walls': [], 'rooms': [], 'openings': holes(0) + holes(1), 'curves': [{'wall': 1, 'bow': -0.5}]}]}

settings = ifcopenshell.geom.settings()
settings.set('use-world-coords', True)


def land_of(f):
    """What the ground round the building is in the file: the site's own shape, or in IFC4 a piece of land on the site."""
    return next(iter(f.by_type('IfcGeographicElement')), None) if f.schema == 'IFC4' else next((s for s in f.by_type('IfcSite') if s.Representation), None)


def box(el):
    v = np.array(ifcopenshell.geom.create_shape(settings, el).geometry.verts).reshape(-1, 3)
    return v.min(0), v.max(0)


def walls_of(f):
    """The storeys' own walls: IFC4's Reference View has no wall class of its own for them, so by name."""
    return [w for w in f.by_type('IfcWall') if w.Name.startswith(('Exterior', 'Interior'))]


VIEW = ET.parse(Path(ifcopenshell.__file__).parent / 'mvd/mvd_examples/officials/ReferenceView_V1-2.mvdxml').getroot()
NAMED = {el.get(k) for el in VIEW.iter() for k in ('EntityName', 'applicableRootEntity') if el.get(k)}
ABSTRACT = {'IfcRoot', 'IfcObject', 'IfcObjectDefinition', 'IfcProduct', 'IfcElement', 'IfcTypeObject', 'IfcProperty', 'IfcProfileDef', 'IfcSolidModel', 'IfcSweptAreaSolid'}  # named there only to say what all their kinds share


def in_view(f):
    """Nothing in the file that the Reference View does not name, every shape under one of its headings, and no hole left for the reader to cut."""
    schema = ifcopenshell.ifcopenshell_wrapper.schema_by_name('IFC4')
    for kind in {el.is_a() for el in f}:
        up_, line = schema.declaration_by_name(kind), []
        while up_:
            line.append(up_.name())
            up_ = up_.supertype()
        assert set(line) & (NAMED - ABSTRACT), f'{kind} is not in the Reference View'
    assert f.schema == 'IFC4' and f.header.file_description.description == ('ViewDefinition [ReferenceView_V1.2]',)
    for r in f.by_type('IfcShapeRepresentation'):
        assert (r.RepresentationIdentifier, r.RepresentationType) in {('Body', 'SweptSolid'), ('Body', 'Tessellation'), ('Body', 'MappedRepresentation'), ('Reference', 'SweptSolid'), ('FootPrint', 'GeometricCurveSet')} and r.ContextOfItems.ContextIdentifier == r.RepresentationIdentifier, r
    for s in f.by_type('IfcExtrudedAreaSolid'):
        assert all(c.is_a('IfcIndexedPolyCurve') for c in [s.SweptArea.OuterCurve, *getattr(s.SweptArea, 'InnerCurves', ())]), s
    for c in f.by_type('IfcIndexedPolyCurve'):
        assert len(set(c.Points.CoordList)) == len(c.Points.CoordList), c
    for o in f.by_type('IfcOpeningElement'):
        assert [r.RepresentationIdentifier for r in o.Representation.Representations] == ['Reference'], o


def cut_walls(b, f):
    """Each wall's own solid is the wall less its doors and windows, worked out here by counting: no overlap, nothing left over."""
    fine = ifcopenshell.geom.settings()
    fine.set('mesher-linear-deflection', 1e-5), fine.set('mesher-angular-deflection', 0.02)
    ws = iter(sorted(walls_of(f), key=lambda el: el.id()))  # as written: storey by storey, wall by wall
    for lv in b['levels']:
        o_ = lv['outline']
        thick = (lv.get('sides') or [b['wallThickness']] * len(o_)) + [w[2] if len(w) > 2 else b['wallThickness'] for w in lv.get('walls') or []]
        lines = [(o_[i], o_[(i + 1) % len(o_)]) for i in range(len(o_))] + [w[:2] for w in lv.get('walls') or []]
        bows = {c['wall']: c['bow'] for c in lv.get('curves') or []}
        for i, ((a, z), t) in enumerate(zip(lines, thick)):
            el, half, bow = next(ws), math.dist(a, z) / 2, abs(bows.get(i, 0))
            rad = (half ** 2 + bow ** 2) / 2 / bow if bow else 0
            length = 4 * rad * math.atan2(bow, half) if bow else 2 * half
            area = length * lv['height'] * t
            for o in [o for o in lv.get('openings') or [] if o['wall'] == i]:
                sill = 0 if o.get('kind') == 'door' or 'sill' not in o else o['sill']
                w, up_ = o['width'], min(sill + o['height'], lv['height']) - sill
                if bow:  # a flat door in a curved wall: what lies between its two straight sides, from the inner face to the outer one
                    c = w / 2
                    under = lambda q: c * math.sqrt(q * q - c * c) + q * q * math.asin(c / q)
                    area -= (under(rad + t / 2) - under(rad - t / 2)) * up_
                else:
                    area -= w * up_ * t
            for again in (True, False):  # as it is, and as a reader has it who cuts the holes once more
                fine.set('disable-opening-subtractions', again)
                got = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(fine, el).geometry)
                assert abs(got - area) < (1e-4 * area if bow else 1e-6), (el.Name, got, area)
            q = ue.get_psets(el, qtos_only=True)['Qto_WallBaseQuantities']
            assert abs(q['Width'] - t) < 1e-9 and abs(q['Length'] - length) < 1e-5 and q['Height'] == lv['height'], (el.Name, q)


CLASS = {'stair': 'IfcStairFlight', 'landing': 'IfcSlab', 'wc': 'IfcFlowTerminal', 'basin': 'IfcFlowTerminal', 'sink': 'IfcFlowTerminal'}  # everything else is furniture
EXTRA = ('IfcStair', 'IfcStairFlight', 'IfcFlowTerminal', 'IfcFurnishingElement', 'IfcRailing', 'IfcSurfaceStyle')


def given(b, without=()):
    return node(f"import {{ forIfc }} from './lib/ifc.ts'; import {{ readFileSync }} from 'node:fs'; const b = JSON.parse(readFileSync(0, 'utf8')); console.log(JSON.stringify(forIfc(b, {json.dumps(list(without))}, null, b.shapes ?? {{}})))", b)


FOUR = {'IfcFlowTerminal': 'IfcSanitaryTerminal', 'IfcFurnishingElement': 'IfcFurniture'}  # IFC4's nearer names


def by_the_rules(f):
    """What buildingSMART's own rules found wrong in our files once (README, "Checks"), so that it does not come back. Their names are in brackets."""
    for c in f.by_type('IfcPolyline'):  # [GEM111]
        pts = c.Points
        assert all(math.dist(p.Coordinates, q.Coordinates) > 1e-5 for p, q in zip(pts, pts[1:])), c
        assert pts[0] == pts[-1] or math.dist(pts[0].Coordinates, pts[-1].Coordinates) > 1e-5, (c, 'ends in a copy of its first corner')
    for face in f.by_type('IfcPolyLoop'):  # [GEM111]
        pts = [p.Coordinates for p in face.Polygon]
        assert all(math.dist(p, pts[i - 1]) > 1e-5 for i, p in enumerate(pts)), face
    if f.schema != 'IFC4':
        return
    for faces in f.by_type('IfcPolygonalFaceSet'):
        pts = faces.Coordinates.CoordList
        assert all(math.dist(pts[i - 1], pts[face.CoordIndex[k - 1] - 1]) > 1e-5 for face in faces.Faces for k, i in enumerate(face.CoordIndex)), faces
    for c in f.by_type('IfcIndexedPolyCurve'):
        pts = c.Points.CoordList
        for s in c.Segments or ():
            at = [np.array(pts[i - 1]) for i in s[0]]
            assert all(math.dist(p, q) > 1e-5 for p, q in zip(at, at[1:])), (c, s)  # [GEM111]
            if s.is_a('IfcArcIndex'):  # [GEM113]
                (x0, y0), (x1, y1) = at[2] - at[0], at[1] - at[0]
                assert abs(x0 * y1 - y0 * x1) / math.hypot(x0, y0) > 1e-5, (c, s, 'an arc that is a straight line')
    for el in f.by_type('IfcElement'):  # a kind is said once, by the type if there is one [OJT001, BLT001]
        type_, own = ue.get_type(el), getattr(el, 'PredefinedType', None)
        assert not own or not type_ or type_.PredefinedType == 'NOTDEFINED', (el, type_)
    assert not [w for w in f.by_type('IfcWallType') if w.PredefinedType == 'STANDARD']  # [IFC102]
    assert all(q.MethodOfMeasurement == 'BaseQuantities' for q in f.by_type('IfcElementQuantity')), 'QTY001'


def extras(b, f):
    """Stairs, furniture, parapet, ground and colours: how many, of which class, and each one's place and size, worked out here from the numbers."""
    floor, n, four, shared = b.get('base', 0), 0, f.schema == 'IFC4', {}
    for storey, lv in zip(f.by_type('IfcBuildingStorey'), b['levels']):
        for i, t in enumerate(lv['things']):
            c, s = math.cos(math.radians(t['rot'])), math.sin(math.radians(t['rot']))
            pts = np.array([(t['at'][0] + x * c - y * s, t['at'][1] + x * s + y * c, floor + z) for x0, x1, y0, y1, z0, z1, _ in t['parts'] for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)])
            name = f"{t['name']} {i + 1}"
            kind = CLASS.get(t['kind'], 'IfcFurnishingElement')
            el, = [e for e in ue.get_decomposition(storey) if e.is_a(FOUR.get(kind, kind) if four else kind) and e.Name.removesuffix(', flight') == name]
            a, z = box(el)
            assert np.allclose(a, pts.min(0), atol=1e-6) and np.allclose(z, pts.max(0), atol=1e-6), (el.Name, a, z, pts.min(0), pts.max(0))
            assert ue.get_materials(el), el.Name
            if t.get('shape'):  # its own shape, and the same one wherever it stands in that size
                item, = el.Representation.Representations[0].Items
                body, = item.MappingSource.MappedRepresentation.Items
                assert len(body.CoordIndex if four else body.FbsmFaces[0].CfsFaces) == len(b['shapes'][t['shape']]['faces']) and shared.setdefault((t['shape'], t['wide']), item.MappingSource) == item.MappingSource, el
                assert [m.Name for m in ue.get_materials(el)] == ['Not stated'], el
                if b['look']:
                    paint_ = body.StyledByItem[0].Styles[0]
                    paint_ = (paint_.Styles[0] if paint_.is_a('IfcPresentationStyleAssignment') else paint_).Styles[0].SurfaceColour
                    assert np.allclose([paint_.Red, paint_.Green, paint_.Blue], b['shapes'][t['shape']]['colour']), paint_
            if t['kind'] == 'stair':
                said = ue.get_psets(el)['Pset_StairFlightCommon'] if four else el.get_info()
                assert (steps := said['NumberOfRiser']) == len(t['parts']) and el.Decomposes[0].RelatingObject.is_a('IfcStair') and abs(said['RiserHeight'] * steps - (pts[:, 2].max() - pts[:, 2].min())) < 1e-6, el
            n += 1
        floor += lv['height'] + b.get('slab', 0.2)
    round_roof = [w for w in f.by_type('IfcWall') if w.Name.startswith('Parapet')]
    assert len(round_roof) == (len(b['levels'][-1]['outline']) if b['parapet'] else 0)
    for w in round_roof:
        a, z = box(w)
        assert abs(a[2] - floor) < 1e-6 and abs(z[2] - floor - b['parapet']) < 1e-6 and w.ContainedInStructure[0].RelatingStructure.Name == b['levels'][-1]['name'], w
    assert len(f.by_type('IfcRailing')) == (len(round_roof) if b.get('balustrade') else 0)
    land = land_of(f)
    assert bool(land) == bool(b['ground'])
    if b['ground']:
        a, z = box(land)
        ys = [g['y'] for g in b['ground']]
        assert abs(a[2] - min(ys) + 0.1) < 1e-6 and abs(z[2] - max(ys)) < 1e-6, (a, z, ys)
        plan = lambda pts: abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]))) / 2
        want = sum(plan(g['outline']) - sum(plan(h) for h in g['holes']) for g in b['ground'])
        got = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(settings, land).geometry) / 0.1
        assert abs(got - want) < 1e-3 * want, (got, want)
    if b['look']:
        shown = lambda el: {tuple(round(v, 4) for v in (m.diffuse.r(), m.diffuse.g(), m.diffuse.b())) for m in ifcopenshell.geom.create_shape(settings, el).geometry.materials}
        for el, names in [(walls_of(f)[0], ['outside'])] + [(w, ['frame', 'glass']) for w in f.by_type('IfcWindow')[:1]] + [(d, ['wood']) for d in f.by_type('IfcDoor')[:1]]:
            assert shown(el) == {tuple(b['look'][k]) for k in names}, (el.Name, shown(el), names)
        if not four:  # Revit colours the walls by their material
            inner = any(lv.get('walls') for lv in b['levels'])
            assert inner == any(m.Name == 'Masonry, interior' for m in f.by_type('IfcMaterial'))  # nothing in the file that no wall uses
            for name, k in (('Masonry', 'outside'), ('Masonry, interior', 'inside'))[:1 + inner]:
                material, = [m for m in f.by_type('IfcMaterial') if m.Name == name]
                style = material.HasRepresentation[0].Representations[0].Items[0].Styles[0].Styles[0]
                assert np.allclose(tuple(style.Styles[0].SurfaceColour)[1:], b['look'][k], atol=1e-4), (name, style)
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
    """A pitched roof: its slopes under one IfcRoof, up to the ridge, each as big as the numbers say, and walls from the ceiling up to it."""
    r, roof = b['roof'], f.by_type('IfcRoof')[0]
    slopes = roof.IsDecomposedBy[0].RelatedObjects
    boxes = [box(s) for s in slopes]
    assert len(slopes) == (len(b['levels'][-1]['outline']) if r.get('hip') else 4 if r.get('wings') else 2) and (roof.PredefinedType if f.schema == 'IFC4' else roof.ShapeType) == ('HIP_ROOF' if r.get('hip') else 'GABLE_ROOF') and abs(max(z[2] for _, z in boxes) - r['ridge']) < 1e-6, boxes
    for s, want in zip(sorted(slopes, key=lambda s: int(s.Name.split()[-1])), b['pitched']['slopes']):
        x, y = np.array(want['outline']).T
        got = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(settings, s).geometry)
        assert abs(got - abs(x @ np.roll(y, -1) - y @ np.roll(x, -1)) / 2 * 0.2) < 1e-6, (s.Name, got)
    gables = [w for w in f.by_type('IfcWall') if w.Name.startswith('Wall under the roof' if r.get('hip') else 'Gable')]
    assert gables and all(abs(box(w)[0][2] - ceiling) < 1e-6 and box(w)[1][2] < r['ridge'] for w in gables)
    assert abs(box(f.by_type('IfcCovering')[0])[0][2] - ceiling) < 1e-6


def check(b, version='IFC2X3'):
    b, four = given(b), version == 'IFC4'
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / 'b.ifc'
        to_ifc.build(b, version).write(str(path))
        rules = subprocess.run([sys.executable, '-m', 'ifcopenshell.validate', '--rules', str(path)], capture_output=True, text=True)
        assert '0 error(s) found' in rules.stdout + rules.stderr, rules.stdout + rules.stderr
        f = ifcopenshell.open(str(path))
    by_the_rules(f)
    more = extras(b, f)
    if four:
        in_view(f)
        cut_walls(b, f)

    t0, slab, base = b['wallThickness'], b.get('slab', 0.2), b.get('base', 0)
    # outside size and height, from every wall and slab
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    for el in walls_of(f) + [s for s in f.by_type('IfcSlab') if not s.Name.startswith('Roof slope')]:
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
        own = sorted((el for el in ue.get_decomposition(storey) if el in walls_of(f)), key=lambda el: int(el.Name.split()[-1]))  # wall N is the spec's wall N - 1
        thick = (lv.get('sides') or [t0] * len(lv['outline'])) + [w[2] if len(w) > 2 else t0 for w in lv.get('walls') or []]
        assert len(own) == len(thick)
        for i, (el, t) in enumerate(zip(own, thick)):
            a, z = box(el)
            assert abs(a[2] - floor) < 1e-6 and abs(z[2] - floor - lv['height']) < 1e-6, (el.Name, a[2], z[2], floor)
            layers = ue.get_material(el)
            assert four or abs(layers.ForLayerSet.MaterialLayers[0].LayerThickness - t) < 1e-9 and abs(layers.OffsetFromReferenceLine + t / 2) < 1e-9, el.Name
            assert ue.get_type(el).Name == f"{'Exterior' if i < len(lv['outline']) else 'Interior'} wall {round(t * 1000)} mm"
        for c in lv.get('curves') or []:
            four or bent_wall(own[c['wall']], c['bow'], thick[c['wall']], lv, c['wall'])
        walls += len(own)
        floor += lv['height'] + slab

    # rooms: part of their storey, named, standing on its floor, and as big as they say (volume over height, holes and all)
    floor, rooms, dressed = base, 0, 0
    for storey, lv in zip(f.by_type('IfcBuildingStorey'), b['levels']):
        own = sorted((el for rel in storey.IsDecomposedBy for el in rel.RelatedObjects if el.is_a('IfcSpace')), key=lambda el: el.id())  # a relation keeps no order
        assert len(own) == len(lv['spaces']) > 0, (lv['name'], len(own))
        for i, (el, s) in enumerate(zip(own, lv['spaces'])):
            assert (el.Name, el.LongName) == (s['number'] or s['name'] or f'Room {i + 1}', s['name']), el
            a, z = box(el)
            assert abs(a[2] - floor) < 1e-6 and abs(z[2] - floor - lv['height']) < 1e-6, (el.Name, a[2], z[2])
            volume = ifcopenshell.util.shape.get_volume(ifcopenshell.geom.create_shape(settings, el).geometry)
            area = ue.get_psets(el, qtos_only=True)['Qto_SpaceBaseQuantities' if four else 'BaseQuantities']['NetFloorArea']
            assert abs(volume / lv['height'] - area) < 1e-4 and abs(area - s['area']) < 1e-5, (el.Name, volume / lv['height'], area, s['area'])
            said = {k: v for k, v in ue.get_psets(el, psets_only=True).get('Pset_SpaceCoveringRequirements' if four else 'Pset_SpaceCommon', {}).items() if k.endswith('Covering')}
            dressed += len(said)
            assert said == {f'{k.capitalize()}Covering': v for k, v in (s.get('finishes') or {}).items()}, (el.Name, said)  # what was chosen for its surfaces, and nothing that is assumed
        rooms += len(own)
        floor += lv['height'] + slab
    assert bool(dressed) == bool(b.get('finishes')), dressed

    # every door and window inside its own hole (by GlobalId: names repeat)
    fills = f.by_type('IfcDoor') + f.by_type('IfcWindow')
    assert len(fills) == sum(len(lv.get('openings') or []) for lv in b['levels'])
    for el in fills:
        (a0, a1), (h0, h1) = box(el), box(el.FillsVoids[0].RelatingOpeningElement)
        proud = np.array([0.05, 0.05, 0]) if four else 0  # the hole is as deep as the wall there, and a frame stands 7 mm out of a thin one
        assert np.all(a0 >= h0 - proud - 1e-6) and np.all(a1 <= h1 + proud + 1e-6), el.GlobalId
        assert not four or el.is_a('IfcWindow') or (el.OperationType, el.PredefinedType) == (None, None) and ue.get_type(el).PredefinedType == 'DOOR', el  # the type says it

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
        for el in [*walls_of(f), *f.by_type('IfcDoor'), *f.by_type('IfcWindow')]:
            p = ue.get_psets(el)['ModelShop_Source']
            lv = next(lv for lv in b['levels'] if lv['name'] == ue.get_container(el).Name)
            assert p['ReadFrom'].startswith('The drawing') and p['Confidence'] in ('Sure', 'To check') and p['Sheet'] == lv['sheet']['name'] and p['DrawingSHA256'] == b['source']['file'], p
            if not el.is_a('IfcWall'):
                (x0, y0, _), (x1, y1, _) = box(el)
                mm = [lv['sheet']['paper']['at'][0] + (x0 + x1) / 2 * lv['sheet']['paper']['scale'], lv['sheet']['paper']['at'][1] - (y0 + y1) / 2 * lv['sheet']['paper']['scale']]
                assert all(abs(float(v) - m) < 4 for v, m in zip([w for w in p['PlaceOnPaper'].split() if w.isdigit()], mm)), (p, mm)
    else:
        assert not any('ModelShop_Source' in ue.get_psets(el) for el in walls_of(f))

    # every floor and roof outline closed: it ends where it starts, or Revit warns about each one
    for el in f.by_type('IfcSlab'):
        for item in el.Representation.Representations[0].Items:
            if four or item.is_a('IfcFacetedBrep'):  # a roof's slope: roof_of has looked at it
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
            ends = [m @ np.array([*p[:2], 0, 1]) for p in (a.AxisCurve.Points.CoordList if four else [p.Coordinates for p in a.AxisCurve.Points])]
            g = want[a.AxisTag]
            axis = 0 if 'x' in g else 1
            assert all(abs(e[axis] - g['x' if axis == 0 else 'y']) < 1e-6 for e in ends), (a.AxisTag, ends)
    else:
        assert not f.by_type('IfcGridAxis')
    print(f"ok  {version} {b['name']}: {len(b['levels'])} storey(s), {walls} walls in {len(f.by_type('IfcWallType'))} type(s), {len(fills)} doors and windows, {rooms} room(s), {len(tags)} grid lines, {more} stairs, fittings and parapets, "
          f"{(hi - lo)[0]:.2f} x {(hi - lo)[1]:.2f} m, {lo[2]:+.2f} to {hi[2]:+.2f} m")


# a building with everything, and each kind of part left out in turn: it goes, the rest stays, and the walls, doors and windows do not change
full = {**house, 'name': 'House with everything', 'finishes': {'home': {'floor': 'oak', 'wall': 'blue'}, 'wet': {'ceiling': 'boards'}}, 'parapet': 0.6, 'balustrade': 0.5, 'site': [{'level': 0}, {'level': -1.2, 'outline': [[10, 0], [14, 0], [14, 4], [10, 4]]}], 'colors': {'outside': 'rgb(200, 100, 50)'},
        'levels': [{**house['levels'][0], 'fixtures': [{'kind': 'stair', 'at': [4, 3], 'size': [1, 3], 'rot': 90, 'to': 1.5}, {'kind': 'landing', 'at': [2, 3], 'size': [1, 1], 'h': 1.5}, {'kind': 'desk', 'at': [7, 5], 'size': [1.4, 0.7], 'rot': 30},
                                                       {'kind': 'wc', 'at': [1, 1], 'size': [0.4, 0.7]}, {'kind': 'planter', 'at': [8, 1], 'size': [0.5, 0.5]},
                                                       {'kind': 'bed', 'at': [8, 3], 'size': [0.95, 2.05], 'rot': 90}, {'kind': 'model', 'name': 'Reception desk, "oak"', 'file': '0' * 64, 'at': [5.5, 5], 'size': [1.2, 0.8], 'h': 1.1, 'rot': 15}]}] + house['levels'][1:]}

# models that somebody brought in, with their shapes: two alike, one of them on a desk, one twice as large, and one whose shape is not at hand
tent = {'points': [[-0.5, -0.4, 0], [0.5, -0.4, 0], [0.5, 0.4, 0], [-0.5, 0.4, 0], [0, -0.4, 0.6], [0, 0.4, 0.6]], 'faces': [[0, 2, 1], [0, 3, 2], [0, 1, 4], [2, 3, 5], [1, 2, 5], [1, 5, 4], [3, 0, 4], [3, 4, 5]], 'colour': [0.8, 0.5, 0.1]}
one = {'kind': 'model', 'name': 'Tent', 'file': 'a' * 64, 'size': [0.5, 0.4], 'h': 0.3}
own = {**house, 'name': 'House with models of its own', 'shapes': {'a' * 64: tent}, 'levels': house['levels'][:1] + [{**house['levels'][1], 'fixtures': [
    {'kind': 'desk', 'at': [7, 5], 'size': [1.4, 0.8]}, {**one, 'at': [7, 5], 'rot': 30, 'up': 0.75}, {**one, 'at': [5, 5]}, {**one, 'at': [5, 2], 'size': [1, 0.8], 'h': 0.6, 'rot': 200}, {**one, 'at': [7, 2], 'file': 'b' * 64}]}]}


def count(f):
    return {c: len(f.by_type(c)) for c in (*EXTRA, 'IfcSlab')} | {'parapet': sum(w.Name.startswith('Parapet') for w in f.by_type('IfcWall')), 'ground': int(bool(land_of(f)))}


def kept(f):  # what a Revit user builds on: each wall, door and window by its place and size
    return sorted((el.is_a(), el.Name, *np.round(np.concatenate(box(el)), 6)) for c in ('IfcWallStandardCase', 'IfcDoor', 'IfcWindow') for el in f.by_type(c))


def parts_left_out():
    everything = to_ifc.build(given(full))
    whole, frame = count(everything), kept(everything)
    assert all(whole.values()), whole
    for part, gone in {'stairs': ('IfcStair', 'IfcStairFlight'), 'furniture': ('IfcFlowTerminal', 'IfcFurnishingElement'), 'parapet': ('IfcRailing', 'parapet'), 'site': ('ground',), 'colours': ('IfcSurfaceStyle',)}.items():
        f = to_ifc.build(given(full, [part]))
        got = count(f)
        assert got.pop('IfcSlab') == whole['IfcSlab'] - (part == 'stairs') and got == {k: v for k, v in {**whole, **dict.fromkeys(gone, 0), **({'IfcSurfaceStyle': got['IfcSurfaceStyle']} if part != 'colours' else {})}.items() if k != 'IfcSlab'}, (part, got)
        assert kept(f) == frame, part
    print(f'ok  stairs, furniture, parapet, ground and colours can each be left out ({whole}); walls, doors and windows stay the same to the micrometre')


def told(what, *given_):
    """What went wrong, in words: an assertion that names an element cannot travel between processes."""
    try:
        what(*given_)
    except Exception:
        return traceback.format_exc()


def ours():
    return samples + [round_, riddled, mixed, basement, ring, full, own, json.loads((ROOT / 'public/samples/clinic.json').read_text()), json.loads((ROOT / 'public/samples/clinic-drawing/building.json').read_text())]


if __name__ == '__main__':
    if sys.argv[1:2] == ['--write']:  # only the files, for another checker (tools/check_rules.py)
        for i, b in enumerate(ours()):
            for version in ('IFC2X3', 'IFC4'):
                to_ifc.build(given(b), version).write(str(Path(sys.argv[2]) / f'{i:02}-{version}.ifc'))
        sys.exit()
    todo = [json.load(open(p)) for p in sys.argv[1:]] or ours()
    with ProcessPoolExecutor() as pool:  # each building by itself, as many at a time as there are processors
        jobs = [] if sys.argv[1:] else [pool.submit(told, parts_left_out)]
        jobs += [pool.submit(told, check, b, version) for b in todo for version in ('IFC2X3', 'IFC4')]
        for job in jobs:
            assert not job.result(), job.result()
