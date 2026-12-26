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
ponytail: leaves out furniture, stairs, the parapet, the site and colours; add them when a Revit user needs them.
"""
import json
import math
import sys

import numpy as np
import ifcopenshell
import ifcopenshell.api as api
import ifcopenshell.util.element

for _m in ('project', 'owner', 'root', 'unit', 'context', 'aggregate', 'geometry', 'material', 'spatial', 'type', 'pset', 'feature', 'grid'):
    __import__(f'ifcopenshell.api.{_m}')
import ifcopenshell.api.owner.settings as owner_settings


def place(x, y, z, th=0.0):
    """4x4 placement: origin at (x, y, z), local x turned th radians from plan x. Plan x and y are IFC x and y; z is up."""
    m = np.eye(4)
    m[:2, :2] = [[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]]
    m[:3, 3] = [x, y, z]
    return m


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

    src = b.get('source') or {}
    READ = {'lines': 'The drawing\'s lines, no AI', 'ai': 'An AI model', 'tag': 'Its tag alone, no AI', 'you': 'Put in by a person'}

    def trace(el, lv, mark, a, z):
        """Where a wall, door or window was read: how, how surely, the page and the place on the paper, the file and the app."""
        if not mark or not mark.get('from'):
            return
        s, props = lv.get('sheet'), {'ReadFrom': READ.get(mark['from'], mark['from']), 'Confidence': 'Checked by a person' if mark.get('checked') else 'Sure' if mark.get('sure') else 'To check'}
        if s:
            x, y = ((a[i] + z[i]) / 2 for i in (0, 1))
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
            api.geometry.assign_representation(f, product=el, representation=rep)
            return el

        outline = [tuple(p[:2]) for p in lv['outline']]
        ring = outline + outline[:1]  # a closed profile ends where it starts, or Revit warns and closes it itself
        add('IfcSlab', f'{lv["name"]} floor', api.geometry.add_slab_representation(f, context=body, depth=slab, polyline=ring), place(0, 0, floor - slab), 'FLOOR')

        n = len(outline)
        walls = [(outline[i], outline[(i + 1) % n], True, t0, (lv.get('sheet') or {}).get('outline')) for i in range(n)]
        walls += [(tuple(w[0]), tuple(w[1]), False, w[2] if len(w) > 2 else t0, w[3] if len(w) > 3 else None) for w in lv.get('walls') or []]
        made = []
        for wi, (a, z, ext, t, mark) in enumerate(walls):
            L, th = math.dist(a, z), math.atan2(z[1] - a[1], z[0] - a[0])
            w = api.root.create_entity(f, 'IfcWallStandardCase', name=f'{"Exterior" if ext else "Interior"} wall {wi + 1}')
            api.spatial.assign_container(f, products=[w], relating_structure=storey)
            api.type.assign_type(f, related_objects=[w], relating_type=wall_type(t))
            ifcopenshell.util.element.get_material(w).OffsetFromReferenceLine = -t / 2  # the layer centred on the axis, like the body
            api.geometry.edit_object_placement(f, product=w, matrix=place(a[0], a[1], floor, th))
            # Revit draws a wall along a line: the axis is the centreline, corner to corner, and the body is centred on it
            api.geometry.assign_representation(f, product=w, representation=api.geometry.add_axis_representation(f, context=axis, axis=((0.0, 0.0), (L, 0.0))))
            api.geometry.assign_representation(f, product=w, representation=api.geometry.add_wall_representation(f, context=body, length=L, height=H, offset=-t / 2, thickness=t))
            pset(w, 'Pset_WallCommon', {'IsExternal': ext})
            trace(w, lv, mark, a, z)
            made.append((w, th, a, ext, t))

        for oi, o in enumerate(lv.get('openings') or []):
            w, th, a, ext, t = made[o['wall']]
            door = o.get('kind') == 'door' or 'sill' not in o
            sill = 0 if door else o['sill']
            frame = place(a[0], a[1], floor, th)
            # the hole: a box through the whole wall, a little thicker so it cuts cleanly
            hole = api.root.create_entity(f, 'IfcOpeningElement', name=f'Opening {oi + 1}')
            api.geometry.edit_object_placement(f, product=hole, matrix=frame @ place(o['at'], 0, sill))
            api.geometry.assign_representation(f, product=hole, representation=api.geometry.add_wall_representation(
                f, context=body, length=o['width'], height=o['height'], offset=-t / 2 - 0.05, thickness=t + 0.1))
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
                el = add('IfcDoor', f'Door {size}', rep, frame @ (place(o['at'] + o['width'], t / 2, sill, math.pi) if turned else place(o['at'], -t / 2, sill)))
                api.type.assign_type(f, related_objects=[el], relating_type=door_style(op), should_map_representations=False)
            else:
                rep = api.geometry.add_window_representation(f, context=body, overall_height=o['height'], overall_width=o['width'], partition_type='SINGLE_PANEL')
                el = add('IfcWindow', f'Window {size}', rep, frame @ place(o['at'], -t / 2, sill))
            if o.get('tag'):
                el.Tag = o['tag']
            el.OverallWidth, el.OverallHeight = o['width'], o['height']
            api.feature.add_filling(f, opening=hole, element=el).OwnerHistory = project.OwnerHistory  # the API leaves this link without one; IFC2X3 needs it
            P = lambda s: (a[0] + math.cos(th) * s, a[1] + math.sin(th) * s)
            trace(el, lv, o, P(o['at']), P(o['at'] + o['width']))
            pset(el, 'Pset_DoorCommon' if door else 'Pset_WindowCommon', {'IsExternal': ext})

        # rooms: a space is part of its storey, not something standing in it. IFC2X3 puts the room number in Name and the name in LongName
        for si, s in enumerate(lv.get('spaces') or []):
            space = api.root.create_entity(f, 'IfcSpace', name=s['number'] or s['name'] or f'Room {si + 1}')
            space.LongName, space.CompositionType, space.InteriorOrExteriorSpace = s['name'], 'ELEMENT', 'INTERNAL'
            api.aggregate.assign_object(f, products=[space], relating_object=storey)
            api.geometry.edit_object_placement(f, product=space, matrix=place(0, 0, floor))
            line = lambda pts: f.createIfcPolyline([f.createIfcCartesianPoint((float(x), float(y))) for x, y in [*pts, pts[0]]])
            shape = f.createIfcArbitraryProfileDefWithVoids('AREA', None, line(s['outline']), [line(h) for h in s['holes']]) if s['holes'] else f.createIfcArbitraryClosedProfileDef('AREA', None, line(s['outline']))
            solid = f.createIfcExtrudedAreaSolid(shape, f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0.0, 0.0, 0.0))), f.createIfcDirection((0.0, 0.0, 1.0)), float(H))
            api.geometry.assign_representation(f, product=space, representation=f.createIfcShapeRepresentation(body, 'Body', 'SweptSolid', [solid]))
            q = api.pset.add_qto(f, product=space, name='BaseQuantities')
            api.pset.edit_qto(f, qto=q, properties={'NetFloorArea': round(s['area'], 6), 'Height': float(H)})
            q.MethodOfMeasurement = 'Inside faces of the walls, doorways closed'

        floor += H + slab
        if li == len(b['levels']) - 1:  # the flat roof on the top level, as in the app
            add('IfcSlab', 'Roof', api.geometry.add_slab_representation(f, context=body, depth=slab, polyline=ring), place(0, 0, floor - slab), 'ROOF')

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

    # the usual IFC2X3 exchange view, rather than the library's IFC4 default
    f.header.file_description.description = ('ViewDefinition [CoordinationView_V2.0]',)
    return f


if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    f = build(json.load(open(src)))
    f.header.file_name.name = out.split('/')[-1]
    f.write(out)
    print(out, {c: len(f.by_type(c)) for c in ('IfcBuildingStorey', 'IfcWallStandardCase', 'IfcWallType', 'IfcDoor', 'IfcWindow', 'IfcSlab', 'IfcSpace', 'IfcGridAxis')})
