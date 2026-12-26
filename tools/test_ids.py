# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ifctester==0.9.0", "ifcopenshell==0.9.0.post1", "numpy==2.5.5", "pytest==9.2.0"]
# [tool.uv]
# # what IfcTester brings along for its reports and its own web page, which are not used here; bcf-client is GPL
# override-dependencies = ["bcf-client; sys_platform == 'none'", "odfpy; sys_platform == 'none'", "flask; sys_platform == 'none'", "pystache; sys_platform == 'none'"]
# ///
"""Checks the classification codes in the .ifc file and the check against a buyer's IDS file, on the demo clinic. Free, no network
once uv has the packages. From the project folder, after pnpm install (the codes come from lib/codes.ts):

    uv run --quiet tools/test_ids.py
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import ifcopenshell
import ifcopenshell.util.classification as uc

import check_ids
import to_ifc

ROOT = Path(__file__).resolve().parent.parent
CLINIC = json.loads((ROOT / 'public/samples/clinic.json').read_text())
WANTED = (ROOT / 'public/samples/codes.ids').read_bytes()


def ifc(change='', system='uniclass'):
    """The clinic's file with the codes a person gets by picking a system and giving all rooms one, after `change` (JavaScript on c)."""
    out = subprocess.run(['node', '--input-type=module', '-e', f"""import {{ forIfc }} from './lib/ifc.ts'; import {{ startCodes }} from './lib/codes.ts'; import {{ readFileSync }} from 'node:fs';
        const c = startCodes('{system}'); c.room = 'SL_90_20'; {change}; console.log(JSON.stringify(forIfc(JSON.parse(readFileSync(0, 'utf8')), ['site'], c)))"""],
                         cwd=ROOT, input=json.dumps(CLINIC), capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / 'b.ifc'
        to_ifc.build(json.loads(out.stdout)).write(str(path))
        rules = subprocess.run([sys.executable, '-m', 'ifcopenshell.validate', '--rules', str(path)], capture_output=True, text=True)
        assert '0 error(s) found' in rules.stdout + rules.stderr, rules.stdout + rules.stderr
        return ifcopenshell.open(str(path))


def results(f, raw=WANTED):
    return {s['name']: s for s in check_ids.check(f, raw)['specs']}


# complete: every requirement is met, and on as many parts as the building has
f = ifc("c.rooms['Waiting room'] = 'SL_20_15'")
got = results(f)
assert all(s['result'] == 'met' for s in got.values()), got
doors = sum(o.get('kind') == 'door' or 'sill' not in o for lv in CLINIC['levels'] for o in lv['openings'])
assert got['Doors are coded as doors']['applies'] == doors and got['Rooms have a code for spaces']['applies'] == len(f.by_type('IfcSpace')) > 0
codes = lambda el: {r.ItemReference for r in uc.get_references(el)}
assert all(len(codes(el)) == 1 for c in ('IfcWall', 'IfcDoor', 'IfcWindow', 'IfcSlab', 'IfcSpace') for el in f.by_type(c) if getattr(el, 'PredefinedType', None) != 'LANDING')  # a stair's landing is no floor
by_name = {s.LongName: codes(s) for s in f.by_type('IfcSpace')}
assert by_name.pop('Waiting room') == {'SL_20_15'} and set(map(frozenset, by_name.values())) == {frozenset({'SL_90_20'})}, by_name  # a room's own name comes before the code for all rooms
assert [(c.Name, c.Source, c.Edition) for c in f.by_type('IfcClassification')] == [('Uniclass', 'NBS', 'October 2026')]
print(f'ok  with every code in, all {len(got)} requirements are met ({doors} doors, {len(f.by_type("IfcSpace"))} rooms)')

# one code taken out, or wrong: that requirement fails for each such part, by name, and the others are still met
for change, spec, cls in [("c.door = ''", 'Doors are coded as doors', 'IfcDoor'), ("c.window = 'EF_25_30_25'", 'Windows are coded as windows', 'IfcWindow'), ("c.inside = ''", 'Walls have a code for walls', 'IfcWallStandardCase'),
                          ("c.floor = ''", 'Floors are coded as floors', 'IfcSlab'), ("c.roof = ''", 'The roof is coded as a roof', 'IfcSlab'), ("c.room = ''", 'Rooms have a code for spaces', 'IfcSpace')]:
    got = results(ifc(change))
    assert {n for n, s in got.items() if s['result'] != 'met'} == {spec}, (change, got)
    need = got[spec]['needs'][0]
    assert need['failed'] and all(x['class'] == cls and x['id'] and x['why'] for x in need['first']) and len(need['first']) == min(need['failed'], check_ids.SHOWN), need
    if cls == 'IfcDoor':
        assert need['failed'] == doors and all('floor' in x['name'] for x in need['first']), need  # and which floor it is on
print('ok  with one code taken out or wrong, that requirement alone fails, and each part is named')

# the other system says so, and no system means no codes at all
got = results(ifc("for (const k of ['outside', 'inside', 'door', 'window', 'floor', 'roof', 'room']) c[k] = 'TYPED-1'", 'omniclass'))
assert all(s['result'] == 'not met' and 'do not match' in s['needs'][0]['first'][0]['why'] for s in got.values()), got
plain = ifcopenshell.file.from_string(ifc("for (const k of Object.keys(c)) if (typeof c[k] === 'string' && k !== 'system') c[k] = ''").to_string())
assert not plain.by_type('IfcClassification') and not plain.by_type('IfcRelAssociatesClassification')
print('ok  OmniClass codes do not pass for Uniclass, and with no codes the file has no classification')

# requirements for another version of IFC are not checked, and say so; one that finds nothing it needs is not met
other = WANTED.replace(b'IFC2X3 IFC4', b'IFC4X3_ADD2')
assert other != WANTED and {s['result'] for s in results(plain, other).values()} == {'other version'}
stairs = results(plain, WANTED.replace(b'IFCDOOR', b'IFCTRANSPORTELEMENT'))['Doors are coded as doors']
assert stairs['result'] == 'not met' and 'should' in stairs['note'], stairs

# files that are not IDS, or are made to do harm, are refused in words
for raw, why in [(b'%PDF-1.7 \xff\xfe', 'not text'), (b'<a/>', 'not a valid IDS'), (b'hello', 'not a valid IDS'), (b'', 'not a valid IDS'),
                 (b'<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]>' + WANTED, 'entities'), (WANTED.replace(b' name="Walls have a code for walls"', b''), 'not a valid IDS')]:
    try:
        check_ids.check(plain, raw)
        raise SystemExit(f'opened {raw[:40]}')
    except check_ids.Bad as e:
        assert why in str(e), (str(e), why)
print('ok  other versions are said to be unchecked, and files that are not IDS are refused in words')
