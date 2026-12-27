# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.4.3"]
# ///
"""Checks the energy model file (lib/gbxml.ts) in ESP-r, a third program, with a reader of its own for this format.

    uv run --quiet tools/check_espr.py /tmp/espr

The folder is where ESP-r is installed. It has to be built from source (github.com/ESP-rCommunity/ESP-rSource, V13.3.15), so this check is run by
hand and not on GitHub:  bash Install --silent --noX --xml --complex -d /tmp/espr
With gfortran 10 or newer, -fallow-argument-mismatch has to be added to FFLAGS in its Install script.

ESP-r opens each file as the app writes it. Its rooms are compared with the building's own numbers: how many, their volume, and the area of the windows
and doors. Then it runs a whole year on the demo building. The materials and the weather are ESP-r's own defaults, so the result of the year means nothing."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT, ESPR = Path(__file__).resolve().parent.parent, Path(sys.argv[1]).resolve()


def node(code, given=''):
    return subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT, input=given, capture_output=True, text=True, check=True).stdout


def run(tool, *args, answers='', cwd=None):
    r = subprocess.run([ESPR / 'bin' / tool, '-mode', 'text', *map(str, args)], input=answers, capture_output=True, text=True, errors='replace', cwd=cwd, timeout=60)
    assert r.returncode == 0, (r.stdout + r.stderr)[-2000:]
    return r.stdout


def arrow(p):
    """A flat shape's area, as an arrow that stands on it."""
    return sum((np.cross(a, b) for a, b in zip(p, np.roll(p, -1, 0))), np.zeros(3)) / 2


def open_in_espr(b, folder):
    """The rooms as ESP-r understood them: name -> (volume, how far from closed, window area outside, door area outside)."""
    given, model = Path(folder) / 'b.xml', Path(folder) / 'model'
    given.write_text(node("import { toGbXml } from './lib/gbxml.ts'; import { readFileSync } from 'node:fs'; process.stdout.write(toGbXml(JSON.parse(readFileSync(0, 'utf8'))))", json.dumps(b)), encoding='utf-8')
    # it asks what the rooms are used for (b: nothing) and how to save each one's walls (b: in the current format)
    said = run('ecnv', '-if', 'gbxml', '-in', given, '-of', 'esp', '-out', model, answers='b\n\n\n' + 'b\n' * 2000)
    assert 'Processing of silent file complete' in said and 'BEYOND' not in said and 'NOT RECOGNIZED' not in said, said[-2000:]
    rooms = {}
    for f in sorted(model.glob('zones/*.geo')):
        text = f.read_text(errors='replace')
        at = np.array([[float(v) for v in l.split(',')[1:]] for l in re.findall(r'^\*vertex[^#\n]*', text, re.M)])
        sides = [at[[int(i) - 1 for i in l.split(',')[2:]]] for l in re.findall(r'^\*edges[^#\n]*', text, re.M)]
        kinds = [l.split(',') for l in re.findall(r'^\*surf,[^#\n]*', text, re.M)]
        assert len(sides) == len(kinds) > 3, f
        size = [arrow(p) for p in sides]
        open_ = lambda what: sum(np.linalg.norm(a) for a, k in zip(size, kinds) if what in k[4:6] and 'EXTERIOR' in k)
        rooms[f.stem] = (sum(a @ p[0] for a, p in zip(size, sides)) / 3, float(np.linalg.norm(sum(size))), open_('WINDOW'), open_('DOOR'))
    return rooms, next(model.glob('cfg/*.cfg'))


if __name__ == '__main__':
    clinic = json.loads((ROOT / 'public/samples/clinic-drawing/building.json').read_text())
    samples = json.loads(node("import { SAMPLES } from './lib/building.ts'; console.log(JSON.stringify(SAMPLES))"))
    for b in [clinic, *samples]:
        with tempfile.TemporaryDirectory() as d:
            energy = json.loads(node("import { energyOf } from './lib/gbxml.ts'; import { readFileSync } from 'node:fs'; console.log(JSON.stringify(energyOf(JSON.parse(readFileSync(0, 'utf8'))).spaces))", json.dumps(b)))
            rooms, cfg = open_in_espr(b, d)
            holes = [(q.get('kind') or ('window' if 'sill' in q else 'door'), q['width'] * q['height']) for lv in b['levels'] for q in lv.get('openings', []) if q['wall'] < len(lv['outline'])]
            want = [len(energy), sum(s['volume'] for s in energy), 0, *(sum(a for k, a in holes if k == kind) for kind in ('window', 'door'))]
            got = [len(rooms), *np.array(list(rooms.values())).sum(0)]
            assert np.allclose(want, got, atol=0.1), (b['name'], want, got)
            print(f"ok  ESP-r opens {b['name']}: {got[0]} rooms, {got[1]:.1f} m3, all closed, {got[3]:.2f} m2 of windows and {got[4]:.2f} m2 of outside doors, as in the numbers")
            if b is clinic:
                run('clm', '-file', cfg.parent / 'weather', '-act', 'asci2bin', 'silent', ESPR / 'climate/clm67.a')
                text = re.sub(r'^\*clm .*', f"*clm {cfg.parent / 'weather'}", cfg.read_text(errors='replace'), flags=re.M)
                text = re.sub(r'^\*sps .*', '*sps    1  11   1   1   4   0', re.sub(r'^\*set .*', '*set   11   1   1   4   0   1   1  31  12  year', text, flags=re.M), flags=re.M)
                cfg.write_text(re.sub(r'^\*sblr .*', '*sblr year.res', text, flags=re.M))
                said = run('bps', '-file', cfg.name, '-p', 'year', 'silent', cwd=cfg.parent)
                assert 'Saved building result-set' in said and (cfg.parent / 'year.res').stat().st_size > 1e6, said[-2000:]
                print('ok  ESP-r runs a whole year on it')
