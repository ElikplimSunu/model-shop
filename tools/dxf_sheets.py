"""Lays a DXF drawing out as sheets, for tools/read_drawing.py, which reads them as it reads a CAD program's own PDF. No AI.

A DXF holds the lines themselves, at full size, with their layers, and the words as words. Here each one is put on a PDF page: every
paper sheet of the file as it would be plotted, or the whole model at one scale. The lines keep their place to the hundredth of
a point, words stay words, and what is on a layer named for walls carries that mark (tools/read_lines.py weighs it, and does
not take the name's word for it). The file's own unit gives the scale of each sheet, to check the written dimensions against.
A DWG is a closed format: the libraries that read it have licences this project cannot take, so its owner saves it as a DXF.
ponytail: colours are not kept, all is black; pictures, 3D bodies and drawings that this file only points to are not drawn.
"""
import json
import math
import os
import re
import statistics
import tempfile
import warnings
from pathlib import Path

WALL = re.compile(r'WALL|PARTITION|MASONRY|BRICKWORK|BLOCKWORK|(?<![A-Z])(MUR|MURS|MURO|MUROS|MURI|WAND|WAENDE|WÄNDE|PAREDE|PAREDES|PARED|CLOISONS?)(?![A-Z])')
NOT_WALL = re.compile(r'PATT|HATCH|HTCH|IDEN|ANNO|TEXT|TXT|DIM|FINI|TILE|PAPER|TAG|NOTE|ELEV|CAB|HEAD|FURN|BASIN|LAMP|LIGHT')
GRID = re.compile(r'(?<![A-Z])(GRID|AXIS|AXES|CENTRE|CENTER|CENTERLINE|CNTR)(?![A-Z])')
UNITS = {1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1.0, 14: 0.1}  # $INSUNITS: inches, feet, mm, cm, m, dm
SIDE = 14000  # points: the largest page a PDF can have is 14400
BROAD = 1.0  # metres: twice an area over its rim, which for a long band is its breadth
CAP = 0.718  # Helvetica's capitals, as a part of its size
MAX_ITEMS = 800_000  # a floor plan has a few thousand lines, a whole tower a few hundred thousand


class Bad(Exception):
    """Why this file cannot be laid out, in words the page can show."""


def is_wall(layer):
    name = (layer or '').upper()
    return bool(WALL.search(name) and not NOT_WALL.search(name))


def _ezdxf():
    """ezdxf, without its search for the computer's fonts: the words are set in the PDF's own Helvetica, and the reader may write nowhere else."""
    old = os.environ.get('XDG_CACHE_HOME')
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as d:
        os.environ['XDG_CACHE_HOME'] = d
        (Path(d) / 'ezdxf').mkdir()
        (Path(d) / 'ezdxf' / 'font_manager_cache.json').write_text(json.dumps({'version': 2, 'font-faces': []}))
        import ezdxf
        from ezdxf.fonts import font_manager  # noqa: F401  it looks for its list once, here
    if old is None:
        del os.environ['XDG_CACHE_HOME']
    else:
        os.environ['XDG_CACHE_HOME'] = old
    return ezdxf


def _painter():
    """The classes that take what ezdxf draws and keep it as plain lines, curves, areas and words."""
    from ezdxf.addons.drawing.backend import Backend
    from ezdxf.addons.drawing.pipeline import RenderPipeline2d
    from ezdxf.fonts import fonts
    from ezdxf.math import Vec2
    from ezdxf.path import Command
    from ezdxf.render.abstract_mtext_renderer import AbstractMTextRenderer
    from reportlab.pdfbase.pdfmetrics import stringWidth

    class Helvetica(fonts.MonospaceFont):
        def text_width_ex(self, text, cap_height, width_factor=1.0):
            return stringWidth(text, 'Helvetica', cap_height / CAP) * width_factor

        def space_width(self):
            return self.text_width_ex(' ', self.measurements.cap_height)

    AbstractMTextRenderer.get_font = lambda self, ctx: Helvetica(ctx.cap_height, ctx.width_factor)  # a paragraph with formatting in it measures its words by itself

    class Words:
        own = Helvetica(1.0)
        def get_font(self, face): return self.own
        def is_stroke_font(self, face): return False
        def get_font_measurements(self, face, cap_height=1.0): return self.own.measurements.scale(cap_height)
        def get_text_line_width(self, text, face, cap_height=1.0): return self.own.text_width_ex(text, cap_height)

    class Keep(Backend):
        """[(kind, points, line width in mm, on a wall layer, dashed)]; kind: line, path, area or the words themselves."""
        def __init__(self):
            super().__init__()
            self.items, self.dashed = [], False

        def add(self, kind, points, p):
            if len(self.items) >= MAX_ITEMS:
                raise Bad(f'this drawing has more than {MAX_ITEMS:,} lines, more than are read. Send the floor plans alone')
            self.items.append((kind, points, p.lineweight, is_wall(p.layer), self.dashed))

        def draw_point(self, pos, p): pass
        def draw_image(self, image, p): pass
        def set_background(self, color): pass
        def clear(self): self.items = []

        def draw_line(self, a, b, p):
            self.add('line', [(a.x, a.y), (b.x, b.y)], p)

        def draw_solid_lines(self, lines, p):
            for a, b in lines:
                self.draw_line(a, b, p)

        def draw_path(self, path, p):
            at, out = path.start, [('m', (path.start.x, path.start.y))]
            for c in path.commands():
                if c.type == Command.MOVE_TO:
                    out.append(('m', (c.end.x, c.end.y)))
                elif c.type == Command.LINE_TO:
                    if is_wall(p.layer):  # a wall drawn as one closed shape: its faces are lines of their own
                        self.draw_line(at, c.end, p)
                    else:
                        out.append(('l', (c.end.x, c.end.y)))
                elif c.type == Command.CURVE4_TO:
                    out.append(('c', (c.ctrl1.x, c.ctrl1.y), (c.ctrl2.x, c.ctrl2.y), (c.end.x, c.end.y)))
                elif c.type == Command.CURVE3_TO:
                    q = c.ctrl
                    c1, c2 = at + (q - at) * (2 / 3), c.end + (q - c.end) * (2 / 3)
                    out.append(('c', (c1.x, c1.y), (c2.x, c2.y), (c.end.x, c.end.y)))
                at = c.end
            if any(o[0] != 'm' for o in out):
                self.add('path', out, p)

        def draw_filled_paths(self, paths, p):
            rings = [[(v.x, v.y) for v in path.control_vertices()] for path in paths]
            self.add('area', [r for r in rings if len(r) > 2], p)

        def draw_filled_polygon(self, points, p):
            self.add('area', [[(v.x, v.y) for v in points.vertices()]], p)

    class Pipeline(RenderPipeline2d):
        text_engine = Words()

        def __init__(self, backend):
            super().__init__(backend)
            self.default_font_face = fonts.FontFace()

        def get_backend_properties(self, properties):  # asked for just before each thing is drawn
            self.backend.dashed = len(properties.linetype_pattern) > 1 or bool(GRID.search(properties.layer.upper()))
            return super().get_backend_properties(properties)

        def draw_text(self, text, transform, properties, cap_height, dxftype='TEXT'):
            text = re.sub(r'[\x00-\x1f]', ' ', text)
            if not text.strip():
                return
            wide = self.text_engine.own.text_width_ex(text, cap_height)
            spots = [Vec2(transform.transform(q)) for q in ((0, 0), (wide, 0), (0, cap_height), (wide / 2, cap_height / 2))]
            if self.clipping_portal.is_active:
                if self.clipping_portal.clip_point(spots[3]) is None:
                    return
                for stage in self.clipping_portal._stages[::-1]:
                    if stage.transform:
                        spots = [Vec2(stage.transform.transform(q)) for q in spots]
            self.backend.add('text', (text, [(q.x, q.y) for q in spots]), self.get_backend_properties(properties))
    return Keep, Pipeline


def _box(items):
    """What the drawing covers, without the few strays that lie far away: a point left at the origin, a block never used."""
    xs, ys = [], []
    for kind, pts, *_ in items:
        for q in (pts if kind == 'line' else [o[-1] for o in pts] if kind == 'path' else [v for r in pts for v in r] if kind == 'area' else pts[1]):
            xs.append(q[0]); ys.append(q[1])
    if not xs:
        return None
    out = []
    for v in (sorted(xs), sorted(ys)):
        n = len(v)
        lo, hi = v[int(0.005 * n)], v[min(n - 1, int(0.995 * n))]
        room = 0.5 * (hi - lo) + 1e-9
        out.append((next(q for q in v if q >= lo - room), next(q for q in reversed(v) if q <= hi + room)))
    return out[0][0], out[1][0], out[0][1], out[1][1]


def _colouring(items, metre):
    """The items without the areas that are too broad to be a wall or a column, by the file's own unit: rooms coloured in by who uses them. In black they
    would hide the plan."""
    from shapely import Polygon, make_valid
    def broad(rings):
        rim = sum(math.dist(a, b) for r in rings for a, b in zip(r, r[1:] + r[:1]))
        parts = [Polygon(r) for r in rings]
        if 2 * sum(p.area for p in parts) <= BROAD * metre * rim:
            return False
        whole = Polygon()
        for p in parts:  # a ring inside a ring is a hole: walls filled in all round a room are not the room
            whole = whole.symmetric_difference(make_valid(p))
        return 2 * whole.area > BROAD * metre * rim
    return [i for i in items if i[0] != 'area' or not broad(i[1])] if metre else items


def _page(c, items, box, k):
    """One page: k points for each of the drawing's units."""
    edge = 20
    x0, y0, x1, y1 = box
    W, H = (x1 - x0) * k + 2 * edge, (y1 - y0) * k + 2 * edge
    c.setPageSize((W, H))
    P = lambda q: ((q[0] - x0) * k + edge, (q[1] - y0) * k + edge)
    inside = lambda q: -edge <= q[0] <= W + edge and -edge <= q[1] <= H + edge
    for kind, pts, wide, wall, dashed in items:
        if kind == 'text':
            text, (o, e, up, _) = pts
            o, e, up = P(o), P(e), P(up)
            size, long = math.dist(o, up) / CAP, math.dist(o, e)
            own = c.stringWidth(text, 'Helvetica', size) if size > 0.1 else 0
            if not inside(o) or not own or not long or size > 5000:
                continue
            u, v = ((e[0] - o[0]) / long, (e[1] - o[1]) / long), ((up[0] - o[0]) / (size * CAP), (up[1] - o[1]) / (size * CAP))
            s = long / own
            t = c.beginText(); t.setFont('Helvetica', size)
            t.setTextTransform(u[0] * s, u[1] * s, v[0], v[1], *o); t.textOut(text); c.drawText(t)
            continue
        if wall:
            c._code.append('/Wall BMC')
        c.setLineWidth(max(0.05, wide * 72 / 25.4)); c.setDash([6, 3] if dashed else []); c.setStrokeGray(0.4 if dashed else 0)  # a dashed line is no face of a wall: grey, as grid lines are plotted
        if kind == 'line':
            a, b = map(P, pts)
            if inside(a) or inside(b):
                c.line(*a, *b)
        else:
            path = c.beginPath()
            for o in (pts if kind == 'path' else [('m' if i == 0 else 'l', q) for r in pts for i, q in enumerate(r)]):
                q = [v for p in o[1:] for v in P(p)]
                {'m': path.moveTo, 'l': path.lineTo, 'c': path.curveTo}[o[0]](*q)
            c.drawPath(path, stroke=kind == 'path', fill=kind == 'area', fillMode=0)
        if wall:
            c._code.append('EMC')
    c.showPage()
    return H, P


def lay_out(source: Path, out: Path):
    """Writes the sheets of a DXF. Returns {'pages': what each page is: 'sheet' or 'model', 'areas': [(page, box in points from the top left,
    points per metre by the file's own unit)], 'missing': the drawings it only points to, 'layers': the wall layers}."""
    ezdxf = _ezdxf()
    from ezdxf import recover
    from ezdxf.addons.drawing import RenderContext
    from ezdxf.addons.drawing.config import BackgroundPolicy, ColorPolicy, Configuration, ImagePolicy, LinePolicy
    from ezdxf.addons.drawing.frontend import UniversalFrontend
    from reportlab.pdfgen.canvas import Canvas
    warnings.filterwarnings('ignore')
    try:
        with open(source, 'rb') as f:
            binary = f.read(18) == b'AutoCAD Binary DXF'
        doc = ezdxf.readfile(source) if binary else recover.readfile(str(source))[0]  # the second mends what a careless program wrote
    except MemoryError:
        raise
    except Exception:
        raise Bad('this file is damaged, or is not really a DXF, so it cannot be opened. Save it as a DXF from the CAD program again')
    metre = UNITS.get(doc.header.get('$INSUNITS', 0))
    metre = metre and 1 / metre  # drawing units in a metre
    Keep, Pipeline = _painter()
    look = Configuration(background_policy=BackgroundPolicy.WHITE, color_policy=ColorPolicy.BLACK, image_policy=ImagePolicy.IGNORE, line_policy=LinePolicy.SOLID,  # a dashed line stays one line
                          hatching_timeout=5, infinite_line_length=1)

    def drawn(layout):
        keep = Keep()
        try:
            UniversalFrontend(RenderContext(doc), Pipeline(keep), config=look).draw_layout(layout)
        except RecursionError:
            raise Bad('this drawing holds a block that holds itself, so it cannot be drawn. Run AUDIT in the CAD program, and save it again')
        return keep.items

    c = Canvas(str(out), invariant=1)
    pages, areas = [], []
    for name in doc.layout_names_in_taborder():
        layout = doc.layout(name)
        if name == 'Model' or not any(vp.dxf.get('status', 1) > 1 for vp in layout.query('VIEWPORT')):
            continue  # a sheet that shows nothing of the model
        items = drawn(layout)
        box = _box(items)
        inch = layout.dxf.get('plot_paper_units', 1) == 0
        k = 72 if inch else 72 / 25.4
        if not box or max(box[2] - box[0], box[3] - box[1]) * k > SIDE or not any(i[0] == 'text' for i in items):
            continue
        H, P = _page(c, items, box, k)
        pages.append('sheet')
        for vp in layout.query('VIEWPORT'):
            if vp.dxf.get('status', 1) > 1 and metre and vp.dxf.view_height > 0:
                (x, y, *_), w, h = vp.dxf.center, vp.dxf.width, vp.dxf.height
                (a, b), (d, e) = P((x - w / 2, y - h / 2)), P((x + w / 2, y + h / 2))
                areas.append((len(pages), [a, H - e, d, H - b], h / vp.dxf.view_height * k * metre))
    items = _colouring(drawn(doc.modelspace()), metre)
    box = _box(items)
    if box:
        wide = max(box[2] - box[0], box[3] - box[1])
        unit = metre or (1000 if wide > 2000 else 100 if wide > 400 else 1)  # not said: only the paper's scale hangs on this guess
        scale = next((s for s in (50, 100, 200, 500, 1000, 2000, 5000) if wide / unit * 1000 / s * 72 / 25.4 <= SIDE), None)
        if scale:
            k = 1000 / unit / scale * 72 / 25.4
            _page(c, items, box, k)
            pages.append('model')
            if metre:
                areas.append((len(pages), None, k * metre))
    if not pages:
        raise Bad('nothing was found to read in this DXF: it has no drawing in it, or only pictures, 3D bodies or drawings it points to')
    c.save()
    missing = sorted({b.block.dxf.get('xref_path', '') or b.name for b in doc.blocks if b.block is not None and b.block.is_xref})
    return {'pages': pages, 'areas': areas, 'missing': [re.split(r'[\\/]', m)[-1] for m in missing], 'layers': sorted({l.dxf.name for l in doc.layers if is_wall(l.dxf.name)})}


def scale_at(said, page, box):
    """Points per metre by the file's own unit, for the plan in this box; None when it is not said."""
    x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    fit = [k for p, b, k in said['areas'] if p == page and (b is None or b[0] <= x <= b[2] and b[1] <= y <= b[3])]
    return statistics.median(fit) if fit else None
