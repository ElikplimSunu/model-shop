# /// script
# requires-python = "==3.12.*"
# dependencies = ["openstudio==3.11.0", "pyenergyplus-lbnl==25.2.0"]
# ///
"""Checks the energy model file (lib/gbxml.ts) in two programs that were not written here.

    uv run --quiet tools/check_gbxml.py

OpenStudio opens the demo building's file as it is, and its rooms, volume, windows, doors and compass directions are compared with
the building's own numbers. EnergyPlus then runs a whole year on it. The materials and temperatures for that run are made up here,
because no drawing gives them: it shows that the geometry holds together, and its result means nothing."""
import json
import math
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

import openstudio as o

ROOT = Path(__file__).resolve().parent.parent
o.Logger.instance().standardOutLogger().setLogLevel(o.Fatal)


def export(b):
    code = "import { toGbXml } from './lib/gbxml.ts'; import { readFileSync } from 'node:fs'; process.stdout.write(toGbXml(JSON.parse(readFileSync(0, 'utf8'))))"
    out = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT, input=json.dumps(b), capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return out.stdout


def shoelace(p):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:] + p[:1]))) / 2


def read(b, folder):
    path = Path(folder) / 'b.xml'
    path.write_text(export(b), encoding='utf-8')
    t = o.gbxml.GbXMLReverseTranslator()
    m = t.loadModel(o.path(str(path)))
    assert m.is_initialized() and not len(t.errors()) and not len(t.warnings()), [e.logMessage() for e in [*t.errors(), *t.warnings()]][:5]
    return m.get()


def compare(b, m, rooms):
    slab = b.get('slab', 0.2)
    assert len(m.getSpaces()) == rooms
    assert abs(sum(s.volume() for s in m.getSpaces()) - sum(shoelace(lv['outline']) * (lv['height'] + slab) for lv in b['levels'])) < 0.01
    want, got = defaultdict(float), defaultdict(float)
    for lv in b['levels']:
        for q in lv['openings']:
            place = 'Outdoors' if q['wall'] < len(lv['outline']) else 'Surface'
            want['Window' if q.get('kind') == 'window' else 'Door', place] += q['width'] * q['height']
    for s in m.getSubSurfaces():
        inside = s.surface().get().outsideBoundaryCondition() == 'Surface'  # a wall between two rooms is there once for each
        got['Window' if 'Window' in s.subSurfaceType() else 'Door', 'Surface' if inside else 'Outdoors'] += s.grossArea() / (2 if inside else 1)
    assert want.keys() == got.keys() and all(abs(want[k] - got[k]) < 1e-3 for k in want), (dict(want), dict(got))
    # which way each outside wall faces, by compass
    want, got = Counter(), Counter()
    for lv in b['levels']:
        p = lv['outline']
        turn = 1 if sum(a[0] * c[1] - c[0] * a[1] for a, c in zip(p, p[1:] + p[:1])) > 0 else -1
        for a, c in zip(p, p[1:] + p[:1]):
            out = math.degrees(math.atan2(turn * (c[1] - a[1]), -turn * (c[0] - a[0])))  # clockwise from up the sheet
            want[round(out - b.get('north', 0)) % 360] += math.dist(a, c) * (lv['height'] + slab)
    for s in m.getSurfaces():
        if s.surfaceType() == 'Wall' and s.outsideBoundaryCondition() == 'Outdoors':
            got[round(math.degrees(s.azimuth())) % 360] += s.grossArea()
    assert want.keys() == got.keys() and all(abs(want[k] - got[k]) < 0.01 for k in want), (dict(want), dict(got))


def under_roof(b, m):
    """An L-shaped plan under a hipped roof, or one with a gable at the end of each wing, worked out here in another way: a point's height is its distance
    to the nearest wall it slopes up from, in the wing where that is most. With gables the wide wing slopes from its long sides only, and the other one stops at its ridge."""
    (_, (w, _), (_, d), (w2, _), (_, d2), _), r, wall = b['levels'][-1]['outline'], b['roof'], sum(lv['height'] for lv in b['levels']) + b.get('slab', 0.2) * (len(b['levels']) - 1)
    fall = (r['ridge'] - 0.2 - r['eaves']) / (max(min(w, d), min(w2, d2)) / 2)
    inward = lambda x, y, W, D: max(0, min(x, y, W - x, D - y))
    if r.get('wings'):
        assert d >= w2, 'the wing along x is the wide one here'
        inward = lambda x, y, W, D: max(0, min(y, D - y) if (W, D) == (w, d) else min(x, W - x) if y > d / 2 else 0) * (x < W and y < D)
    n, plan = 0.05, w * d + w2 * (d2 - d)
    loft = sum(max(inward(x, y, w, d), inward(x, y, w2, d2)) for x in (n * (i + 0.5) for i in range(round(w / n))) for y in (n * (k + 0.5) for k in range(round(d2 / n)))) * n * n * fall + plan * (r['eaves'] - wall)
    rooms = {s.nameString(): s.volume() for s in m.getSpaces()}
    assert abs(rooms.pop('loft') - loft) < 0.2 and abs(sum(rooms.values()) - plan * wall) < 0.01, (rooms, loft)
    roofs = [s for s in m.getSurfaces() if s.surfaceType() == 'RoofCeiling' and s.outsideBoundaryCondition() == 'Outdoors']
    assert len(roofs) == (4 if r.get('wings') else 6) and all(abs(math.tan(s.tilt()) - fall) < 1e-3 for s in roofs), [(s.nameString(), s.tilt()) for s in roofs]
    assert abs(sum(s.grossArea() for s in roofs) - plan * math.hypot(1, fall)) < 0.01


def year(m, folder):
    def made(name, layers):
        c = o.model.Construction(m); c.setName(name); c.setLayers([o.model.StandardOpaqueMaterial(m, 'MediumRough', *l) for l in layers]); return c

    def always(v):
        s = o.model.ScheduleConstant(m); s.setValue(v); return s
    wall, floor = made('wall', [(0.1, 0.8, 1800, 900), (0.1, 0.035, 30, 1400), (0.1, 0.8, 1800, 900)]), made('floor', [(0.2, 1.6, 2300, 900)])
    glass = o.model.Construction(m); glass.insertLayer(0, o.model.SimpleGlazing(m, 1.8, 0.5))
    for s in m.getSurfaces():
        s.setConstruction(floor if s.outsideBoundaryCondition() == 'Surface' else wall)
    for s in m.getSubSurfaces():
        s.setConstruction(glass if 'Window' in s.subSurfaceType() else floor)
    for s in m.getSpaces():
        z = s.thermalZone().get() if s.thermalZone().is_initialized() else o.model.ThermalZone(m)
        s.setThermalZone(z)
        t = o.model.ThermostatSetpointDualSetpoint(m); t.setHeatingSchedule(always(20)); t.setCoolingSchedule(always(26))
        z.setThermostatSetpointDualSetpoint(t)
        o.model.ZoneHVACIdealLoadsAirSystem(m).addToThermalZone(z)
    for c in m.getConstructions():
        if not c.numLayers():
            c.remove()  # the file's own, which say only what a surface is
    to = o.energyplus.ForwardTranslator()
    idf = to.translateModel(m)
    assert not len(to.errors()), [e.logMessage() for e in to.errors()]
    idf.save(o.path(str(Path(folder) / 'in.idf')), True)
    import pyenergyplus
    weather = next((Path(pyenergyplus.__file__).parent / 'data' / 'weather').glob('USA_CO_Golden*.epw'))
    code = 'import sys; from pyenergyplus.api import EnergyPlusAPI; a = EnergyPlusAPI(); sys.exit(a.runtime.run_energyplus(a.state_manager.new_state(), sys.argv[1:]))'
    run = subprocess.run([sys.executable, '-c', code, '-w', str(weather), '-d', folder, str(Path(folder) / 'in.idf')], capture_output=True, text=True, cwd=folder)
    log = (Path(folder) / 'eplusout.err').read_text(errors='replace')
    assert run.returncode == 0 and 'EnergyPlus Completed Successfully' in log and ' 0 Severe Errors' in log, log[-3000:]
    return log


if __name__ == '__main__':
    demo = json.loads((ROOT / 'public/samples/clinic-drawing/building.json').read_text())
    with tempfile.TemporaryDirectory() as d:
        compare(demo, m := read(demo, d), 18)
        print('ok  OpenStudio opens the demo building as it is: 18 rooms, volume, door and window areas and compass directions as in the numbers')
        turned = {**demo, 'north': 30}
        compare(turned, read(turned, d), 18)
        print('ok  the same with north 30 degrees to the right of up the sheet')
        log = year(m, d)
        print('ok  EnergyPlus runs a whole year on it, with', log.split('Successfully-- ')[-1].split(';')[0].strip())
        samples = json.loads(subprocess.run(['node', '--input-type=module', '-e', "import { SAMPLES } from './lib/building.ts'; console.log(JSON.stringify(SAMPLES))"], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
        for kind, what in (('hip', 'a bungalow with a hipped roof'), ('wings', 'a house with two gabled wings')):
            b = next(b for b in samples if b.get('roof', {}).get(kind))
            under_roof(b, m := read(b, d))
            print(f'ok  OpenStudio opens {what}: the space under it is a room of its own, as big and as steep as the numbers say')
            print('ok  EnergyPlus runs a whole year on that one, with', year(m, d).split('Successfully-- ')[-1].split(';')[0].strip())
        if '--log' in sys.argv:
            print(log)
