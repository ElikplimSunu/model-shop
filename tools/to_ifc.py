# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ifcopenshell==0.9.0.post1", "numpy==2.5.5"]
# ///
"""A Model Shop building (the numbers of lib/building.ts, as JSON) to an IFC2X3 file that Revit can link or open.

    uv run --quiet tools/to_ifc.py building.json building.ifc

Keeps what a Revit user builds on: storeys at their floor levels, walls along their centrelines with their
thickness (one wall type per thickness), doors and windows filling holes in their walls, floor slabs, the flat
roof, the rooms with their areas, and the grid lines. The rooms come worked out, as each level's "spaces"
(lib/rooms.ts, withRooms: the app adds them before it calls this); a building without them gets none. IFC2X3, because Revit opens it as well as links it.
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


def build(b):
    t0, slab = b['wallThickness'], b.get('slab', 0.2)
    f = api.project.create_file(version='IFC2X3')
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
    axis = api.context.add_context(f, context_type='Model', context_identifier='Axis', target_view='GRAPH_VIEW', parent=model)
    site = api.root.create_entity(f, 'IfcSite', name='Site')
    building = api.root.create_entity(f, 'IfcBuilding', name=b.get('name') or 'Building')
    api.aggregate.assign_object(f, products=[site], relating_object=project)
    api.aggregate.assign_object(f, products=[building], relating_object=site)
    for p in (site, building):
        api.geometry.edit_object_placement(f, product=p)

    # a wall type per thickness, like Revit's wall types: the thickness lives in its material layer
    masonry = api.material.add_material(f, name='Masonry')
    types = {}

    def wall_type(t):
        if t not in types:
            name = f'Wall {round(t * 1000)} mm'
            layers = api.material.add_material_set(f, name=name, set_type='IfcMaterialLayerSet')
            api.material.edit_layer(f, layer=api.material.add_layer(f, layer_set=layers, material=masonry), attributes={'LayerThickness': t})
            types[t] = api.root.create_entity(f, 'IfcWallType', name=name, predefined_type='STANDARD')
            api.material.assign_material(f, products=[types[t]], type='IfcMaterialLayerSet', material=layers)
        return types[t]

    # a door style per way of opening, which is where IFC2X3 keeps it and where Revit looks for it
    styles = {}

    def door_style(op):
        if op not in styles:
            styles[op] = api.root.create_entity(f, 'IfcDoorStyle', name='Door, ' + ('way of opening not known' if op == 'NOTDEFINED' else op.replace('_', ' ').lower()))
            styles[op].OperationType, styles[op].ConstructionType = op, 'NOTDEFINED'
            styles[op].ParameterTakesPrecedence, styles[op].Sizeable = False, False
        return styles[op]

    def pset(el, name, props):
        api.pset.edit_pset(f, pset=api.pset.add_pset(f, product=el, name=name), properties=props)

    # colours: one style per material of the 3D view, so a viewer shows the building as the app does
    look, painted = b.get('look') or {}, {}

    def paint(rep, *names):
        """Colour a body: one name for all of it, or one for each solid."""
        if not look:
            return rep
        for name in names:
            if name not in painted:
                painted[name] = api.style.add_style(f, name=f'Model Shop {name}')
                r, g, bl = look[name]
                api.style.add_surface_style(f, style=painted[name], ifc_class='IfcSurfaceStyleRendering', attributes={
                    'SurfaceColour': {'Name': None, 'Red': r, 'Green': g, 'Blue': bl}, 'Transparency': 0.5 if name == 'glass' else 0.0, 'ReflectanceMethod': 'NOTDEFINED'})
        api.style.assign_representation_styles(f, shape_representation=rep, styles=[painted[n] for n in (names if len(names) > 1 else names * len(rep.Items))])
        return rep

    line = lambda pts: f.createIfcPolyline([f.createIfcCartesianPoint((float(p[0]), float(p[1]))) for p in [*pts, pts[0]]])

    def solid(outline, z, depth, holes=()):
        shape = f.createIfcArbitraryProfileDefWithVoids('AREA', None, line(outline), [line(h) for h in holes]) if holes else f.createIfcArbitraryClosedProfileDef('AREA', None, line(outline))
        return f.createIfcExtrudedAreaSolid(shape, f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0.0, 0.0, float(z)))), f.createIfcDirection((0.0, 0.0, 1.0)), float(depth))

    def arc(cx, cy, r, start, turn):  # from the angle `start`, by `turn` (below nothing: clockwise)
        at = lambda k: f.createIfcCartesianPoint((float(cx + r * math.cos(k)), float(cy + r * math.sin(k))))
        circle = f.createIfcCircle(f.createIfcAxis2Placement2D(f.createIfcCartesianPoint((float(cx), float(cy))), None), float(r))
        return f.createIfcTrimmedCurve(circle, [at(start)], [at(start + turn)], turn > 0, 'CARTESIAN')

    def bent(curve, half, z, depth, run=0.0):
        """A curved wall's body, or a strip of it, `half` to each side of its middle and `run` past each end, in the wall's own frame."""
        cx, cy, r, turn, side = curve
        s, e = math.pi / 2 * side + side * (turn / 2 + run / r), -side * (turn + 2 * run / r)  # a bend to the left starts high on its circle and goes clockwise
        P = lambda q, k: f.createIfcCartesianPoint((float(cx + q * math.cos(k)), float(cy + q * math.sin(k))))
        parts = [arc(cx, cy, r + half, s, e), f.createIfcPolyline([P(r + half, s + e), P(r - half, s + e)]), arc(cx, cy, r - half, s + e, -e), f.createIfcPolyline([P(r - half, s), P(r + half, s)])]
        ring = f.createIfcCompositeCurve([f.createIfcCompositeCurveSegment('CONTINUOUS', True, p) for p in parts], False)
        return f.createIfcExtrudedAreaSolid(f.createIfcArbitraryClosedProfileDef('AREA', None, ring), f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0.0, 0.0, float(z)))), f.createIfcDirection((0.0, 0.0, 1.0)), float(depth))

    def faceted(solid_, x=0.0, y=0.0, z=0.0):  # flat faces with their corners in plan x, y and height, as lib/building.ts works a pitched roof out
        P = [f.createIfcCartesianPoint((float(p[0] - x), float(p[1] - y), float(p[2] - z))) for p in solid_['points']]
        shell = f.createIfcClosedShell([f.createIfcFace([f.createIfcFaceOuterBound(f.createIfcPolyLoop([P[i] for i in face]), True)]) for face in solid_['faces']])
        return f.createIfcShapeRepresentation(body, 'Body', 'Brep', [f.createIfcFacetedBrep(shell)])

    solids = lambda items: f.createIfcShapeRepresentation(body, 'Body', 'SweptSolid', items)
    materials = {}

    def made_of(el, names):
        for n in names:
            materials.setdefault(n, None)
            materials[n] = materials[n] or api.material.add_material(f, name=n.capitalize())
        if len(names) == 1:
            api.material.assign_material(f, products=[el], material=materials[names[0]])
        else:
            some = api.material.add_material_set(f, set_type='IfcMaterialList')
            for n in names:
                api.material.add_list_item(f, material_list=some, material=materials[n])
            api.material.assign_material(f, products=[el], type='IfcMaterialList', material=some)

    if b.get('ground'):  # flat ground, 0.1 m thick below its level, with a hole where the building stands
        api.geometry.assign_representation(f, product=site, representation=paint(solids([solid(g['outline'], g['y'] - 0.1, 0.1, g['holes']) for g in b['ground']]), 'ground'))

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
        ring = edge + edge[:1]  # a closed profile ends where it starts, or Revit warns and closes it itself
        code(add('IfcSlab', f'{lv["name"]} floor', paint(api.geometry.add_slab_representation(f, context=body, depth=slab, polyline=ring), 'slab'), place(0, 0, floor - slab), 'FLOOR'), codes.get('floor'))

        n = len(outline)
        walls = [(outline[i], outline[(i + 1) % n], True, (lv.get('sides') or [t0] * n)[i], (lv.get('sheet') or {}).get('outline')) for i in range(n)]
        walls += [(tuple(w[0]), tuple(w[1]), False, w[2] if len(w) > 2 else t0, w[3] if len(w) > 3 else None) for w in lv.get('walls') or []]
        made, bows = [], {c['wall']: c['bow'] for c in lv.get('curves') or []}
        for wi, (a, z, ext, t, mark) in enumerate(walls):
            L, th = math.dist(a, z), math.atan2(z[1] - a[1], z[0] - a[0])
            curve = bend(a, z, bows[wi]) if bows.get(wi) else None
            w = api.root.create_entity(f, 'IfcWallStandardCase', name=f'{"Exterior" if ext else "Interior"} wall {wi + 1}')
            api.spatial.assign_container(f, products=[w], relating_structure=storey)
            api.type.assign_type(f, related_objects=[w], relating_type=wall_type(t))
            ifcopenshell.util.element.get_material(w).OffsetFromReferenceLine = -t / 2  # the layer centred on the axis, like the body
            api.geometry.edit_object_placement(f, product=w, matrix=place(a[0], a[1], floor, th))
            # Revit draws a wall along a line: the axis is the centreline, corner to corner, and the body is centred on it
            api.geometry.assign_representation(f, product=w, representation=api.geometry.add_axis_representation(f, context=axis, axis=((0.0, 0.0), (L, 0.0))) if not curve else
                                             f.createIfcShapeRepresentation(axis, 'Axis', 'Curve2D', [arc(*curve[:3], curve[4] * (math.pi / 2 + curve[3] / 2), -curve[4] * curve[3])]))
            api.geometry.assign_representation(f, product=w, representation=paint(solids([bent(curve, t / 2, 0, H)]) if curve else api.geometry.add_wall_representation(f, context=body, length=L, height=H, offset=-t / 2, thickness=t), 'outside' if ext else 'inside'))
            pset(w, 'Pset_WallCommon', {'IsExternal': ext})
            trace(w, lv, mark, a, z)
            code(w, codes.get('outside' if ext else 'inside'))
            made.append((w, th, a, ext, t, curve))

        for oi, o in enumerate(lv.get('openings') or []):
            w, th, a, ext, t, curve = made[o['wall']]
            at, deep = o['at'], t / 2 + 0.05
            door = o.get('kind') == 'door' or 'sill' not in o
            sill = 0 if door else o['sill']
            if curve:  # a door or window in a curved wall is flat: it stands on the straight line from jamb to jamb
                cx, cy, r, turn, side = curve
                p, q = ((cx + r * math.cos(k), cy + r * math.sin(k)) for k in (side * (math.pi / 2 + turn / 2 - s / r) for s in (at, at + o['width'])))
                a, th = (a[0] + p[0] * math.cos(th) - p[1] * math.sin(th), a[1] + p[0] * math.sin(th) + p[1] * math.cos(th)), th + math.atan2(q[1] - p[1], q[0] - p[0])
                at, deep = (math.dist(p, q) - o['width']) / 2, deep + r * (1 - math.cos(o['width'] / r / 2))
            frame = place(a[0], a[1], floor, th)
            # the hole: a box through the whole wall, a little thicker so it cuts cleanly
            hole = api.root.create_entity(f, 'IfcOpeningElement', name=f'Opening {oi + 1}')
            api.geometry.edit_object_placement(f, product=hole, matrix=frame @ place(at, 0, sill))
            api.geometry.assign_representation(f, product=hole, representation=api.geometry.add_wall_representation(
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
                el = add('IfcDoor', f'Door {size}', paint(rep, 'wood'), frame @ (place(at + o['width'], t / 2, sill, math.pi) if turned else place(at, -t / 2, sill)))
                api.type.assign_type(f, related_objects=[el], relating_type=door_style(op), should_map_representations=False)
            else:
                rep = api.geometry.add_window_representation(f, context=body, overall_height=o['height'], overall_width=o['width'], partition_type='SINGLE_PANEL')
                el = add('IfcWindow', f'Window {size}', paint(rep, *['frame'] * (len(rep.Items) - 1), 'glass'), frame @ place(at, -t / 2, sill))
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
            rep = paint(solids([solid([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], z0, z1 - z0) for x0, x1, y0, y1, z0, z1, _ in parts]), *[p[6] for p in parts])
            name = f'{kind.capitalize() if kind != "wc" else "WC"} {ti + 1}'
            if kind == 'stair':  # the steps are a flight, and the flight is part of the stair
                stair = add('IfcStair', name, None, at)
                stair.ShapeType = 'STRAIGHT_RUN_STAIR'
                flight = api.root.create_entity(f, 'IfcStairFlight', name=f'{name}, flight')
                api.aggregate.assign_object(f, products=[flight], relating_object=stair)
                api.geometry.edit_object_placement(f, product=flight, matrix=at)
                api.geometry.assign_representation(f, product=flight, representation=rep)
                flight.NumberOfRiser, flight.NumberOfTreads = len(parts), len(parts)
                flight.RiserHeight, flight.TreadLength = parts[0][5] - parts[0][4], parts[0][3] - parts[0][2]
                made_of(flight, ['stone'])
                continue
            el = add('IfcSlab', name, rep, at, 'LANDING') if kind == 'landing' else add('IfcFlowTerminal' if kind in ('wc', 'basin', 'sink') else 'IfcFurnishingElement', name, rep, at)
            made_of(el, list(dict.fromkeys(p[6] for p in parts)))

        # rooms: a space is part of its storey, not something standing in it. IFC2X3 puts the room number in Name and the name in LongName
        for si, s in enumerate(lv.get('spaces') or []):
            space = api.root.create_entity(f, 'IfcSpace', name=s['number'] or s['name'] or f'Room {si + 1}')
            space.LongName, space.CompositionType, space.InteriorOrExteriorSpace = s['name'], 'ELEMENT', 'INTERNAL'
            api.aggregate.assign_object(f, products=[space], relating_object=storey)
            code(space, s.get('code'))
            api.geometry.edit_object_placement(f, product=space, matrix=place(0, 0, floor))
            api.geometry.assign_representation(f, product=space, representation=solids([solid(s['outline'], 0, H, s['holes'])]))
            q = api.pset.add_qto(f, product=space, name='BaseQuantities')
            api.pset.edit_qto(f, qto=q, properties={'NetFloorArea': round(s['area'], 6), 'Height': float(H)})
            q.MethodOfMeasurement = 'Inside faces of the walls, doorways closed'

        floor += H + slab
        if li == len(b['levels']) - 1 and b.get('pitched'):  # two slopes under one roof, a ceiling, and the walls between the two
            gables = {}
            for g in b['pitched']['gables']:
                gables.setdefault(g['wall'], []).append(g)
            roof = add('IfcRoof', 'Roof', None, place(0, 0, floor - slab))
            roof.ShapeType = 'GABLE_ROOF'
            for i, s in enumerate(b['pitched']['slopes']):
                part = api.root.create_entity(f, 'IfcSlab', name=f'Roof slope {i + 1}', predefined_type='ROOF')
                api.aggregate.assign_object(f, products=[part], relating_object=roof)
                api.geometry.edit_object_placement(f, product=part, matrix=place(0, 0, floor - slab))
                api.geometry.assign_representation(f, product=part, representation=paint(faceted(s, z=floor - slab), 'roof'))
                code(part, codes.get('roof'))
            add('IfcCovering', 'Ceiling', paint(api.geometry.add_slab_representation(f, context=body, depth=0.05, polyline=ring), 'slab'), place(0, 0, floor - slab), 'CEILING')
            for wi, parts in gables.items():
                rep = faceted(parts[0], z=floor - slab)
                for more in parts[1:]:
                    extra = faceted(more, z=floor - slab)
                    rep.Items = [*rep.Items, *extra.Items]
                    f.remove(extra)
                g = add('IfcWall', f'Gable over wall {wi + 1}', paint(rep, 'outside'), place(0, 0, floor - slab))
                pset(g, 'Pset_WallCommon', {'IsExternal': True})
                code(g, codes.get('outside'))
                api.material.assign_material(f, products=[g], material=masonry)
        elif li == len(b['levels']) - 1:  # the flat roof on the top level, as in the app
            code(add('IfcSlab', 'Roof', paint(api.geometry.add_slab_representation(f, context=body, depth=slab, polyline=ring), 'slab'), place(0, 0, floor - slab), 'ROOF'), codes.get('roof'))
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
    if across and up:  # IFC2X3 needs lines both ways
        pts = [p for lv in b['levels'] for p in lv['outline']] + [(g['x'], 0) for g in up] + [(0, g['y']) for g in across]
        x0, x1 = min(p[0] for p in pts) - 2, max(p[0] for p in pts) + 2
        y0, y1 = min(p[1] for p in pts) - 2, max(p[1] for p in pts) + 2
        grid = api.root.create_entity(f, 'IfcGrid', name='Grid')
        api.spatial.assign_container(f, products=[grid], relating_structure=building)
        api.geometry.edit_object_placement(f, product=grid, matrix=place(0, 0, 0))
        for g in across:
            api.grid.create_axis_curve(f, p1=np.array((x0, g['y'], 0)), p2=np.array((x1, g['y'], 0)), grid_axis=api.grid.create_grid_axis(f, grid=grid, axis_tag=g['name'], uvw_axes='UAxes'))
        for g in up:
            api.grid.create_axis_curve(f, p1=np.array((g['x'], y0, 0)), p2=np.array((g['x'], y1, 0)), grid_axis=api.grid.create_grid_axis(f, grid=grid, axis_tag=g['name'], uvw_axes='VAxes'))
    elif grids:
        print('grid lines run only one way, so they were left out (IFC2X3 needs both)', file=sys.stderr)

    if coded:  # the codes the person chose, each naming the system and edition it is from
        system = f.create_entity('IfcClassification', Source=codes['source'], Edition=codes['edition'], Name=codes['name'])
        for key, (title, els) in coded.items():
            ref = f.create_entity('IfcClassificationReference', ItemReference=key, Name=title or key, ReferencedSource=system)
            f.create_entity('IfcRelAssociatesClassification', GlobalId=ifcopenshell.guid.new(), OwnerHistory=project.OwnerHistory, RelatedObjects=els, RelatingClassification=ref)

    # the usual IFC2X3 exchange view, rather than the library's IFC4 default
    f.header.file_description.description = ('ViewDefinition [CoordinationView_V2.0]',)
    return f


if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    f = build(json.load(open(src)))
    f.header.file_name.name = out.split('/')[-1]
    f.write(out)
    print(out, {c: len(f.by_type(c)) for c in ('IfcBuildingStorey', 'IfcWallStandardCase', 'IfcWallType', 'IfcDoor', 'IfcWindow', 'IfcSlab', 'IfcSpace', 'IfcGridAxis')})
