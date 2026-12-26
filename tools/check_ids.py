# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["ifctester==0.9.0", "ifcopenshell==0.9.0.post1"]
# [tool.uv]
# # what IfcTester brings along for its reports and its own web page, which are not used here; bcf-client is GPL
# override-dependencies = ["bcf-client; sys_platform == 'none'", "odfpy; sys_platform == 'none'", "flask; sys_platform == 'none'", "pystache; sys_platform == 'none'"]
# ///
"""Checks an .ifc file against a buyer's own requirements, written as an IDS file (buildingSMART's Information Delivery Specification).

    uv run --quiet tools/check_ids.py building.ifc buyer.ids          # in words; ends with 1 if something is not met
    uv run --quiet tools/check_ids.py building.ifc buyer.ids --json   # for the app

The checking is done by IfcTester. Free, and nothing is sent anywhere.
"""
import json
import re
import sys
from pathlib import Path

import ifcopenshell
import ifcopenshell.util.element as ue
from ifctester import ids

SHOWN = 20  # failures named for each requirement; the rest are counted


class Bad(Exception):
    """An IDS file that cannot be used, with a reason a person can read."""


def read(raw):
    if re.search(rb'<!\s*(DOCTYPE|ENTITY)', raw, re.I):  # no IDS needs one, and it can make a small file huge or point at other files
        raise Bad('This file defines its own XML entities, which an IDS file never needs, so it was not opened.')
    try:
        text = raw.decode('utf-8-sig').strip()
    except UnicodeDecodeError:
        raise Bad('This file is not text in UTF-8, so it is not an IDS file.')
    if not text.startswith('<'):  # the reader would take plain words for the address of a file to open
        raise Bad('This is not a valid IDS file: it is not XML.')
    try:
        ids.get_schema().validate(text)
        return ids.from_string(text)
    except Exception as e:
        why = getattr(e, 'reason', None) or str(e).strip().split('\n')[0]
        raise Bad(f'This is not a valid IDS file (version 1.0): {str(why)[:300]}')


def name(el):
    kind, on = el.is_a().removeprefix('Ifc'), None if el.is_a('IfcTypeObject') or not el.is_a('IfcObject') else ue.get_aggregate(el) if el.is_a('IfcSpace') else ue.get_container(el)
    words = ' '.join(str(v) for v in (getattr(el, 'Name', None) or kind, getattr(el, 'LongName', None)) if v)
    return {'class': el.is_a(), 'name': ', '.join(str(v) for v in (words, getattr(el, 'Tag', None), getattr(on, 'Name', None)) if v), 'id': getattr(el, 'GlobalId', None)}


def check(f, raw):
    wanted = read(raw)
    wanted.validate(f, should_filter_version=True)
    out = []
    for s in wanted.specifications:
        use = s.get_usage()
        spec = {'name': s.name, 'about': s.description or None, 'use': use, 'applies': len(s.applicable_entities), 'needs': []}
        if not s.is_ifc_version:
            out.append(spec | {'result': 'other version', 'note': f"It is for {' or '.join(s.ifcVersion)} files, and this one is {f.schema_identifier}. Nothing was checked."})
            continue
        for r in s.requirements:
            bad = [name(x['element']) | {'why': x['reason']} for x in r.failures]
            spec['needs'].append({'says': r.to_string('requirement', s, r), 'failed': len(bad), 'first': bad[:SHOWN]})
        if use == 'prohibited' and s.applicable_entities:
            spec['note'] = 'The file has some, and there should be none.'
        elif not s.applicable_entities:
            spec['note'] = 'The file has nothing of this kind' + (', and it should.' if use == 'required' else ', so there was nothing to check.')
        out.append(spec | {'result': 'met' if s.status else 'not met'})
    return {'title': wanted.info.get('title') or 'Requirements', 'version': f.schema_identifier, 'specs': out}


if __name__ == '__main__':
    path, wanted, as_json = sys.argv[1], sys.argv[2], '--json' in sys.argv[3:]
    try:
        r = check(ifcopenshell.open(path), Path(wanted).read_bytes())
    except Bad as e:
        print(json.dumps({'error': str(e)}) if as_json else e)
        sys.exit(0 if as_json else 2)
    if as_json:
        print(json.dumps(r))
        sys.exit()
    print(f"{r['title']} ({r['version']})")
    for s in r['specs']:
        print(f"{s['result']:>13}  {s['name']}: {s['applies']} checked. {s.get('note', '')}")
        for n in s['needs']:
            if n['failed']:
                print(f"{'':15}{n['says']}: {n['failed']} without")
                for x in n['first']:
                    print(f"{'':17}{x['class']} {x['name']}: {x['why']}")
    sys.exit(any(s['result'] == 'not met' for s in r['specs']))
