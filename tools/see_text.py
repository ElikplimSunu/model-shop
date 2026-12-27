"""Reads the words of a drawing whose text was exported as shapes, or that is a scan (used by tools/read_drawing.py).

A small text recogniser (PP-OCRv6 through RapidOCR) runs on this computer, from files that come with its package: nothing is
downloaded and nothing is sent. onnxruntime stays at 1.28.0: from 1.29 on its makers' builds report their use to Microsoft unless told
not to (it is told not to as well, and the process this runs in has no network). What it reads is put on the page as if it had been text all along, so every later step works on.
A misread number would make a building of the wrong size, so scale.adds_up decides whether the numbers can be believed.
"""
import ctypes
import functools
import itertools
import math
import os
import re
import statistics
import unicodedata

import numpy as np

TILE, LAP = 1200, 160  # pixels looked at in one go, and how much two neighbours share
DPI, CLOSER = 150, 2  # dots per inch to find writing at, and how much finer to read it: a door's tag is 6 points high
SURE = 0.8  # below this a reading is thrown away
MOST = 20000  # dots along a sheet at most


@functools.cache
def eyes():
    import logging
    os.environ['ORT_DISABLE_TELEMETRY'] = '1'
    from rapidocr import RapidOCR
    logging.getLogger('RapidOCR').setLevel(logging.ERROR)
    e = RapidOCR(params={'Global.log_level': 'error'})
    return e._load_det_model(), e._load_rec_model()


def same(a, b):
    """Whether two boxes are one line of writing. Two lines under each other, whose boxes touch, are not."""
    w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if w <= 2 or h <= 2:
        return False
    up = all(o[3] - o[1] > 1.3 * (o[2] - o[0]) for o in (a, b))
    return w > 0.5 * min(a[2] - a[0], b[2] - b[0]) if up else h > 0.5 * min(a[3] - a[1], b[3] - b[1])


def joined(boxes):
    """One box for each piece of writing: those that two tiles both saw, or each saw a part of, are put together."""
    out = []
    for b in sorted(boxes):
        while True:
            met = next((o for o in out if same(o, b)), None)
            if not met:
                break
            out.remove(met)
            b = (min(b[0], met[0]), min(b[1], met[1]), max(b[2], met[2]), max(b[3], met[3]))
        out.append(b)
    return out


def ink_of(cut):
    """The box of the letters themselves in a cut-out: lines that run in from its edge, such as the circle round a grid letter, do not count."""
    import cv2
    n, _, stats, _ = cv2.connectedComponentsWithStats(cut.astype(np.uint8), connectivity=8)
    H, W = cut.shape
    kept = [s for s in stats[1:] if s[4] > 2 and s[0] > 0 and s[1] > 0 and s[0] + s[2] < W and s[1] + s[3] < H]
    kept = kept or list(stats[1:])
    return kept and (min(s[0] for s in kept), min(s[1] for s in kept), max(s[0] + s[2] for s in kept), max(s[1] + s[3] for s in kept))


def apart(cut, up):
    """Where a cut-out of numbers falls apart: neighbouring dimensions stand closer together than words do, yet further than figures. As (start, end) along it."""
    box = ink_of(cut)
    if not box:
        return []
    cut = cut[box[1]:box[3], box[0]:box[2]]
    high, along, off = (cut.shape[1], cut.any(axis=1), box[1]) if up else (cut.shape[0], cut.any(axis=0), box[0])
    on = np.flatnonzero(along)
    ends = np.flatnonzero(np.diff(on) > 0.5 * high)
    return [(int(on[a]) + off, int(on[b]) + off + 1) for a, b in zip([0, *(ends + 1)], [*ends, len(on) - 1])]


def bubbles(ink, k):
    """The insides of the drawn circles that hold a letter or a number, 5 to 20 mm across at DPI: (left, top, right, bottom). What finds writing often
    passes over a single letter, and those in bubbles name the grid. The paper inside a circle is a patch of its own, round and as wide as it is high."""
    import cv2
    _, of, stats, middle = cv2.connectedComponentsWithStats((~ink).astype(np.uint8), connectivity=4)
    out, mm = [], DPI / 25.4 * k
    for i, (x, y, w, h, area) in enumerate(stats):
        if not 5 * mm <= max(w, h) + 2 <= 20 * mm or min(w, h) < 0.93 * max(w, h) or not 0.45 < area / (w * h) < 0.82:  # a full circle has 0.785, and the letter takes some
            continue
        r, (yy, xx) = max(w, h) / 2, np.nonzero(of[y:y + h, x:x + w] == i)
        far = np.hypot(xx + 0.5 - w / 2, yy + 0.5 - h / 2)
        turns = np.unique(np.floor(np.arctan2(yy + 0.5 - h / 2, xx + 0.5 - w / 2)[far > r - 2.5] * 8 / np.pi))
        if far.max() < r + 1.5 and len(turns) >= 15:
            out.append((x, y, x + w, y + h))
    return out


def look(im, k=1):
    """Every piece of writing on a picture, found on it at 1/k of its size: (text, left, top, right, bottom of its ink in pixels, whether it runs up the sheet)."""
    from rapidocr.ch_ppocr_rec import TextRecInput
    find, read = eyes()
    full = np.asarray(im.convert('RGB'))
    im = np.asarray(im.convert('RGB').resize((im.width // k, im.height // k), 4)) if k > 1 else full  # 4: each dot the mean of those it covers
    grey, (H, W) = im.min(axis=2), im.shape[:2]
    ink, boxes = grey < 140, []
    for y in range(0, max(1, H - LAP), TILE - LAP):
        for x in range(0, max(1, W - LAP), TILE - LAP):
            if ink[y:y + TILE, x:x + TILE].sum() < 40:
                continue
            tile = np.full((TILE, TILE, 3), 255, np.uint8)
            part = im[y:y + TILE, x:x + TILE]
            tile[:part.shape[0], :part.shape[1]] = part
            got = find(tile[:, :, ::-1].copy())
            for b in got.boxes if got.boxes is not None else []:
                l, t, r, u = b[:, 0].min(), b[:, 1].min(), b[:, 0].max(), b[:, 1].max()
                boxes.append((float(l + x), float(t + y), float(r + x), float(u + y)))
    crops, of = [], []
    H, W = full.shape[:2]
    for l, t, r, u in ([v * k for v in b] for b in joined(boxes)):
        pad = 2 * k
        a, b, c, d = max(0, int(l) - pad), max(0, int(t) - pad), min(W, math.ceil(r) + pad), min(H, math.ceil(u) + pad)
        if c - a < 6 * k or d - b < 6 * k:
            continue
        cut = full[b:d, a:c, ::-1]
        for up in ([False, True] if d - b > 1.3 * (c - a) else [False]):
            crops.append(np.rot90(cut, 3).copy() if up else cut.copy())
            of.append(((a, b, c, d), up))
    held = [tuple(int(v * k) for v in b) for b in bubbles(ink, 1)]
    if not crops and not held:
        return []

    def told(crops, of, least=SURE):
        said, best = read(TextRecInput(img=crops, return_word_box=False)), {}
        for (box, up), text, score in zip(of, said.txts, said.scores):
            text = text.strip()
            if text and score >= least and (box not in best or score > best[box][1]):
                best[box] = text, score, up
        return best
    best, crops, of = told(crops, of) if crops else {}, [], []
    for a, b, c, d in held:
        x, y, r = (a + c) / 2, (b + d) / 2, (c - a) / 2
        if any(abs((o[0] + o[2]) / 2 - x) < 0.6 * r and abs((o[1] + o[3]) / 2 - y) < 0.6 * r for o in best):
            continue
        cut = full[b:d, a:c].copy()
        yy, xx = np.ogrid[:cut.shape[0], :cut.shape[1]]
        cut[np.hypot(xx - (c - a) / 2, yy - (d - b) / 2) > 0.9 * r] = 255  # without the circle itself
        box = ink_of(cut.min(axis=2) < 140)
        if not box or box[3] - box[1] < 0.3 * r or box[2] - box[0] > 1.7 * r:
            continue
        pad = max(4, (box[3] - box[1]) // 4)
        l, t, u, v = max(0, box[0] - pad), max(0, box[1] - pad), min(c - a, box[2] + pad), min(d - b, box[3] + pad)
        one = cut[t:v, l:u, ::-1]
        crops.append(np.concatenate([one] * 3, axis=1)); of.append(((a + l, b + t, a + u, b + v), False))  # what reads lines of writing is surer of FFF than of F
    if crops:
        for box, (text, score, up) in told(crops, of, 0.5).items():  # saying it three times is a check of its own
            text = unicodedata.normalize('NFKC', text).replace(' ', '')
            if re.fullmatch(r"([A-Z]{1,2}\.?\d?|\d{1,2}(\.\d)?)\1\1", text):
                best[box] = text[:len(text) // 3], score, up
    crops, of = [], []
    for box, (text, _, up) in list(best.items()):
        if re.fullmatch(r'[\d., ]{5,}', text):  # one long number may be a row of them
            a, b, c, d = box
            parts = apart(full[b:d, a:c].min(axis=2) < 140, up)
            if len(parts) > 1:
                del best[box]
                for p, q in parts:
                    x = (a, max(b, b + p - 2 * k), c, min(d, b + q + 2 * k)) if up else (max(a, a + p - 2 * k), b, min(c, a + q + 2 * k), d)
                    cut = full[x[1]:x[3], x[0]:x[2], ::-1]
                    crops.append(np.rot90(cut, 3).copy() if up else cut.copy())
                    of.append((x, up))
    if crops:
        best |= told(crops, of)
    area = lambda x: (x[2] - x[0]) * (x[3] - x[1])
    kept = []
    for box in sorted(best, key=area, reverse=True):  # a line of writing found whole, and a piece of it once more
        if not any(max(0, min(box[2], o[2]) - max(box[0], o[0])) * max(0, min(box[3], o[3]) - max(box[1], o[1])) > 0.7 * area(box)
                   and plain(best[box][0]).replace(' ', '') in plain(best[o][0]).replace(' ', '') for o in kept):
            kept.append(box)
    out = []
    for (a, b, c, d), (text, _, up) in ((box, best[box]) for box in kept):
        box = ink_of(full[b:d, a:c].min(axis=2) < 140)
        if box:
            out.append((text, a + int(box[0]), b + int(box[1]), a + int(box[2]), b + int(box[3]), up))
    return out


def words(page):
    """The writing on a page (pypdfium2's), in dots of the picture it was read from: dicts with text, its ink's l, t, r and b, size, up and foot."""
    scale = min(DPI * CLOSER / 72, MOST / max(page.get_size()))
    return words_in(page.render(scale=scale).to_pil(), scale), scale


def upside_down(im, words):
    """Whether a picture lies with its foot at the top: its words then read better turned half round. words: what words_in found on it, right or not."""
    from rapidocr.ch_ppocr_rec import TextRecInput
    full, crops = np.asarray(im.convert('RGB'))[:, :, ::-1], []
    for w in sorted(words, key=lambda w: -max(w['r'] - w['l'], w['b'] - w['t']))[:40]:  # the longest say most: a 0 or an 8 is the same both ways
        cut = full[max(0, int(w['t']) - 3):int(w['b']) + 4, max(0, int(w['l']) - 3):int(w['r']) + 4]
        crops.append(np.rot90(cut, 3).copy() if w['up'] else cut.copy())
    if len(crops) < 4:
        return False
    said = eyes()[1](TextRecInput(img=crops + [np.rot90(c, 2).copy() for c in crops], return_word_box=False))
    sure = np.array([score * min(len(text.strip()), 6) for text, score in zip(said.txts, said.scores)]).reshape(2, -1)
    return bool((sure[1] > 1.1 * sure[0]).sum() > 1.5 * (sure[0] > 1.1 * sure[1]).sum() and sure[1].sum() > 1.1 * sure[0].sum())


def words_in(im, scale):
    """The same from a picture of the page, of `scale` dots to a point."""
    out, k = [], 1 / scale
    for text, l, t, r, b, up in look(im, CLOSER):
        text = plain(text)
        if not text:
            continue
        tall, tail = (r - l if up else b - t), bool(re.search('[gjpqyQ,;()]', text))
        high = 0.72 if re.search(r"[^\Wacegmnopqrsuvwxyz_]|[()'\"/]", text) else 0.53  # a line of small letters only is as high as an x
        size = tall / (high + 0.21 * tail)  # of the font's size: capitals and figures reach 0.72 up, and a tail goes 0.21 below the line
        out.append({'text': text, 'l': l, 't': t, 'r': r, 'b': b, 'up': up, 'size': size * k, 'tail': tail})
    # one lettering has one size, which each word only shows to within a dot or two
    left = list(out)
    while left:
        near = max(([v for v in left if abs(v['size'] / w['size'] - 1) < 0.1] for w in left), key=len)
        size = round(statistics.median(v['size'] for v in near) * 2) / 2 or 0.5
        left = [v for v in left if not any(v is n for n in near)]
        for w in near:
            w['size'] = size
    for w in out:
        w['foot'] = (w['r'] if w['up'] else w['b']) - (0.21 * w['size'] * scale if w['tail'] else 0)
    return out


def plain(text):
    """Text in the letters a PDF's own fonts have."""
    text = text.translate({0x2032: "'", 0x2033: '"', 0x2212: '-', 0xff08: '(', 0xff09: ')', 0xff1a: ':', 0xff0c: ',', 0xd8: '\xd8'})
    return ''.join(c for c in unicodedata.normalize('NFC', text) if c.encode('cp1252', 'ignore')).strip()


def scanned(path):
    """Whether a PDF is only pictures of pages: no page has more than a few drawn lines."""
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(path)
    # a frame and a stamp may be drawn over a scan; the plainest plan has a hundred lines, on the page or in a form on it
    out = all(sum(1 for _ in itertools.islice(page.get_objects(filter=[pdfium.raw.FPDF_PAGEOBJ_PATH], max_depth=4), 40)) < 40 for page in doc)
    doc.close()
    return out


def add_text(source, out, note=lambda i, found: None, told=None):
    """Write `out`: the PDF `source` with the words that can be seen on its pages laid over them as text nobody sees, as a searchable scan has.
    Gives the number of words on each page. told: what words() gives for each page, when that is known already."""
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    doc = pdfium.PdfDocument(source)
    font, counts = raw.FPDFText_LoadStandardFont(doc, b'Helvetica'), []
    for i in range(len(doc)):
        page = doc[i]
        found, scale = told[i] if told else words(page)
        W, H = (round(v * scale) for v in page.get_size())

        def at(x, y):  # from the picture to the page's own coordinates, whichever way round the page is
            px, py = ctypes.c_double(), ctypes.c_double()
            raw.FPDF_DeviceToPage(page, 0, 0, W * 16, H * 16, 0, round(x * 16), round(y * 16), px, py)  # it takes whole dots only
            return px.value, py.value

        for w in found:
            obj = raw.FPDFPageObj_CreateTextObj(doc, font, w['size'])
            code = (w['text'] + '\0').encode('utf-16-le')
            raw.FPDFText_SetText(obj, ctypes.cast(ctypes.create_string_buffer(code), raw.FPDF_WIDESTRING))
            raw.FPDFTextObj_SetTextRenderMode(obj, raw.FPDF_TEXTRENDERMODE_INVISIBLE)
            l, b, r, t = (ctypes.c_float() for _ in range(4))
            raw.FPDFPageObj_GetBounds(obj, l, b, r, t)
            wide = r.value - l.value
            step, left = ctypes.c_float(), l.value
            if len(w['text']) == 1 and raw.FPDFFont_GetGlyphWidth(font, ord(w['text']), w['size'], step) and step.value > 0:
                # a lone letter names a grid line, so it is its middle that counts; how wide it is differs much from font to font
                middle, half = (w['b'] + w['t'], step.value / 2 * scale) if w['up'] else (w['l'] + w['r'], step.value / 2 * scale)
                w.update({'b': middle / 2 + half, 't': middle / 2 - half} if w['up'] else {'l': middle / 2 - half, 'r': middle / 2 + half})
                wide, left = step.value, 0
            if wide <= 0:
                raw.FPDFPageObj_Destroy(obj)
                continue
            foot = w['foot']
            (x0, y0), (x1, y1), (x2, y2) = (at(foot, w['b']), at(foot, w['t']), at(foot - scale, w['b'])) if w['up'] else (at(w['l'], foot), at(w['r'], foot), at(w['l'], foot - scale))
            a, c = (x1 - x0) / wide, (y1 - y0) / wide  # along the word, and up from its foot
            m = raw.FS_MATRIX(a, c, x2 - x0, y2 - y0, x0 - a * left, y0 - c * left)
            raw.FPDFPageObj_TransformF(obj, m)
            raw.FPDFPage_InsertObject(page, obj)
        raw.FPDFPage_GenerateContent(page)
        counts.append(len(found))
        note(i, len(found))
        page.close()
    doc.save(out)
    doc.close()
    return counts
