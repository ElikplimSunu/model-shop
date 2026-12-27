"""A drawing as it comes back from an office scanner, for tools/benchmark.py and tools/test_scans.py: a picture of each page, laid down a
little askew, with folds, uneven light, grain and specks of dust, and saved as a JPEG. Always the same for the same seed."""
import io

import numpy as np
from PIL import Image


def scan(source, out, dpi=200, turn=1.2, seed=1, colour=False, side=0, fold_at=0.5):
    """Write `out`, a PDF of pictures. turn: degrees askew. side: quarter turns, for a sheet fed in sideways. fold_at: how far down the sheet its level fold lies."""
    import cv2
    import pypdfium2 as pdfium
    rng, doc, pages = np.random.default_rng(seed), pdfium.PdfDocument(source), []
    for page in doc:
        im = np.asarray(page.render(scale=dpi / 72).to_pil().convert('RGB')).astype(np.float32)
        if not colour:
            im = im @ np.array([0.299, 0.587, 0.114], np.float32)
        h, w = im.shape[:2]
        im = cv2.warpAffine(im, cv2.getRotationMatrix2D((w / 2, h / 2), turn, 1), (w, h), flags=cv2.INTER_LINEAR, borderValue=(255, 255, 255))
        im = cv2.GaussianBlur(im, (0, 0), 0.5)
        light = np.full((h, w), 236, np.float32)
        fold = lambda n, at: 45 * np.exp(-((np.arange(n) - at) / (0.03 * dpi)) ** 2)
        for at in (w / 4, w / 2, 3 * w / 4):
            light -= fold(w, at)[None, :]
        light -= fold(h, h * fold_at)[:, None]
        light += cv2.resize(rng.normal(0, 6, (12, 16)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
        im = 30 + im / 255 * ((light[..., None] if colour else light) - 30) + rng.normal(0, 7, im.shape).astype(np.float32)
        im[rng.random((h, w)) < 0.0003] = 40
        jpeg = io.BytesIO()
        Image.fromarray(np.rot90(np.clip(im, 0, 255).astype(np.uint8), side)).save(jpeg, 'JPEG', quality=75)
        pages.append(Image.open(jpeg))
    doc.close()
    pages[0].save(out, 'PDF', resolution=dpi, save_all=True, append_images=pages[1:])
