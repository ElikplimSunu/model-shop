# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ifcopenshell==0.9.0.post1", "numpy==2.5.5"]
# ///
"""A Model Shop building (the numbers of lib/building.ts, as JSON) to an IFC2X3 file that Revit can link or open, or to an IFC4 one.

    uv run --quiet tools/to_ifc.py building.json building.ifc [IFC4]

Keeps what a Revit user builds on: storeys at their floor levels, walls along their centrelines with their
thickness (one wall type per thickness), doors and windows filling holes in their walls, floor slabs, the flat
roof, the rooms with their areas, and the grid lines. The rooms come worked out, as each level's "spaces"
(lib/rooms.ts, withRooms: the app adds them before it calls this); a building without them gets none. IFC2X3, because Revit opens it as well as links it.
IFC4 is written as its Reference View, the kind made to be looked at, measured and checked against rather than built on: a wall there already has its
doors and windows cut out of it, says its thickness as a quantity rather than a layer, and every shape is one of the few plain kinds that view allows.
Stairs, furniture, the parapet, the ground and colours come the same way (lib/ifc.ts, forIfc), each only if it was asked for, and so do classification codes (lib/codes.ts).
"""
import json
import math
import sys

import numpy as np
import ifcopenshell
import ifcopenshell.api as api
import ifcopenshell.guid
import ifcopenshell.util.element

for _m in ('project', 'owner', 'root', 'unit', 'context', 'aggregate', 'geometry', 'material', 'spatial', 'type', 'pset', 'feature', 'grid', 'style'):
    __import__(f'ifcopenshell.api.{_m}')
import ifcopenshell.api.owner.settings as owner_settings


def place(x, y, z, th=0.0):
    """4x4 placement: origin at (x, y, z), local x turned th radians from plan x. Plan x and y are IFC x and y; z is up."""
    m = np.eye(4)
    m[:2, :2] = [[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]]
    m[:3, 3] = [x, y, z]
    return m


def bend(a, z, bow):
    """A curved wall in its own frame, x from its start to its end: its circle's middle and radius, how far round it goes, and which way it bends.
    `bow` is how far its middle stands to the left of that line, as in lib/building.ts."""
    side, h, half = (1 if bow > 0 else -1), abs(bow), math.dist(a, z) / 2
    r = (half * half + h * h) / (2 * h)
    return half, side * (h - r), r, 4 * math.atan2(h, half), side


def cut_rectangle(length, height, holes):
    """A wall seen from its side, 0 to `length` along and 0 to `height` up, less its holes (x0, x1, z0, z1): each part left as (outline, [holes in it]).
    A door takes a bite out of the bottom, a hole from floor to ceiling leaves two parts, and holes that touch become one."""
    xs, zs = (sorted({0.0, round(top, 6)} | {round(min(max(h[i + k], 0), top), 6) for h in holes for k in (0, 1)}) for i, top in ((0, length), (2, height)))
    full = {(i, j) for i in range(len(xs) - 1) for j in range(len(zs) - 1)
            if not any(h[0] < (xs[i] + xs[i + 1]) / 2 < h[1] and h[2] < (zs[j] + zs[j + 1]) / 2 < h[3] for h in holes)}
    after = {}  # the edges between wall and no wall, each with the wall on its left
    for i, j in full:
        for beside, p, q in (((i, j - 1), (i, j), (i + 1, j)), ((i + 1, j), (i + 1, j), (i + 1, j + 1)), ((i, j + 1), (i + 1, j + 1), (i, j + 1)), ((i - 1, j), (i, j + 1), (i, j))):
            if beside not in full:
                after.setdefault(p, []).append(q)
    rings, way = [], []
    while after:
        if not way:
            way = [next(iter(after))]
        ways = after[way[-1]]
        q = ways.pop()
        if not ways:
            del after[way[-1]]
        if q not in way:
            way.append(q)
            continue
        ring, way = way[way.index(q):], way[:way.index(q) + 1] if way[0] != q else []  # back where it has been: one ring is round
        turns = [q for p, q, r in zip(ring[-1:] + ring[:-1], ring, ring[1:] + ring[:1]) if (p[0] == q[0]) != (q[0] == r[0])]
        rings.append([(xs[i], zs[j]) for i, j in turns])
    area = lambda P: sum(a[0] * z[1] - z[0] * a[1] for a, z in zip(P, P[1:] + P[:1])) / 2
    inside = lambda p, P: sum((a[1] > p[1]) != (z[1] > p[1]) and a[0] > p[0] for a, z in zip(P, P[1:] + P[:1])) % 2 == 1  # every side runs level or plumb
    parts = [(P, []) for P in rings if area(P) > 0]
    for P in rings:
        if area(P) < 0:
            middle = ((min(p[0] for p in P) + 1e-4), (min(q[1] for q in P if q[0] == min(p[0] for p in P)) + 1e-4))  # just inside the hole's own lowest left corner
            next(own for outline, own in sorted(parts, key=lambda x: area(x[0])) if inside(middle, outline)).append(P)
    return parts


def build(b, schema='IFC2X3'):
    t0, slab, four = b['wallThickness'], b.get('slab', 0.2), schema == 'IFC4'
    f = api.project.create_file(version=schema)
    # IFC2X3 wants an owner on every element: a generic one, no personal details
    person = api.owner.add_person(f, identification='ModelShop', family_name='Model Shop', given_name='')
    org = api.owner.add_organisation(f, identification='ModelShop', name='Model Shop')
    user = api.owner.add_person_and_organisation(f, person=person, organisation=org)
    app = api.owner.add_application(f, application_developer=org, version='0.1', application_full_name='Model Shop', application_identifier='ModelShop')
    owner_settings.get_user = lambda _f: user
    owner_settings.get_application = lambda _f: app

    coded = {}  # code -> [its title, the elements that carry it]; written at the end, one reference for each code
    codes = b.get('codes') or {}

    def code(el, given):
        if given:
            coded.setdefault(given[0], [given[1], []])[1].append(el)

    project = api.root.create_entity(f, 'IfcProject', name=b.get('name') or 'Model Shop building')
    api.unit.assign_unit(f, units=[api.unit.add_si_unit(f, unit_type=u) for u in ('LENGTHUNIT', 'AREAUNIT', 'VOLUMEUNIT')])  # metres
    model = api.context.add_context(f, context_type='Model')
    if b.get('north'):  # degrees clockwise from up the plan
        a = math.radians(b['north'])
        model.TrueNorth = f.create_entity('IfcDirection', (math.sin(a), math.cos(a)))
    body = api.context.add_context(f, context_type='Model', context_identifier='Body', target_view='MODEL_VIEW', parent=model)
    other = lambda name, view: api.context.add_context(f, context_type='Model', context_identifier=name, target_view=view, parent=model)
    axis, reference, foot = (None, other('Reference', 'MODEL_VIEW'), other('FootPrint', 'PLAN_VIEW')) if four else (other('Axis', 'GRAPH_VIEW'), None, None)
    site = api.root.create_entity(f, 'IfcSite', name='Site')
    building = api.root.create_entity(f, 'IfcBuilding', name=b.get('name') or 'Building')
    api.aggregate.assign_object(f, products=[site], relating_object=project)
    api.aggregate.assign_object(f, products=[building], relating_object=site)
    for p in (site, building):
        api.geometry.edit_object_placement(f, product=p)

    # a wall type per thickness, for outside and inside walls, like Revit's wall types: the thickness lives in its material layer, for which the Reference View has no place
    masonry = api.material.add_material(f, name='Masonry')
    plaster = api.material.add_material(f, name='Masonry, interior') if any(lv.get('walls') for lv in b['levels']) else None
    types = {}

    def wall_type(t, ext):
        if (t, ext) not in types:
            name, material = f'{"Exterior" if ext else "Interior"} wall {round(t * 1000)} mm', masonry if ext else plaster
            types[t, ext] = made = api.root.create_entity(f, 'IfcWallType', name=name, predefined_type='NOTDEFINED' if four else 'STANDARD')  # what the wall is built of is not known, and IFC4 has given up the word STANDARD
            if four:
                api.material.assign_material(f, products=[made], material=material)
            else:
                layers = api.material.add_material_set(f, name=name, set_type='IfcMaterialLayerSet')
                api.material.edit_layer(f, layer=api.material.add_layer(f, layer_set=layers, material=material), attributes={'LayerThickness': t})
                api.material.assign_material(f, products=[made], type='IfcMaterialLayerSet', material=layers)
        return types[t, ext]

    # a door style per way of opening, which is where IFC2X3 keeps it and where Revit looks for it. IFC4 calls it a door type
    styles = {}

    def door_style(op):
        if op not in styles:
            styles[op] = api.root.create_entity(f, 'IfcDoorType' if four else 'IfcDoorStyle', predefined_type='DOOR' if four else None, name='Door, ' + ('way of opening not known' if op == 'NOTDEFINED' else op.replace('_', ' ').lower()))
            styles[op].OperationType, styles[op].ParameterTakesPrecedence = op, False
            if not four:
                styles[op].ConstructionType, styles[op].Sizeable = 'NOTDEFINED', False
        return styles[op]

    def pset(el, name, props):
        api.pset.edit_pset(f, pset=api.pset.add_pset(f, product=el, name=name), properties=props)

    def qto(el, name, sizes):
        q = api.pset.add_qto(f, product=el, name=name if four else 'BaseQuantities')
        api.pset.edit_qto(f, qto=q, properties={k: round(float(v), 6) for k, v in sizes.items()})
        return q

    def tidy(rep):  # the library's door frames can name a corner twice, which IFC4 programs are told to refuse
        for curve in {c.id(): c for c in f.traverse(rep) if c.is_a('IfcIndexedPolyCurve')}.values():
            pts = list(dict.fromkeys(curve.Points.CoordList))
            if len(pts) < len(curve.Points.CoordList):
                curve.Points.CoordList = pts
                curve.Segments = [f.create_entity('IfcLineIndex', (*range(1, len(pts) + 1), 1))]
        return rep

    # colours: one style per material of the 3D view, so a viewer shows the building as the app does
    look, painted = b.get('look') or {}, {}

    def colour(name):
        if name not in painted:
            painted[name] = api.style.add_style(f, name=f'Model Shop {name}')
            r, g, bl = look[name]
            api.style.add_surface_style(f, style=painted[name], ifc_class='IfcSurfaceStyleRendering', attributes={
                'SurfaceColour': {'Name': None, 'Red': r, 'Green': g, 'Blue': bl}, 'Transparency': 0.5 if name == 'glass' else 0.0, 'ReflectanceMethod': 'NOTDEFINED'})
        return painted[name]

    def paint(rep, *names):
        """Colour a body: one name for all of it, or one for each solid."""
        if look:
            api.style.assign_representation_styles(f, shape_representation=rep, styles=[colour(n) for n in (names if len(names) > 1 else names * len(rep.Items))])
        return rep

    if look and not four:  # Revit builds a wall it opens anew from the wall's type, in the colour of the type's material and not of the body
        for material, name in ((masonry, 'outside'), (plaster, 'inside')) if plaster else ((masonry, 'outside'),):
            api.style.assign_material_style(f, material=material, style=colour(name), context=body)

    def indexed(pts, *parts):
        """A line in the plan through the numbered points: IFC4's one curve for straight stretches (two numbers or more) and arcs (three: start, any point on it, end)."""
        return f.createIfcIndexedPolyCurve(f.createIfcCartesianPointList2D([[float(v) for v in p[:2]] for p in pts]), [f.create_entity(kind, at) for kind, at in parts], False)

    def line(pts):
        pts = [tuple(p[:2]) for p in pts]
        pts = [p for i, p in enumerate(pts) if math.dist(p, pts[i - 1]) > 1e-4]  # a corner that comes twice, or the first again at the end
        if four:
            return indexed(pts, ('IfcLineIndex', (*range(1, len(pts) + 1), 1)))
        return f.createIfcPolyline([f.createIfcCartesianPoint((float(p[0]), float(p[1]))) for p in [*pts, pts[0]]])

    along_z = lambda shape, z, depth: f.createIfcExtrudedAreaSolid(shape, f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0.0, 0.0, float(z)))), f.createIfcDirection((0.0, 0.0, 1.0)), float(depth))
    profile = lambda outline, holes=(): f.createIfcArbitraryProfileDefWithVoids('AREA', None, line(outline), [line(h) for h in holes]) if holes else f.createIfcArbitraryClosedProfileDef('AREA', None, line(outline))

    def solid(outline, z, depth, holes=()):
        return along_z(profile(outline, holes), z, depth)

    def arc(cx, cy, r, start, turn):  # from the angle `start`, by `turn` (below nothing: clockwise)
        at = lambda k: f.createIfcCartesianPoint((float(cx + r * math.cos(k)), float(cy + r * math.sin(k))))
        circle = f.createIfcCircle(f.createIfcAxis2Placement2D(f.createIfcCartesianPoint((float(cx), float(cy))), None), float(r))
        return f.createIfcTrimmedCurve(circle, [at(start)], [at(start + turn)], turn > 0, 'CARTESIAN')

    def bent(curve, half, z, depth, run=0.0):
        """A curved wall's body, or a strip of it, `half` to each side of its middle and `run` past each end, in the wall's own frame."""
        cx, cy, r, turn, side = curve
        if four:
            return sector(curve, half, z, depth, (-run / r,) * 2, (turn + run / r,) * 2)
        s, e = math.pi / 2 * side + side * (turn / 2 + run / r), -side * (turn + 2 * run / r)  # a bend to the left starts high on its circle and goes clockwise
        P = lambda q, k: f.createIfcCartesianPoint((float(cx + q * math.cos(k)), float(cy + q * math.sin(k))))
        parts = [arc(cx, cy, r + half, s, e), f.createIfcPolyline([P(r + half, s + e), P(r - half, s + e)]), arc(cx, cy, r - half, s + e, -e), f.createIfcPolyline([P(r - half, s), P(r + half, s)])]
        ring = f.createIfcCompositeCurve([f.createIfcCompositeCurveSegment('CONTINUOUS', True, p) for p in parts], False)
        return along_z(f.createIfcArbitraryClosedProfileDef('AREA', None, ring), z, depth)

    def sector(curve, half, z, depth, start, end):
        """A stretch of a curved wall in the Reference View's own terms. `start` and `end`: how far round it begins and ends, on its outer face and on its inner one."""
        cx, cy, r, turn, side = curve
        P = lambda q, k: (cx + q * math.cos(side * (math.pi / 2 + turn / 2 - k)), cy + q * math.sin(side * (math.pi / 2 + turn / 2 - k)))
        o, i = r + half, r - half
        pts = [P(o, start[0]), P(o, (start[0] + end[0]) / 2), P(o, end[0]), P(i, end[1]), P(i, (start[1] + end[1]) / 2), P(i, start[1])]
        return along_z(f.createIfcArbitraryClosedProfileDef('AREA', None, indexed(pts, ('IfcArcIndex', (1, 2, 3)), ('IfcLineIndex', (3, 4)), ('IfcArcIndex', (4, 5, 6)), ('IfcLineIndex', (6, 1)))), z, depth)

    def cut_wall(L, H, t, holes, curve):
        """A wall's body with its doors and windows already out of it, in its own frame, for the Reference View. A hole is (from, to, bottom, top) along the wall."""
        if not curve:  # seen from its side and as deep as the wall is thick
            across = lambda: f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0.0, t / 2, 0.0)), f.createIfcDirection((0.0, -1.0, 0.0)), f.createIfcDirection((1.0, 0.0, 0.0)))
            return [f.createIfcExtrudedAreaSolid(profile(*part), across(), f.createIfcDirection((0.0, 0.0, 1.0)), float(t)) for part in cut_rectangle(L, H, holes)]
        r, turn = curve[2], curve[3]
        cuts = {0.0: (0.0, 0.0), round(r * turn, 6): (turn, turn)}
        for s0, s1, *_ in holes:  # a door is flat, so its two sides are square to the line between them, not to the curve
            for s, way in ((s0, -1), (s1, 1)):
                cuts.setdefault(round(s, 6), tuple(min(max((s0 + s1) / 2 / r + way * math.asin((s1 - s0) / 2 / q), 0), turn) for q in (r + t / 2, r - t / 2)))
        at, items = sorted(cuts), []
        for s0, s1 in zip(at, at[1:]):
            z = 0.0
            for z0, z1 in [*sorted((h[2], h[3]) for h in holes if h[0] < (s0 + s1) / 2 < h[1]), (H, H)]:
                if z0 > z + 1e-6:
                    items.append(sector(curve, t / 2, z, min(z0, H) - z, cuts[s0], cuts[s1]))
                z = max(z, z1)
        return items

    def faceted(solid_, x=0.0, y=0.0, z=0.0):  # flat faces with their corners in plan x, y and height, as lib/building.ts works a pitched roof out
        if four:
            points = f.createIfcCartesianPointList3D([(float(p[0] - x), float(p[1] - y), float(p[2] - z)) for p in solid_['points']])
            return f.createIfcShapeRepresentation(body, 'Body', 'Tessellation', [f.createIfcPolygonalFaceSet(points, True, [f.createIfcIndexedPolygonalFace([i + 1 for i in face]) for face in solid_['faces']], None)])
        P = [f.createIfcCartesianPoint((float(p[0] - x), float(p[1] - y), float(p[2] - z))) for p in solid_['points']]
        shell = f.createIfcClosedShell([f.createIfcFace([f.createIfcFaceOuterBound(f.createIfcPolyLoop([P[i] for i in face]), True)]) for face in solid_['faces']])
        return f.createIfcShapeRepresentation(body, 'Body', 'Brep', [f.createIfcFacetedBrep(shell)])

    solids = lambda items: f.createIfcShapeRepresentation(body, 'Body', 'SweptSolid', items)
    modelled = {}  # a model that somebody brought in, once for each size it stands there in: all of them point to that

    def own_shape(key, wide):
        if (key, wide) not in modelled:
            s = b['shapes'][key]
            points = [tuple(float(v * wide) for v in p) for p in s['points']]
            if four:  # Revit's Open IFC drops an IfcTriangulatedFaceSet without a word, and takes this
                rep = f.createIfcShapeRepresentation(body, 'Body', 'Tessellation', [f.createIfcPolygonalFaceSet(f.createIfcCartesianPointList3D(points), False, [f.createIfcIndexedPolygonalFace([i + 1 for i in face]) for face in s['faces']], None)])
            else:  # not a solid: nobody has closed the shape of a chair in a photo
                P = [f.createIfcCartesianPoint(p) for p in points]
                faces = [f.createIfcFace([f.createIfcFaceOuterBound(f.createIfcPolyLoop([P[i] for i in face]), True)]) for face in s['faces']]
                rep = f.createIfcShapeRepresentation(body, 'Body', 'SurfaceModel', [f.createIfcFaceBasedSurfaceModel([f.createIfcConnectedFaceSet(faces)])])
            if look:
                look[f'model {len(modelled) + 1}'] = s['colour']
                paint(rep, f'model {len(modelled) + 1}')
            modelled[key, wide] = rep
        return api.geometry.map_representation(f, representation=modelled[key, wide])

    materials = {}

    def made_of(el, names):
        for n in names:
            materials.setdefault(n, None)
            materials[n] = materials[n] or api.material.add_material(f, name=n.capitalize())
        if len(names) == 1:
            api.material.assign_material(f, products=[el], material=materials[names[0]])
        elif four:
            some = api.material.add_material_set(f, set_type='IfcMaterialConstituentSet')
            for n in names:
                api.material.add_constituent(f, constituent_set=some, material=materials[n])
            api.material.assign_material(f, products=[el], type='IfcMaterialConstituentSet', material=some)
        else:
            some = api.material.add_material_set(f, set_type='IfcMaterialList')
            for n in names:
                api.material.add_list_item(f, material_list=some, material=materials[n])
            api.material.assign_material(f, products=[el], type='IfcMaterialList', material=some)

    if b.get('ground'):  # flat ground, 0.1 m thick below its level, with a hole where the building stands
        land = site
        if four:  # IFC4 has a name for the lie of the land itself, and wants a site without a shape
            land = api.root.create_entity(f, 'IfcGeographicElement', name='Ground', predefined_type='TERRAIN')
            api.spatial.assign_container(f, products=[land], relating_structure=site)
            api.geometry.edit_object_placement(f, product=land)
        api.geometry.assign_representation(f, product=land, representation=paint(solids([solid(g['outline'], g['y'] - 0.1, 0.1, g['holes']) for g in b['ground']]), 'ground'))

    src = b.get('source') or {}
    READ = {'lines': 'The drawing\'s lines, no AI', 'ai': 'An AI model', 'tag': 'Its tag alone, no AI', 'you': 'Put in by a person'}

    def trace(el, lv, mark, a, z):
        """Where a wall, door or window was read: how, how surely, the page and the place on the paper, the file and the app."""
        if not mark or not mark.get('from'):
            return
        s, props = lv.get('sheet'), {'ReadFrom': READ.get(mark['from'], mark['from']), 'Confidence': 'Checked by a person' if mark.get('checked') else 'Sure' if mark.get('sure') else 'To check', **({'Assumed': {'height': 'Height above the floor, and size upwards', 'sill': 'Height above the floor'}[mark['assumed']]} if mark.get('assumed') else {})}
        if s:
            x, y = ((a[i] + z[i]) / 2 for i in (0, 1))
            lean = math.radians(s['paper'].get('turn', 0))  # a plan drawn at an angle on its sheet
            x, y = x * math.cos(lean) - y * math.sin(lean), x * math.sin(lean) + y * math.cos(lean)
            props |= {'Page': s['page'], **({'Sheet': s['name']} if s.get('name') else {}),
                      'PlaceOnPaper': f"{s['paper']['at'][0] + x * s['paper']['scale']:.0f} mm from the left, {s['paper']['at'][1] - y * s['paper']['scale']:.0f} mm from the top"}
        if src:
            props |= {'DrawingSHA256': src['file'], 'ReadBy': f"Model Shop {src['app']}", 'ReadOn': src['read']}
        pset(el, 'ModelShop_Source', props)

    if ok := b.get('accepted'):  # the app passes it on only while the numbers are the ones that were accepted
        pset(building, 'ModelShop_Acceptance', {'AcceptedBy': ok['by'], 'AcceptedOn': ok['on'], 'Version': ok['version']})
    floor = b.get('base', 0)
    for li, lv in enumerate(b['levels']):
        storey = api.root.create_entity(f, 'IfcBuildingStorey', name=lv['name'])
        storey.Elevation = floor
        api.aggregate.assign_object(f, products=[storey], relating_object=building)
        api.geometry.edit_object_placement(f, product=storey, matrix=place(0, 0, floor))
        H = lv['height']

        def add(cls, name, rep, matrix, predefined=None):
            el = api.root.create_entity(f, cls, name=name, predefined_type=predefined)
            api.spatial.assign_container(f, products=[el], relating_structure=storey)
            api.geometry.edit_object_placement(f, product=el, matrix=matrix)
            if rep:
                api.geometry.assign_representation(f, product=el, representation=rep)
            return el

        outline = [tuple(p[:2]) for p in lv['outline']]
        edge = [tuple(p[:2]) for p in lv.get('slab') or lv['outline']]  # with the curved sides in short straight pieces, inside the walls
        code(add('IfcSlab', f'{lv["name"]} floor', paint(solids([solid(edge, 0, slab)]), 'slab'), place(0, 0, floor - slab), 'FLOOR'), codes.get('floor'))

        n = len(outline)
        walls = [(outline[i], outline[(i + 1) % n], True, (lv.get('sides') or [t0] * n)[i], (lv.get('sheet') or {}).get('outline')) for i in range(n)]
        walls += [(tuple(w[0]), tuple(w[1]), False, w[2] if len(w) > 2 else t0, w[3] if len(w) > 3 else None) for w in lv.get('walls') or []]
        holes = {}  # wall -> what its doors and windows take out of it
        for o in lv.get('openings') or []:
            sill = 0 if o.get('kind') == 'door' or 'sill' not in o else o['sill']
            holes.setdefault(o['wall'], []).append((o['at'], o['at'] + o['width'], sill, sill + o['height']))
        made, bows = [], {c['wall']: c['bow'] for c in lv.get('curves') or []}
        for wi, (a, z, ext, t, mark) in enumerate(walls):
            L, th = math.dist(a, z), math.atan2(z[1] - a[1], z[0] - a[0])
            curve = bend(a, z, bows[wi]) if bows.get(wi) else None
            w = api.root.create_entity(f, 'IfcWall' if four else 'IfcWallStandardCase', name=f'{"Exterior" if ext else "Interior"} wall {wi + 1}')
            api.spatial.assign_container(f, products=[w], relating_structure=storey)
            api.type.assign_type(f, related_objects=[w], relating_type=wall_type(t, ext))
            if not four:
                ifcopenshell.util.element.get_material(w).OffsetFromReferenceLine = -t / 2  # the layer centred on the axis, like the body
            api.geometry.edit_object_placement(f, product=w, matrix=place(a[0], a[1], floor, th))
            if four:
                shape = solids(cut_wall(L, H, t, holes.get(wi, []), curve))
                length = curve[2] * curve[3] if curve else L
                qto(w, 'Qto_WallBaseQuantities', {'Length': length, 'Width': t, 'Height': H, 'GrossFootprintArea': length * t, 'GrossVolume': length * t * H})
            else:  # Revit draws a wall along a line: the axis is the centreline, corner to corner, and the body is centred on it
                api.geometry.assign_representation(f, product=w, representation=api.geometry.add_axis_representation(f, context=axis, axis=((0.0, 0.0), (L, 0.0))) if not curve else
                                                 f.createIfcShapeRepresentation(axis, 'Axis', 'Curve2D', [arc(*curve[:3], curve[4] * (math.pi / 2 + curve[3] / 2), -curve[4] * curve[3])]))
                shape = solids([bent(curve, t / 2, 0, H)]) if curve else api.geometry.add_wall_representation(f, context=body, length=L, height=H, offset=-t / 2, thickness=t)
            if shape.Items:  # nothing is left of a wall that is all opening
                api.geometry.assign_representation(f, product=w, representation=paint(shape, 'outside' if ext else 'inside'))
            pset(w, 'Pset_WallCommon', {'IsExternal': ext})
            trace(w, lv, mark, a, z)
            code(w, codes.get('outside' if ext else 'inside'))
            made.append((w, th, a, ext, t, curve))

        for oi, o in enumerate(lv.get('openings') or []):
            w, th, a, ext, t, curve = made[o['wall']]
            at, deep = o['at'], t / 2 + (0 if four else 0.05)
            door = o.get('kind') == 'door' or 'sill' not in o
            sill = 0 if door else o['sill']
            if curve:  # a door or window in a curved wall is flat: it stands on the straight line from jamb to jamb
                cx, cy, r, turn, side = curve
                p, q = ((cx + r * math.cos(k), cy + r * math.sin(k)) for k in (side * (math.pi / 2 + turn / 2 - s / r) for s in (at, at + o['width'])))
                a, th = (a[0] + p[0] * math.cos(th) - p[1] * math.sin(th), a[1] + p[0] * math.sin(th) + p[1] * math.cos(th)), th + math.atan2(q[1] - p[1], q[0] - p[0])
                at, deep = (math.dist(p, q) - o['width']) / 2, deep + r * (1 - math.cos(o['width'] / r / 2))
            frame = place(a[0], a[1], floor, th)
            # the hole: a box through the whole wall, a little thicker so it cuts cleanly. In IFC4 it is there to be looked up, and as thick as the wall
            hole = api.root.create_entity(f, 'IfcOpeningElement', name=f'Opening {oi + 1}')
            api.geometry.edit_object_placement(f, product=hole, matrix=frame @ place(at, 0, sill))
            api.geometry.assign_representation(f, product=hole, representation=f.createIfcShapeRepresentation(reference, 'Reference', 'SweptSolid', [
                solid([(0, -deep), (o['width'], -deep), (o['width'], deep), (0, deep)], 0, o['height'])]) if four else api.geometry.add_wall_representation(
                f, context=body, length=o['width'], height=o['height'], offset=-deep, thickness=2 * deep))
            api.feature.add_feature(f, feature=hole, element=w)
            # the door or window that fills it, so it stays tied to its wall
            size = f'{round(o["width"] * 1000)} x {round(o["height"] * 1000)}'
            if door:
                # IFC looks at a door with its opening side away from you: hinges on the left are SINGLE_SWING_LEFT. One that opens to the
                # right of its wall is placed turned round, so its left is the wall's end
                turned = o.get('opens') == 'right'
                op = {'double': 'DOUBLE_DOOR_SINGLE_SWING', 'sliding': 'DOUBLE_DOOR_SLIDING', 'folding': 'DOUBLE_DOOR_FOLDING'}.get(o.get('door'), 'NOTDEFINED')
                if o.get('door') == 'single' and o.get('hinge') and o.get('opens'):
                    op = 'SINGLE_SWING_LEFT' if (o['hinge'] == 'start') != turned else 'SINGLE_SWING_RIGHT'
                rep = api.geometry.add_door_representation(f, context=body, overall_height=o['height'], overall_width=o['width'], operation_type=op if 'SWING' in op else 'DOUBLE_DOOR_SLIDING' if op == 'DOUBLE_DOOR_SLIDING' else 'SINGLE_SWING_LEFT',
                                                         lining_properties={'LiningDepth': t, 'LiningOffset': 0.0, 'CasingDepth': 0.0, 'CasingThickness': 0.0,
                                                                            'LiningToPanelOffsetY': (t - 0.035) / 2, 'ThresholdDepth': t})  # frame the full wall depth, no trim sticking out
                el = add('IfcDoor', f'Door {size}', paint(tidy(rep), 'wood'), frame @ (place(at + o['width'], t / 2, sill, math.pi) if turned else place(at, -t / 2, sill)))
                api.type.assign_type(f, related_objects=[el], relating_type=door_style(op), should_map_representations=False)
            else:
                rep = api.geometry.add_window_representation(f, context=body, overall_height=o['height'], overall_width=o['width'], partition_type='SINGLE_PANEL')
                el = add('IfcWindow', f'Window {size}', paint(tidy(rep), *['frame'] * (len(rep.Items) - 1), 'glass'), frame @ place(at, -t / 2, sill))
            if four:
                if not door:  # a door's type says these things, and then the door itself must not
                    el.PredefinedType, el.PartitioningType = 'WINDOW', 'SINGLE_PANEL'
                qto(el, 'Qto_DoorBaseQuantities' if door else 'Qto_WindowBaseQuantities', {'Width': o['width'], 'Height': o['height'], 'Area': o['width'] * o['height']})
            if o.get('tag'):
                el.Tag = o['tag']
            el.OverallWidth, el.OverallHeight = o['width'], o['height']
            api.feature.add_filling(f, opening=hole, element=el).OwnerHistory = project.OwnerHistory  # the API leaves this link without one; IFC2X3 needs it
            P = lambda s: (a[0] + math.cos(th) * s, a[1] + math.sin(th) * s)
            code(el, codes.get('door' if door else 'window'))
            trace(el, lv, o, P(at), P(at + o['width']))
            pset(el, 'Pset_DoorCommon' if door else 'Pset_WindowCommon', {'IsExternal': ext})

        # furniture, fittings and stairs, each a few boxes in its own frame
        for ti, th_ in enumerate(lv.get('things') or []):
            parts, kind = th_['parts'], th_['kind']
            at = place(*th_['at'], floor, math.radians(th_['rot']))
            if th_.get('shape'):
                at, rep = place(*th_['at'], floor + th_['up'], math.radians(th_['rot'])), own_shape(th_['shape'], th_['wide'])
            else:
                rep = paint(solids([solid([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], z0, z1 - z0) for x0, x1, y0, y1, z0, z1, _ in parts]), *[p[6] for p in parts])
            name = f"{th_['name']} {ti + 1}"
            if kind == 'stair':  # the steps are a flight, and the flight is part of the stair
                stair = add('IfcStair', name, None, at)
                setattr(stair, 'PredefinedType' if four else 'ShapeType', 'STRAIGHT_RUN_STAIR')
                flight = api.root.create_entity(f, 'IfcStairFlight', name=f'{name}, flight')
                api.aggregate.assign_object(f, products=[flight], relating_object=stair)
                api.geometry.edit_object_placement(f, product=flight, matrix=at)
                api.geometry.assign_representation(f, product=flight, representation=rep)
                steps = {'NumberOfRiser': len(parts), 'NumberOfTreads': len(parts), 'RiserHeight': float(parts[0][5] - parts[0][4]), 'TreadLength': float(parts[0][3] - parts[0][2])}
                if four:
                    flight.PredefinedType = 'STRAIGHT'
                    pset(flight, 'Pset_StairFlightCommon', steps)  # where IFC4 keeps them
                else:
                    for k, v in steps.items():
                        setattr(flight, k, v)
                made_of(flight, ['stone'])
                continue
            if kind == 'landing':
                el = add('IfcSlab', name, rep, at, 'LANDING')
            elif plumbed := {'wc': 'TOILETPAN', 'basin': 'WASHHANDBASIN', 'sink': 'SINK'}.get(kind):
                el = add('IfcSanitaryTerminal', name, rep, at, plumbed) if four else add('IfcFlowTerminal', name, rep, at)
            else:
                el = add('IfcFurniture' if four else 'IfcFurnishingElement', name, rep, at)
            made_of(el, ['not stated'] if kind == 'model' else list(dict.fromkeys(p[6] for p in parts)))

        # rooms: a space is part of its storey, not something standing in it. IFC puts the room number in Name and the name in LongName
        for si, s in enumerate(lv.get('spaces') or []):
            space = api.root.create_entity(f, 'IfcSpace', name=s['number'] or s['name'] or f'Room {si + 1}')
            space.LongName, space.CompositionType = s['name'], 'ELEMENT'
            setattr(space, 'PredefinedType' if four else 'InteriorOrExteriorSpace', 'INTERNAL')
            api.aggregate.assign_object(f, products=[space], relating_object=storey)
            code(space, s.get('code'))
            if s.get('finishes'):  # only what somebody chose; what the page assumes stays out of the file
                pset(space, 'Pset_SpaceCoveringRequirements' if four else 'Pset_SpaceCommon', {f'{k.capitalize()}Covering': v for k, v in s['finishes'].items()})
            api.geometry.edit_object_placement(f, product=space, matrix=place(0, 0, floor))
            api.geometry.assign_representation(f, product=space, representation=solids([solid(s['outline'], 0, H, s['holes'])]))
            if four:
                api.geometry.assign_representation(f, product=space, representation=f.createIfcShapeRepresentation(foot, 'FootPrint', 'GeometricCurveSet', [f.createIfcGeometricCurveSet([line(o) for o in (s['outline'], *s['holes'])])]))
            q = qto(space, 'Qto_SpaceBaseQuantities', {'NetFloorArea': s['area'], 'Height': H})
            q.Description = 'Inside faces of the walls, doorways closed'
            q.MethodOfMeasurement = 'BaseQuantities' if four else q.Description  # IFC4's own sets of quantities must say so

        floor += H + slab
        if li == len(b['levels']) - 1 and b.get('pitched'):  # its slopes under one roof, a ceiling, and the walls between the two
            gables = {}
            for g in b['pitched']['gables']:
                gables.setdefault(g['wall'], []).append(g)
            roof = add('IfcRoof', 'Roof', None, place(0, 0, floor - slab))
            setattr(roof, 'PredefinedType' if four else 'ShapeType', 'HIP_ROOF' if b['roof'].get('hip') else 'GABLE_ROOF')
            for i, s in enumerate(b['pitched']['slopes']):
                part = api.root.create_entity(f, 'IfcSlab', name=f'Roof slope {i + 1}', predefined_type='ROOF')
                api.aggregate.assign_object(f, products=[part], relating_object=roof)
                api.geometry.edit_object_placement(f, product=part, matrix=place(0, 0, floor - slab))
                api.geometry.assign_representation(f, product=part, representation=paint(faceted(s, z=floor - slab), 'roof'))
                code(part, codes.get('roof'))
            add('IfcCovering', 'Ceiling', paint(solids([solid(edge, 0, 0.05)]), 'slab'), place(0, 0, floor - slab), 'CEILING')
            for wi, parts in gables.items():
                rep = faceted(parts[0], z=floor - slab)
                for more in parts[1:]:
                    extra = faceted(more, z=floor - slab)
                    rep.Items = [*rep.Items, *extra.Items]
                    f.remove(extra)
                g = add('IfcWall', f'{"Wall under the roof, over" if b["roof"].get("hip") else "Gable over"} wall {wi + 1}', paint(rep, 'outside'), place(0, 0, floor - slab))
                pset(g, 'Pset_WallCommon', {'IsExternal': True})
                code(g, codes.get('outside'))
                api.material.assign_material(f, products=[g], material=masonry)
        elif li == len(b['levels']) - 1:  # the flat roof on the top level, as in the app
            code(add('IfcSlab', 'Roof', paint(solids([solid(edge, 0, slab)]), 'slab'), place(0, 0, floor - slab), 'ROOF'), codes.get('roof'))
            for wi, (a, z, _, t, _) in enumerate(walls[:n] if b.get('parapet') else []):  # round the roof's edge: plain walls, so no storey's own walls are mixed up with them
                L, at = math.dist(a, z), place(a[0], a[1], floor, math.atan2(z[1] - a[1], z[0] - a[0]))
                curve = bend(a, z, bows[wi]) if bows.get(wi) else None
                strip = lambda half: [(-t / 2, -half), (L + t / 2, -half), (L + t / 2, half), (-t / 2, half)]
                p = add('IfcWall', f'Parapet {wi + 1}', paint(solids([bent(curve, t / 2, 0, b['parapet'], t / 2) if curve else solid(strip(t / 2), 0, b['parapet'])]), 'outside'), at)
                pset(p, 'Pset_WallCommon', {'IsExternal': True})
                code(p, codes.get('outside'))
                api.material.assign_material(f, products=[p], material=masonry)
                if b.get('balustrade'):
                    add('IfcRailing', f'Glass balustrade {wi + 1}', paint(solids([bent(curve, 0.01, b['parapet'], b['balustrade'], t / 2) if curve else solid(strip(0.01), b['parapet'], b['balustrade'])]), 'glass'), at, 'BALUSTRADE')

    # grid lines running 2 m past the building each way, written once and hung on the building rather than a storey.
    # Revit 2026 makes one Revit grid per grid line in the file and runs it through every floor of the building;
    # a copy per storey gave three grids named A, and Copy/Monitor refused the repeats (tested 22 Nov 2026)
    grids = b.get('grids') or []
    num = lambda v: isinstance(v, (int, float)) and math.isfinite(v)  # problems() lets a null stand for the unused one
    across, up = [g for g in grids if num(g.get('y'))], [g for g in grids if num(g.get('x'))]
    if across and up:  # IFC needs lines both ways
        pts = [p for lv in b['levels'] for p in lv['outline']] + [(g['x'], 0) for g in up] + [(0, g['y']) for g in across]
        x0, x1 = min(p[0] for p in pts) - 2, max(p[0] for p in pts) + 2
        y0, y1 = min(p[1] for p in pts) - 2, max(p[1] for p in pts) + 2
        grid = api.root.create_entity(f, 'IfcGrid', name='Grid')
        api.spatial.assign_container(f, products=[grid], relating_structure=building)
        api.geometry.edit_object_placement(f, product=grid, matrix=place(0, 0, 0))
        if four:
            grid.PredefinedType = 'RECTANGULAR'
        for g, p, q, way in [(g, (x0, g['y']), (x1, g['y']), 'UAxes') for g in across] + [(g, (g['x'], y0), (g['x'], y1), 'VAxes') for g in up]:
            one = api.grid.create_grid_axis(f, grid=grid, axis_tag=g['name'], uvw_axes=way)
            if four:
                one.AxisCurve = indexed([p, q], ('IfcLineIndex', (1, 2)))
            else:
                api.grid.create_axis_curve(f, p1=np.array((*p, 0)), p2=np.array((*q, 0)), grid_axis=one)
        if four:
            api.geometry.assign_representation(f, product=grid, representation=f.createIfcShapeRepresentation(foot, 'FootPrint', 'GeometricCurveSet', [f.createIfcGeometricCurveSet([a.AxisCurve for a in (*grid.UAxes, *grid.VAxes)])]))
    elif grids:
        print('grid lines run only one way, so they were left out (IFC needs both)', file=sys.stderr)

    if coded:  # the codes the person chose, each naming the system and edition it is from
        system = f.create_entity('IfcClassification', Source=codes['source'], Edition=codes['edition'], Name=codes['name'])
        for key, (title, els) in coded.items():
            ref = f.create_entity('IfcClassificationReference', **{'Identification' if four else 'ItemReference': key}, Name=title or key, ReferencedSource=system)
            f.create_entity('IfcRelAssociatesClassification', GlobalId=ifcopenshell.guid.new(), OwnerHistory=project.OwnerHistory, RelatedObjects=els, RelatingClassification=ref)

    for curve in f.by_type('IfcPolyline'):  # a closed line ends in its first corner itself, not in a copy of it: buildingSMART's rule GEM111
        first, *_, last = curve.Points
        if last != first and last.Coordinates == first.Coordinates:
            curve.Points = (*curve.Points[:-1], first)
            if not f.get_total_inverses(last):
                f.remove(last)

    f.header.file_description.description = (f"ViewDefinition [{'ReferenceView_V1.2' if four else 'CoordinationView_V2.0, QuantityTakeOffAddOnView'}]",)
    return f


if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    f = build(json.load(open(src)), sys.argv[3] if len(sys.argv) > 3 else 'IFC2X3')
    f.header.file_name.name = out.split('/')[-1]
    f.write(out)
    print(out, {c: len(f.by_type(c)) for c in ('IfcBuildingStorey', 'IfcWall', 'IfcWallType', 'IfcDoor', 'IfcWindow', 'IfcSlab', 'IfcSpace', 'IfcGridAxis')})
