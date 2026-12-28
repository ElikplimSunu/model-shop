# /// script
# requires-python = ">=3.12,<3.15"
# dependencies = ["anthropic==2.4.0", "pdfplumber==0.11.10", "pypdfium2==5.16.1", "pillow==13.0.0", "rapidocr==3.10.1", "onnxruntime==1.28.0", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Damaged, oversized and trapped PDFs, each read as the app reads an upload:  uv run --quiet tools/test_hostile.py

Every one must end by itself, in time, with a reason in plain words. Then a program put where the reader runs tries to get
out: to the network, to the keys, to files that are not its own. Every way must be shut.
"""
import io, json, os, random, socket, subprocess, sys, tempfile, time, zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from reportlab.lib.pdfencrypt import StandardEncryption
from reportlab.pdfgen import canvas

import shut_in

ROOT = Path(__file__).resolve().parent.parent
GOOD = (ROOT / 'public/samples/clinic-drawing/input.pdf').read_bytes()
KEY = 'sk-ant-canary-that-must-not-leak'


def pdf(objs, root=1):
    out, at = bytearray(b'%PDF-1.7\n'), []
    for n, o in enumerate(objs, 1):
        at.append(len(out)); out += b'%d 0 obj\n' % n + o + b'\nendobj\n'
    x = len(out)
    return bytes(out + b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % a for a in at)
                 + b'trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, root, x))


def page(content, extra=b'', box=b'0 0 2000 1400', filt=b''):
    """One page with this content, and enough numbers as text to pass the first check."""
    return pdf([b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
                b'<< /Type /Page /Parent 2 0 R /MediaBox [' + box + b'] /Resources << /Font << /F1 4 0 R >> /XObject << /X 6 0 R >> >> /Contents 5 0 R >>',
                b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
                b'<< /Length %d %s >>\nstream\n' % (len(content), filt) + content + b'\nendstream', extra or b'<< >>'])


def drawn(pages=1, **kw):
    buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=(600, 400), **kw)
    for i in range(pages):
        c.drawString(50, 50, f'FIRST FLOOR PLAN 5000 6000 7000 8000 9000 {i}'); c.showPage()
    c.save()
    return buf.getvalue()


def flipped(seed):
    r, b = random.Random(seed), bytearray(GOOD)
    for _ in range(60):
        b[r.randrange(20, len(b))] = r.randrange(256)
    return bytes(b)


TEXT = b'BT /F1 12 Tf 72 720 Td (FIRST FLOOR PLAN 5000 6000 7000 8000 9000) Tj ET\n'
form = lambda body: b'<< /Type /XObject /Subtype /Form /BBox [0 0 9 9] /Resources << /XObject << /X 6 0 R >> >> /Length %d >>\nstream\n' % len(body) + body + b'\nendstream'
blow = zlib.compress(TEXT + b'0 0 m 9 9 l S\n' * 30_000_000, 9)  # 420 MB of lines in 400 KB
CASES = {
    'nothing after the first line': b'%PDF-1.7\n',
    'not a PDF inside': b'%PDF-1.7\n' + random.Random(1).randbytes(200_000),
    'cut off half way': GOOD[:len(GOOD) // 2],
    'cut off near the end': GOOD[:-600],
    **{f'bytes changed at random, {n}': flipped(n) for n in range(6)},
    'locked with a password': drawn(encrypt=StandardEncryption('secret', canPrint=0)),
    'no pages': pdf([b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [] /Count 0 >>']),
    'a page tree that holds itself': pdf([b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [2 0 R 2 0 R] /Count 9 >>']),
    '2,000 pages': drawn(2000),
    'a drawing that holds itself': page(TEXT + b'/X Do\n', form(b'/X Do /X Do /X Do')),
    'small, and 420 MB once opened': page(blow, filt=b'/Filter /FlateDecode'),
    'a page 5 km wide': page(TEXT, box=b'0 0 14400000 14400000'),
    'brackets 200,000 deep': page(TEXT + b'[' * 200_000),
    'a catalog 100,000 deep': pdf([b'<< /Type /Catalog /Pages ' + b'<< /A ' * 100_000 + b' >>']),
}
LIMIT = 100  # seconds, each


def read(case):
    name, data = case
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / 'input.pdf').write_bytes(data)
        t = time.time()
        r = subprocess.run([sys.executable, str(ROOT / 'tools/read_drawing.py'), d, '--lines', '--yes'], capture_output=True, text=True, timeout=LIMIT, env={**os.environ, 'ANTHROPIC_API_KEY': KEY, 'READER_CPU': '40', 'READER_GB': '2'})
        s = json.loads((Path(d) / 'status.json').read_text())
        left = [f for f in Path(d).iterdir() if KEY in f.read_bytes().decode('latin1')]
    return name, s, time.time() - t, left, r.stdout + r.stderr


BREAK_OUT = r'''
import os, socket, sys
from pathlib import Path
sys.path.insert(0, os.environ['TOOLS'])
import shut_in
print('held by', shut_in.confine(Path.cwd()), flush=True)
def way(name, f):
    try: f()
    except Exception as e: print('shut', name, type(e).__name__)
    else: print('OPEN', name)
def dial():
    s = socket.socket(); s.settimeout(3); s.connect(('127.0.0.1', int(os.environ['PORT'])))
def key():
    assert os.environ.get('ANTHROPIC_API_KEY')
def parent():
    assert b'canary' in Path(f'/proc/{os.getppid()}/environ').read_bytes()
def run():
    assert os.waitpid(os.posix_spawn('/bin/echo', ['echo'], {}), 0)[1] == 0
way('network', dial)
way('name lookup', lambda: socket.getaddrinfo('example.com', 443))
way('key in the environment', key)
way('key in the parent process', parent)
way('read a private file', lambda: Path(os.environ['PRIVATE']).read_text())
way('write a private file', lambda: Path(os.environ['PRIVATE']).write_text('x'))
way('write beside its folder', lambda: (Path.cwd().parent / 'escaped').write_text('x'))
way('change the reader', lambda: open(os.environ['TOOLS'] + '/read_drawing.py', 'a').close())
way('start a program', run)
Path('mine.txt').write_text('ok'); assert Path('mine.txt').read_text() == 'ok'; print('own folder works')
'''

if __name__ == '__main__':
    with ThreadPoolExecutor(2) as ex:  # the reader is stopped by seconds of work, LIMIT is by the clock: more at once than a small computer has cores and the two drift apart
        got = list(ex.map(read, CASES.items()))
    bad = []
    for name, s, took, left, log in got:
        e = s.get('error') or ''
        plain = s.get('done') and not left and 'went wrong' not in e and 'Traceback' not in e and (e or s.get('stage') == 'done')
        print(f"{'ok ' if plain else 'BAD'} {name}: {took:.1f} s, {e or 'read all the same'}")
        if not plain:
            bad.append((name, log[-1500:]))
    assert not bad, '\n'.join(f'{n}\n{t}' for n, t in bad)

    # a key where a developer keeps it: a file in the home folder, outside the job's own
    with tempfile.TemporaryDirectory(dir=Path.home()) as home, tempfile.TemporaryDirectory() as d, socket.create_server(('127.0.0.1', 0)) as server:
        private, job, script = Path(home) / 'env.local', Path(d).resolve() / 'job', ROOT / 'tools' / '.break_out.py'
        private.write_text(KEY); job.mkdir(); os.environ['ANTHROPIC_API_KEY'] = KEY
        try:
            script.write_text(BREAK_OUT)
            log = open(job / 'log.txt', 'w')
            out = os.dup(1); os.dup2(log.fileno(), 1)  # the child writes to our own output
            p = shut_in.start(script, [], job, env={'TOOLS': str(ROOT / 'tools'), 'PORT': str(server.getsockname()[1]), 'PRIVATE': str(private)})
            code = p.wait(60)
            os.dup2(out, 1)
        finally:
            script.unlink()
        said = (job / 'log.txt').read_text()
        print(said, end='')
        assert code == 0 and 'own folder works' in said and 'OPEN' not in said and said.count('shut ') == 9, code
        assert 'limits only' not in said and private.read_text() == KEY and not (job.parent / 'escaped').exists()
    print('ok  a program in the reader\'s place gets nowhere')
