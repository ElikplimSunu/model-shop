# /// script
# requires-python = "==3.11.*"
# dependencies = ["ifcopenshell==0.8.5", "behave==1.2.6", "django==5.2.4", "lark-parser==0.12.0", "mpmath==1.3.0", "networkx==3.4.2", "numpy==2.2.6", "pandas==2.3.1", "pydantic==2.11.7", "pydot==4.0.1",
#   "pyparsing==3.2.3", "pyproj==3.7.1", "pyspellchecker==0.8.3", "pytest==8.4.1", "python-dotenv==1.1.1", "rtree==1.4.0", "shapely==2.1.1", "sqlalchemy==2.0.42", "sqlalchemy-utils==0.41.2", "tabulate==0.9.0", "python-ranges==1.2.2"]
# ///
"""Runs buildingSMART's own rules for .ifc files, the ones behind validate.buildingsmart.org, on the files tools/to_ifc.py writes. By hand, not on GitHub: it takes minutes.

    git clone --recurse-submodules https://github.com/buildingSMART/ifc-gherkin-rules
    uv run --quiet tools/check_rules.py ifc-gherkin-rules [file.ifc ...]     # no files: the buildings of tools/check_ifc.py, each in both kinds of file

It prints each error and warning once, with the number of files that have it, and fails if there is an error. This is their rules on this computer. It is not their service, and no certificate."""
import json
import os
import subprocess
import sys
import tempfile
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

GROUPS = ('CRITICAL', 'IMPLEMENTER_AGREEMENT', 'INFORMAL_PROPOSITION', 'INDUSTRY_PRACTICE')


def check(rules, file):
    """What is wrong with one file: (how bad, the rule, what it wants). A process of its own, because their code keeps what it has seen."""
    with tempfile.TemporaryDirectory() as d:  # their code calls itself gherkin_rules
        (Path(d) / 'gherkin_rules').symlink_to(rules)
        sys.path.insert(0, d)
        import gherkin_rules.main as g
        found = set()
        for args in (['ifcopenshell.simple_spf'], ['ifcopenshell.validate', '--rules', '--fields']):
            p = subprocess.run([sys.executable, '-m', *args, file], capture_output=True, text=True)
            if p.returncode:
                found.add(('ERROR', args[0], (p.stdout + p.stderr)[-300:]))
        for group in GROUPS:
            for x in g.run(filename=file, rule_type=g.RuleType[group], execution_mode=g.ExecutionMode.TESTING):
                if x.get('severity') in ('ERROR', 'WARNING'):
                    found.add((x['severity'], x['feature'], str(x.get('expected'))))
                for e in x.get('caught_exceptions', []):
                    if e['error_type'] != 'NoneType' and 'protocol_errors' not in json.dumps(e):
                        found.add(('NOT RUN', e['feature'], f"their rule stopped: {e['error_type']}"))
    return file, found


if __name__ == '__main__':
    rules, files = Path(sys.argv[1]).resolve(), sys.argv[2:]
    with tempfile.TemporaryDirectory() as d:
        if not files:
            subprocess.run(['uv', 'run', '--quiet', str(Path(__file__).with_name('check_ifc.py')), '--write', d], check=True)
            files = sorted(map(str, Path(d).glob('*.ifc')))
        said = defaultdict(list)
        with ProcessPoolExecutor(max(1, os.cpu_count() - 1), max_tasks_per_child=1) as pool:
            for file, found in pool.map(check, [rules] * len(files), files):
                for x in found:
                    said[x].append(Path(file).name)
    for (how, rule, want), where in sorted(said.items()):
        print(f'{how}  {rule}: {want}  ({len(where)} of {len(files)} files, such as {where[0]})')
    print(f"{len(files)} files, {sum(how == 'ERROR' for how, *_ in said)} kinds of error")
    sys.exit(any(how == 'ERROR' for how, *_ in said))
