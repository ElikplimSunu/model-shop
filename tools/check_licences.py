# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Reads the licence of everything installed for the app and its tools, and fails on one that is not on the list below.

    pnpm install && uv run --quiet tools/check_licences.py

It also holds LICENCES.md to the code: every model, library, font and sample the code names must be in its tables,
and nothing on the buildings side may say No. The GPU apps are built elsewhere, so their packages are checked by name only.
"""
import ast
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Free to use in a business, and to hand on with their notice. MPL and LGPL parts may be used as they are; a change to them must be shared.
ALLOWED = {'MIT', 'MIT-0', 'MIT-CMU', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'BSL-1.0', 'Zlib', 'Python-2.0', 'PSF-2.0', 'BlueOak-1.0.0',
           'CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'MPL-2.0', 'LGPL-3.0-or-later', 'LGPL-3.0-only'}
# Python packages that say it in words of their own.
WORDS = {'MIT License': 'MIT', 'BSD License': 'BSD-3-Clause', 'BSD3': 'BSD-3-Clause', 'Apache 2.0': 'Apache-2.0', 'Apache Software License': 'Apache-2.0', 'Python Software Foundation License': 'PSF-2.0', 'GNU Lesser General Public License v3 or later (LGPLv3+)': 'LGPL-3.0-or-later'}
# Read by hand, because the package's own field does not say. For that version only: a new one is looked at again.
BY_HAND = {'pypdfium2 5.16.1': 'BSD-3-Clause AND Apache-2.0',  # and PDFium's own parts: its folder BUILD_LICENSES, all permissive
           'pyenergyplus_lbnl 25.2.0': 'BSD-3-Clause'}  # EnergyPlus's licence, in LICENSE.txt; used in a check only


def fine(says):
    """Whether a licence expression can be met with the allowed list: every AND part, and one of each OR."""
    says = re.sub(r'\s+WITH\s+\S+', '', says.replace('(', ' ( ').replace(')', ' ) '))
    parts = re.findall(r'\(|\)|[^\s()]+', says)
    if not parts:
        return False
    out = []
    for i, p in enumerate(parts):
        if p in '()':
            out.append(p)
        elif p in ('AND', 'OR'):
            out.append(p.lower())
        elif i and parts[i - 1] not in ('AND', 'OR', '('):
            return False  # two words in a row: not an expression
        else:
            out.append(str(p in ALLOWED))
    try:
        return bool(eval(' '.join(out), {'__builtins__': {}}))  # only True, False, and, or and brackets are left
    except SyntaxError:
        return False


READ = '''import importlib.metadata as m, json
print(json.dumps([[d.metadata["Name"], d.version, d.metadata.get("License-Expression") or "", d.metadata.get("License") or "",
  [c.split(" :: ")[-1] for c in d.metadata.get_all("Classifier") or [] if c.startswith("License ::")]] for d in m.distributions()]))'''


def python_packages(tool):
    run = lambda *a: subprocess.run(a, cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()
    run('uv', 'sync', '--quiet', '--script', tool)
    found = json.loads(run(run('uv', 'python', 'find', '--script', tool), '-W', 'ignore', '-c', READ))
    for name, version, expression, said, classes in found:
        hand = BY_HAND.get(f'{name} {version}')
        yield f'{name} {version}', hand or expression or (said if fine(said) else '') or WORDS.get(said, '') or ' AND '.join(WORDS.get(c, c) for c in classes) or said[:60] or 'nothing'


def main():
    assert fine('MIT') and fine('(MIT OR GPL-3.0-only)') and fine('Apache-2.0 WITH LLVM-exception AND MIT')
    assert not any(map(fine, ('', 'GPL-3.0-only', 'MIT AND GPL-3.0-only', 'AGPL-3.0', 'Non-Commercial', 'SEE LICENSE IN x', 'UNLICENSED', 'MIT GPL', 'GNU General Public License v3 (GPLv3)')))
    wrong, used = [], {}

    npm = json.loads(subprocess.run(['pnpm', 'licenses', 'list', '--json'], cwd=ROOT, check=True, capture_output=True, text=True).stdout)
    count = 0
    for says, packages in npm.items():
        count += len(packages)
        used[says] = used.get(says, 0) + len(packages)
        if not fine(says):
            wrong += [f"npm: {p['name']} is {says}" for p in packages]
    if count < 100:
        wrong.append(f'only {count} npm packages were found: run pnpm install first')
    print(f'npm: {count} packages')

    for tool in sorted(str(p.relative_to(ROOT)) for p in (ROOT / 'tools').glob('*.py') if re.search(r'^# dependencies = \["', p.read_text(), re.M)):
        found = list(python_packages(tool))
        for name, says in found:
            used[says] = used.get(says, 0) + 1
            if not fine(says):
                wrong.append(f'{tool}: {name} is {says}')
        print(f'{tool}: {len(found)} packages')
        if not found:
            wrong.append(f'{tool}: no packages were found')

    # the page: what the code names must be in it
    page = (ROOT / 'LICENCES.md').read_text()
    buildings, objects = page.split('## Buildings\n')[1].split('## Objects\n')
    rows = lambda part: [[c.strip() for c in line.strip('| \n').split(' | ')] for line in part.splitlines() if line.startswith('| ') and not line.startswith('| Part')]
    for side, part in (('Buildings', buildings), ('Objects', objects)):
        for row in rows(part):
            if len(row) != 4 or not re.match(r'(Yes|No|Ask first|Read its terms)\b', row[3]):
                wrong.append(f'LICENCES.md, {side}: this row does not say Yes, No or Ask first: {row[0]}')
            elif side == 'Buildings' and row[3].startswith(('No', 'Ask')):
                wrong.append(f'LICENCES.md: the buildings side holds something not free for paid use: {row[0]}')
    names = {n.lower() for n in re.findall(r'`([^`]+)`', page)}
    need = {f'public/samples/{p.name}': p.name for p in (ROOT / 'public/samples').iterdir()}
    need |= {f'the font {f}': f for f in re.search(r'import \{ (.+) \} from "next/font/google"', (ROOT / 'app/layout.tsx').read_text())[1].split(', ')}
    for f in (f for group in ('reader', 'dxf') for f in json.loads((ROOT / 'tools/in_browser/files.json').read_text())[group]):
        name = re.split(r'[-.]', f['url'].split('/')[-1])[0]
        need[f'the reader in the browser: {name}'] = 'pyodide' if name == 'python_stdlib' else name
    for f in [*sorted(ROOT.glob('*_modal.py')), ROOT / 'tools/paint_here.py']:
        text = f.read_text()
        for repo in re.findall(r'github\.com/([\w.-]+/[\w.-]+?)(?:\.git)?(?=[\s"@/])', text):
            need[f'{f.name}: {repo}'] = {'Dao-AILab/flash-attention': 'flash_attn'}.get(repo, repo)
        for model in re.findall(r'(?:from_pretrained|snapshot_download|hf_hub_download)\(\s*"([\w.-]+/[\w.-]+)"', text) + re.findall(r'^\w+(?:, \w+)*\s*=\s*"([\w.-]+/[\w.-]+)"', text, re.M):
            need[f'{f.name}: {model}'] = model
        for call in ast.walk(ast.parse(text)):
            if isinstance(call, ast.Call) and getattr(call.func, 'attr', '') == 'pip_install':
                for word in (a.value for a in call.args if isinstance(a, ast.Constant)):
                    if not re.match(r'git\+|https?:', word):
                        name = re.match(r'[\w.-]+', word)[0]
                        need[f'{f.name}: {name}'] = name
    for model in re.findall(r"genai/([\w.-]+/[\w.-]+)'", (ROOT / 'app/api/generate-image/route.ts').read_text()):
        need[f'generate-image: {model}'] = model
    wrong += [f'{where} is not in LICENCES.md' for where, name in need.items() if name.lower() not in names]
    print(f'LICENCES.md: {len(rows(buildings))} rows for buildings, {len(rows(objects))} for objects; {len(need)} names from the code looked up')
    if '-v' in sys.argv:
        print(*sorted(need), sep='\n')

    print('Licences installed: ' + ', '.join(f'{says} ({n})' for says, n in sorted(used.items(), key=lambda u: -u[1])))
    if wrong:
        sys.exit('NOT ALLOWED\n' + '\n'.join(wrong))
    print('ok  every licence is on the list')


if __name__ == '__main__':
    main()
