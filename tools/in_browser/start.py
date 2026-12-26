"""The drawing reader (tools/read_drawing.py --lines) in a browser tab: the same code, with what a tab does not have left out.

worker.mjs runs this once the reader's files are there, then calls read(). There are no processes and no threads in here, and
nothing to shut in: the browser is the wall, and the worker has let go of the network by then.
"""
import argparse, json, shutil, sys, types
from pathlib import Path

sys.modules['shut_in'] = types.ModuleType('shut_in')
import read_drawing as r
import shapely
from shapely.geometry.base import BaseGeometry


class OneByOne:
    """Stands in for the threads."""
    def __init__(self, _): pass
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def map(self, f, items): return [f(i) for i in items]


def see(job, pages, scan):
    raise r.Stop(('this is a scan, a picture of a drawing' if scan else 'this file holds its numbers as shapes, not as text') + ', and what recognises those is too big for a web page. '
                 'Model Shop on your own computer reads it, also with no AI and with nothing sent')


# The browser's build of shapely is an older one (GEOS 3.12), which fails on corners that all but coincide: those are taken out, and it is asked again.
offset = BaseGeometry.buffer
def buffer(self, *a, **k):
    try:
        return offset(self, *a, **k)
    except shapely.errors.GEOSException:
        return offset(self.simplify(1e-6), *a, **k)


r.ThreadPoolExecutor, r.see, BaseGeometry.buffer = OneByOne, see, buffer


def read(folder, tell):
    """Reads the input.pdf or input.dxf in `folder`, telling how far it is; returns the status and the building as JSON."""
    folder = Path(folder)
    (folder / 'all').touch()  # every floor it is sure of, without asking: it is free
    job, a = r.Job(folder, 0), argparse.Namespace(job=folder, boxes=None, only=None, stop_after=None, yes=False, cap=0, lines=True)
    job.save = lambda: tell(json.dumps(job.s))
    try:
        r.run(job, a)
        if job.s['stage'] == 'confirm':  # sure of none: read them all, with what is doubtful said beside each
            a.yes = True
            r.run(job, a)
    except r.Stop as e:
        job.s.update(error=str(e)[0].upper() + str(e)[1:] + '.')
    except MemoryError:
        job.s.update(error='This file needs more memory than a web page may have, so reading it was stopped.')
    except Exception as e:
        job.s.update(error=f'Something went wrong: {type(e).__name__}: {e}')
    return json.dumps({'status': job.s, 'building': job.kept('building.json')})


def forget(folder):
    shutil.rmtree(folder, ignore_errors=True)
