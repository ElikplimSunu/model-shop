# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "pdfplumber==0.11.10", "pypdfium2==5.16.1"]
# ///
"""Self-check for the free text check in read_drawing.py:  uv run --quiet tools/test_text_check.py"""
import sys, tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import read_drawing as rd


def one_page_pdf(text):
    """A minimal PDF with one line of text (empty: no text at all)."""
    content = f'BT /F1 12 Tf 72 720 Td ({text}) Tj ET'.encode() if text else b''
    objs = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
            b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
            b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream']
    out, offsets = bytearray(b'%PDF-1.4\n'), []
    for n, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += b'%d 0 obj\n' % n + o + b'\nendobj\n'
    xref = len(out)
    out += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1) + b''.join(b'%010d 00000 n \n' % x for x in offsets)
    out += b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, xref)
    return bytes(out)


def check(text):
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / 'input.pdf'
        p.write_bytes(one_page_pdf(text))
        return rd.text_check(p)


assert check('2400 6000 6000 6000 20400 FIRST FLOOR PLAN') == 5  # dimensions as text: goes on with them
# under five, the reader looks at the shapes of the words instead (tools/test_seen.py)
assert check('6,000 6.00 FIRST FLOOR PLAN 1:50') == 2
assert check('Scale 1:50 Date 2025.06 A-101') < 5  # a title block only
assert check('') == 0  # no text at all
print('text check: 4 cases pass')
