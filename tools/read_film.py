# /// script
# requires-python = "==3.12.*"
# dependencies = ["av==17.1.0", "numpy==2.5.5"]
# ///
"""Reads a film of the walk (lib/mp4.ts) with FFmpeg, a program that did not write it, and says what is in it.

    uv run --quiet tools/read_film.py film.mp4

tools/check_pages.mjs asks it about the films it saves: how many pictures come out and how long they last, how far the picture has
changed from near the beginning to near the end, and how much of two places is dark (the room's name) or yellow (the word that it is imagined)."""
import json
import sys

import av
import numpy as np

with av.open(sys.argv[1]) as film:
    track = film.streams.video[0]
    seen = [(float(p.time), p.to_ndarray(format="rgb24")) for p in film.decode(track)]
    long = float(track.duration * track.time_base)
high, wide, _ = seen[0][1].shape
first, mid, last = (seen[int(len(seen) * at)][1].astype(int) for at in (0.2, 0.5, 0.8))
px = min(wide, high) * 0.024  # the letters are this high (app/components/Film.tsx)


def share(x0, y0, x1, y1, those):
    part = mid[int(y0):int(y1) + 1, int(x0):int(x1) + 1]
    return float(those(part[..., 0], part[..., 1], part[..., 2]).mean())


print(json.dumps({
    "wide": wide, "high": high, "long": long, "pictures": len(seen), "rising": all(a[0] < b[0] for a, b in zip(seen, seen[1:])),
    "changed": float(np.abs(first[..., 0] - last[..., 0]).mean()),
    "dark": share(px * 1.6, high - px * 3, px * 6, high - px * 1.6, lambda r, g, b: (r < 110) & (g < 110) & (b < 110)),
    "yellow": share(wide - px * 12, px * 1.5, wide - px * 2, px * 5, lambda r, g, b: (r > 200) & (g > 180) & (b < 160)),
}))
