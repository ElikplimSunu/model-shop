# /// script
# requires-python = ">=3.12"
# dependencies = ["ezdxf==1.4.5", "reportlab==5.1.0", "shapely==2.2.0", "numpy==2.5.5"]
# ///
"""Draws a Model Shop building as a CAD-style PDF drawing set: the reader's job backwards.

    uv run --quiet tools/draw_building.py building.json drawings.pdf      # or drawings.dxf: the same sheets, side by side in the model

One A2 sheet per level at 1:50 (1:100 or 1:200 for bigger plans): walls as pairs of lines, doors with their swing,
windows, furniture in a thin line, stairs, room names and numbers, grid lines in bubbles, dimensions in millimetres as real text, the level
mark and a title block. The building's own numbers are then the exact answers for the drawing, so a reading of it can
be scored without anyone checking by hand, and the drawing is ours to show. Beside the PDF it writes
<name>.boxes.json, where each plan sits, so read_drawing.py --boxes can skip its paid step 1.
A door with no swing in the numbers takes the one that hits the least. Doors and windows with a tag carry it on the plan and get a
row in the door or window schedule on the last sheet.
With how={'views': 'long'} (or 'short') there are elevations of the four sides and a section too, their storeys marked FIRST FLOOR +3.20 (or 3.200 (1F)).
"""
import json
import math
import sys
from pathlib import Path

from reportlab.lib.units import mm
from reportlab.pdfgen.canvas import Canvas
from shapely import unary_union
from shapely.geometry import LineString, Point, Polygon

from curves import Curve

W, H = 594 * mm, 420 * mm  # A2, landscape
WALL, THIN, GRID = 0.6, 0.25, 0.2  # line weights in points: cut walls heavy, everything else light
LEFT, TOP, AWAY, BUBBLE = 25 * mm, 30 * mm, 42 * mm, 5 * mm  # the bubbles' distance from the sheet's edge and from the plan; their radius


def walls_of(b, lv):
    o = lv['outline']
    return [(o[i], o[(i + 1) % len(o)], (lv.get('sides') or {i: b['wallThickness']})[i]) for i in range(len(o))] + [(w[0], w[1], w[2] if len(w) > 2 else b['wallThickness']) for w in lv.get('walls') or []]


def along(a, z):
    """Unit vectors along the wall and to its left, and its length."""
    n = math.dist(a, z)
    u = ((z[0] - a[0]) / n, (z[1] - a[1]) / n)
    return u, (-u[1], u[0]), n


def strip(a, u, v, s0, s1, half):
    P = lambda s, d: (a[0] + u[0] * s + v[0] * d, a[1] + u[1] * s + v[1] * d)
    return Polygon([P(s0, -half), P(s1, -half), P(s1, half), P(s0, half)])


def turned(f):
    """A fitting's own (across, back) coordinates to plan coordinates."""
    r = math.radians(f.get('rot', 0))
    return lambda s, e: (f['at'][0] + s * math.cos(r) - e * math.sin(r), f['at'][1] + s * math.sin(r) + e * math.cos(r))


def corners(f):
    w, d = f['size']
    return [turned(f)(*q) for q in ((-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2))]


def as_shapes(c, x, y, s, size):
    """Words as filled outlines, as some CAD exports write them: they look the same and hold no text."""
    from fontTools.pens.basePen import BasePen
    from fontTools.ttLib import TTFont
    import reportlab
    font = as_shapes.font = getattr(as_shapes, 'font', None) or TTFont(Path(reportlab.__file__).parent / 'fonts' / 'Vera.ttf')
    glyphs, names, k = font.getGlyphSet(), font.getBestCmap(), size / font['head'].unitsPerEm
    path, at = c.beginPath(), [x - sum(glyphs[names[ord(ch)]].width for ch in s if ord(ch) in names) * k / 2]

    class Pen(BasePen):
        def _moveTo(self, p): path.moveTo(at[0] + p[0] * k, y + p[1] * k)
        def _lineTo(self, p): path.lineTo(at[0] + p[0] * k, y + p[1] * k)
        def _curveToOne(self, *q): path.curveTo(*(v for p in q for v in (at[0] + p[0] * k, y + p[1] * k)))
        def _closePath(self): path.close()
    for ch in s:
        if ord(ch) in names:
            g = glyphs[names[ord(ch)]]; g.draw(Pen(glyphs)); at[0] += g.width * k
    c.drawPath(path, stroke=0, fill=1)


def written(v, how):
    """A length in metres as this office writes it: 6000, 600 (cm), 19'-8 1/4" or 19' 8¼"."""
    units = how.get('units', 'mm')
    if not units.startswith('ft'):
        return str(round(v * (100 if units == 'cm' else 1000)))
    n = round(v / 0.0254 * 8)  # to an eighth of an inch
    ft, inch, part = n // 96, n % 96 // 8, n % 8
    d = math.gcd(part, 8)
    over = f'{part // d}/{8 // d}' if part else ''
    if units == 'ft spaced':  # 19' 8 1/4"
        return f"{ft}' {inch}{' ' + over if over else ''}\""
    if units == 'ft signs':  # 19’-8¼”
        return f"{ft}\u2019-{inch}{ {'1/2': chr(189), '1/4': chr(188), '3/4': chr(190)}.get(over, ' ' + over if over else '')}\u201d"
    return f"{ft}'-{inch}{' ' + over if over else ''}\""


PENS = {'A-WALL': (0.86, 0.86, 0.86), 'A-WALL-PATT': (0.5, 0.5, 0.5), 'A-DOOR': (1, 0, 0), 'A-GLAZ': (0, 1, 1), 'A-FURN': (0, 1, 0), 'A-GRID': (0.5, 0.62, 1), 'A-ANNO-DIMS': (1, 0.75, 0), 'S-COLS': (1, 0, 1)}


def in_pens(c, pens):
    """Everything drawn from here on takes the colour of its layer, in one line weight, as a CAD program prints without a plot style."""
    base = type(c)

    class Pens(base):
        def __setattr__(self, name, value):
            super().__setattr__(name, value)
            if name == 'layer':
                base.setStrokeColorRGB(self, *pens.get(value, (0, 0, 0)))
                base.setLineWidth(self, 0.7)

        def setStrokeGray(self, *a): pass
        def setLineWidth(self, w): pass
    c.__class__ = Pens


def draw_level(c, b, lv, level, sheet, scale, how={}):
    # how: another office's habits (tools/benchmark.py): hatch, fill, weight, finish, swings, tags, every, columns, units (mm, cm, ft, ft spaced, ft signs), dims (walls: from wall to wall, not grid to grid; both), inner_dims, crowd, outlined, pens (a colour for each layer), views (elevations and a section), marks (False: no level mark on the plans), turn (degrees the plan stands at on its sheet, its words level unless words is 'along'), glass (3: a window is three lines), posts (metres: two posts in every wide window), tags 'along' (turned to run along their wall), panels (walls of 6 cm or less stand as closed panels between their doors, those of 3 cm or less as one line), pale (the outside walls drawn in grey), beams, bands (a floor pattern in the first room), pictured (the door schedule drawn, not a table), stated (no grid and no dimensions, only words that give the scale), bar (nor those: only a scale bar in feet, in the corner of the sheet; 'rows': and under the plan two rows of dimensions as surveyors letter them, each line broken for its number and the rows as far apart as the two lines of a wall), frame (millimetres: the sheet's frame is two lines, so far apart), skins (metres in from the outer face: the lines between the layers of the outside walls), scale (100 for 1:100, when it is not to be the largest that fits), zones (letters and numbers along the sheet's border)
    heavy = how.get('weight', WALL)
    if how.get('pens') and type(c) is Canvas:
        in_pens(c, how['pens'])
    k = 1000 * mm / scale  # points per metre
    walls = walls_of(b, lv)
    curves = {c['wall']: Curve(*walls[c['wall']][:2], c['bow']) for c in lv.get('curves') or []}
    pts = [p for l in b['levels'] for p in l['outline']] + [w.at(w.length * i / 24) for w in curves.values() for i in range(25)]
    x0, y0, x1, y1 = min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts)
    P = lambda x, y: (LEFT + AWAY + (x - x0) * k, H - TOP - AWAY - (y1 - y) * k)

    def line(p, q, w, dash=()):
        c.setLineWidth(w); c.setDash(*([list(dash)] if dash else [[]])); c.line(*P(*p), *P(*q))

    lean, middle, stand = how.get('turn', 0), P((x0 + x1) / 2, (y0 + y1) / 2), ((W - 95 * mm) / 2, H / 2 + 8 * mm)
    if lean:  # about the middle of the sheet, left of the title block
        c.saveState(); c.translate(*stand); c.rotate(lean); c.translate(-middle[0], -middle[1])

    def text(x, y, s, size, angle=None, font='Helvetica'):  # centred on x, y (points); level on the sheet, or along the plan at an angle to it
        c.saveState(); c.translate(x, y); c.rotate(-lean if angle is None and how.get('words') != 'along' else angle or 0); c.setFont(font, size); as_shapes(c, 0, -0.36 * size, s, size) if how.get('outlined') else c.drawCentredString(0, -0.36 * size, s); c.restoreState()

    c.layer = 'A-DOOR'
    # walls: the union of their bodies less the openings, each edge its own line, as CAD programs export them
    loose = {i for i, w in enumerate(walls) if how.get('panels') and w[2] <= 0.06}
    body = unary_union([Polygon(curves[i].strip(-t / 2, curves[i].length + t / 2, t / 2)) if i in curves else strip(a, *along(a, z)[:2], -t / 2, along(a, z)[2] + t / 2, t / 2) for i, (a, z, t) in enumerate(walls) if i not in loose])
    def arc(w, s0, s1, d, wide):  # along a curved wall, d to its left
        (x, y), q = P(*w.c), (w.r + w.side * d) * k
        c.setLineWidth(wide); c.setDash([]); c.arc(x - q, y - q, x + q, y + q, math.degrees(w.angle(s0)), math.degrees(w.angle(s1) - w.angle(s0)))
    busy = unary_union([body.buffer(-0.01)] + [Polygon(corners(f)) for f in lv.get('fixtures') or []])
    holes, sides = [], {}
    for i, o in enumerate(lv.get('openings') or []):
        a, z, t = walls[o['wall']]
        u, v, _ = along(a, z)
        bent = curves.get(o['wall'])
        if bent:  # a door in a curved wall is flat, from jamb to jamb
            p, q = bent.at(o['at']), bent.at(o['at'] + o['width'])
            u, v, _ = along(p, q)
            a = p[0] - u[0] * o['at'], p[1] - u[1] * o['at']
        holes.append(Polygon(bent.strip(o['at'], o['at'] + o['width'], t / 2 + 0.01)) if bent else strip(a, u, v, o['at'], o['at'] + o['width'], t / 2 + 0.01))
        Q = lambda s, d: (a[0] + u[0] * s + v[0] * d, a[1] + u[1] * s + v[1] * d)
        s0, s1 = o['at'], o['at'] + o['width']
        if o.get('kind') == 'door' or 'sill' not in o:
            if how.get('swings') is False or how.get('every') and i % how['every'] == 1:
                continue  # a gap in the wall is all there is
            hung = o.get('door')
            if hung in ('sliding', 'folding'):  # two leaves side by side in the wall, or a zigzag; no swing
                m, w = (s0 + s1) / 2, o['width']
                for (p, d), (q, e) in ((((s0, 0.03), (m + 0.05, 0.03)), ((m - 0.05, -0.03), (s1, -0.03))) if hung == 'sliding' else
                                       [((s0 + w * j / 4, w / 4 * (j % 2)), (s0 + w * (j + 1) / 4, w / 4 * ((j + 1) % 2))) for j in range(4)]):
                    line(Q(p, d), Q(q, e), THIN * 1.5)
                continue
            pair = hung == 'double' or (not hung and o['width'] >= 1.5)
            swing = lambda side, flip: unary_union([Point(Q(h, side * t / 2)).buffer(o['width'] / (2 if pair else 1)) for h in ((s0, s1) if pair else (s1,) if flip else (s0,))]) \
                .intersection(strip(Q(0, side * t / 2), u, (v[0] * side, v[1] * side), s0, s1, o['width']))
            # its own swing, or else the one that hits the least: walls, furniture, other doors
            side, flip = ((1 if o['opens'] == 'left' else -1, o.get('hinge') == 'end') if o.get('opens') else
                          min(((d, f) for d in (1, -1) for f in ((False,) if pair else (False, True))), key=lambda q: round(swing(*q).intersection(busy).area, 3)))
            busy = busy.union(swing(side, flip))
            sides[i] = side
            leaves = [(s0, s1), (s1, s0)] if pair else [(s1, s0)] if flip else [(s0, s1)]
            for hinge, end in leaves:
                r = abs(end - hinge) / (2 if pair else 1)
                face = side * t / 2
                tip, shut = Q(hinge, face + side * r), Q(hinge + math.copysign(r, end - hinge), face)
                line(Q(hinge, face), tip, THIN * 1.5)
                centre = P(*Q(hinge, face))
                ang = lambda p: math.degrees(math.atan2(P(*p)[1] - centre[1], P(*p)[0] - centre[0]))
                turn = (ang(tip) - ang(shut) + 180) % 360 - 180
                c.setLineWidth(THIN); c.setDash([]); c.arc(centre[0] - r * k, centre[1] - r * k, centre[0] + r * k, centre[1] + r * k, ang(shut), turn)
        else:
            c.layer = 'A-GLAZ'
            for d in (-t / 2, 0, t / 2) if how.get('glass') == 3 else (-t / 2, -0.02, 0.02, t / 2):
                arc(bent, s0, s1, d, THIN) if bent else line(Q(s0, d), Q(s1, d), THIN)
            if how.get('posts') and o['width'] >= 1.2 and not bent:
                for m in (s0 + o['width'] / 3, s0 + o['width'] * 2 / 3):
                    e, h = how['posts'] / 2, t / 2
                    for p, q in (((m - e, -h), (m + e, -h)), ((m - e, h), (m + e, h)), ((m - e, -h), (m - e, h)), ((m + e, -h), (m + e, h)), ((m - e, -h), (m + e, 0)), ((m - e, 0), (m + e, h))):
                        line(Q(*p), Q(*q), THIN)
            c.layer = 'A-DOOR'
    c.layer = 'A-WALL'
    cut = body.difference(unary_union(holes)) if holes else body
    for poly in getattr(cut, 'geoms', [cut]):
        for ring in (poly.exterior, *poly.interiors):
            q = list(ring.simplify(1e-6).coords)
            face = lambda p, r: next(((w, d) for i, w in curves.items() for d in (walls[i][2] / 2, -walls[i][2] / 2) if math.dist(p, r) < 0.1 and all(abs(math.dist(w.c, e) - w.r - w.side * d) < 1e-6 for e in (p, r))), None)
            runs = []  # the short pieces of a curve's face, put together again as one arc
            for p, r in zip(q, q[1:]):
                f = face(p, r)
                if f and runs and runs[-1][0] == f and math.dist(runs[-1][2], p) < 1e-9:
                    runs[-1][2], runs[-1][3] = r, runs[-1][3] + math.dist(p, r)
                else:
                    runs.append([f, p, r, math.dist(p, r)])
            for f, p, r, _ in runs:
                if not f:
                    m = ((p[0] + r[0]) / 2, (p[1] + r[1]) / 2)
                    if any(abs(LineString(walls[i][:2]).distance(Point(m)) - walls[i][2] / 2) < 0.01 for i in how.get('pale', ())):
                        c.setStrokeColorRGB(0.6, 0.6, 0.6)
                    line(p, r, heavy); c.setStrokeColorRGB(0, 0, 0) if how.get('pale') else None; continue
                w, d = f
                arc(w, w.along(p)[0], w.along(r)[0], d, heavy)

    for i in sorted(loose):  # each panel between two doors is a shape of its own; glass is one line
        a, z, t = walls[i]
        u, v, n = along(a, z)
        stops = sorted((o['at'], o['at'] + o['width']) for o in lv.get('openings') or [] if o['wall'] == i)
        free = LineString([a, z]).difference(unary_union([body, *(strip(q[0], *along(*q[:2])[:2], 0, along(*q[:2])[2], q[2] / 2) for j, q in enumerate(walls) if j in loose and j != i)]))
        for g in getattr(free, 'geoms', [free]):
            s0, s1 = sorted((e[0] - a[0]) * u[0] + (e[1] - a[1]) * u[1] for e in (g.coords[0], g.coords[-1]))
            for lo, hi in zip([s0, *(e for _, e in stops)], [*(e for e, _ in stops), s1]):
                lo, hi = max(lo, s0), min(hi, s1)
                if hi - lo > 0.02:
                    Q = lambda s, d: P(a[0] + u[0] * s + v[0] * d, a[1] + u[1] * s + v[1] * d)
                    c.setLineWidth(THIN); c.setDash([])
                    if t <= 0.03:
                        c.line(*Q(lo, 0), *Q(hi, 0)); continue
                    path = c.beginPath(); path.moveTo(*Q(lo, -t / 2)); [path.lineTo(*Q(*q)) for q in ((hi, -t / 2), (hi, t / 2), (lo, t / 2))]; path.close(); c.drawPath(path)

    def lines_in(area, w):
        for g in getattr(area, 'geoms', [area]):
            if g.geom_type == 'LineString' and g.length > 0.01:
                for p, q in zip(g.coords, g.coords[1:]):
                    line(p, q, w)
    c.layer = 'A-WALL-PATT'
    if how.get('hatch'):  # slanted lines close together inside the walls
        (l, m, r, n), gap = cut.bounds, how['hatch'] * math.sqrt(2)
        for i in range(int((r - l + n - m) / gap) + 1):
            lines_in(cut.intersection(LineString([(l + i * gap - (n - m), m), (l + i * gap, n)])), 0.1)
    if how.get('fill'):
        c.setFillGray(how['fill'])
        path = c.beginPath()
        for poly in getattr(cut, 'geoms', [cut]):
            for ring in (poly.exterior, *poly.interiors):
                path.moveTo(*P(*ring.coords[0])); [path.lineTo(*P(*p)) for p in ring.coords[1:]]; path.close()
        c.drawPath(path, stroke=0, fill=1, fillMode=0); c.setFillGray(0)
    if how.get('finish'):  # plaster or tiles: a thin line beside every wall face, stopping at the openings
        lines_in(cut.buffer(how['finish'], join_style='mitre').boundary.difference(unary_union(holes).buffer(how['finish'] + 0.02) if holes else Polygon()), THIN)

    if how.get('skins'):  # the outside walls in their layers: each line so far in from the outer face, all the way round but for the doors and windows
        shell = unary_union([strip(a, *along(a, z)[:2], -t / 2, along(a, z)[2] + t / 2, t / 2) for a, z, t in walls[:len(lv['outline'])]])
        for deep in how['skins']:
            lines_in(LineString(Polygon(shell.exterior).buffer(-deep, join_style='mitre').exterior.coords).difference(unary_union(holes)), THIN)

    c.layer = 'A-FURN'
    for f in lv.get('fixtures') or []:
        (w, d), F, ring = f['size'], turned(f), corners(f)
        c.setLineWidth(THIN); c.setDash([])
        path = c.beginPath(); path.moveTo(*P(*ring[0])); [path.lineTo(*P(*p)) for p in ring[1:]]; path.close(); c.drawPath(path)
        if f['kind'] == 'stair':
            n = max(1, round((f['to'] - f['from']) / 0.175))
            for j in range(1, n):
                line(F(-w / 2, d / 2 - d * j / n), F(w / 2, d / 2 - d * j / n), THIN)
        elif f['kind'] in ('chair', 'armchair', 'sofa', 'wc'):  # the back
            line(F(-w / 2, d / 2 - 0.12), F(w / 2, d / 2 - 0.12), THIN)
        elif f['kind'] in ('basin', 'sink'):
            c.ellipse(*P(f['at'][0] - 0.15, f['at'][1] - 0.12), *P(f['at'][0] + 0.15, f['at'][1] + 0.12))

    rooms = lv.get('rooms') or []
    if how.get('beams'):  # overhead, from wall to wall over every third room: its two lines are broken by what stands under it
        for room in rooms[1::3]:
            x, y = room['at']
            free = LineString([(x - 60, y - 0.7), (x + 60, y - 0.7)]).difference(body)
            g = next((g for g in getattr(free, 'geoms', [free]) if g.bounds[0] < x < g.bounds[2]), None)
            if g is not None and g.length < 30 and all(g.distance(LineString(walls[i][:2])) > 0.3 for i in loose):  # not over the front of the cubicles
                (s, _), (e, _) = sorted((g.coords[0], g.coords[-1]))
                for d in (0, how['beams']):
                    for lo, hi in ((0, 0.38), (0.42, 0.8), (0.84, 1)):
                        line((s + (e - s) * lo, y - 0.7 + d), (s + (e - s) * hi, y - 0.7 + d), THIN)
    if how.get('bands') and rooms:  # slanted stripes on the floor of the first room, each as thick as a wall
        x, y = rooms[0]['at']
        mat = Polygon([(x - 1.2, y - 1.2), (x + 1.2, y - 1.2), (x + 1.2, y + 1.2), (x - 1.2, y + 1.2)])
        for i in range(-3, 4):
            for d in (0, how['bands']):
                e = (i * 0.4 + d) * math.sqrt(2)
                lines_in(mat.intersection(LineString([(x - 3 + e, y - 3), (x + 3 + e, y + 3)])), THIN)

    c.layer, up = 'A-ANNO-TEXT', (math.sin(math.radians(lean)), math.cos(math.radians(lean))) if how.get('words') != 'along' else (0, 1)  # up on the sheet
    for r in lv.get('rooms') or []:  # the name over the number, centred together on the label's point
        x, y = P(*r['at'])
        both = r.get('name') and r.get('number')
        if r.get('name'):
            text(x + up[0] * (5 if both else 0), y + up[1] * (5 if both else 0), r['name'], 8)
        if r.get('number'):
            text(x - up[0] * (5 if both else 0), y - up[1] * (5 if both else 0), r['number'], 7)

    for i, o in enumerate(lv.get('openings') or []):  # tags: a door's on the side it does not open to, a window's outside the building
        if o.get('tag') and how.get('tags', True) and not (how.get('every') and i % how['every'] == 2):
            a, z, t = walls[o['wall']]
            u, v, _ = along(a, z)
            if o['wall'] in curves:
                w = curves[o['wall']]
                p, q = w.at(o['at']), w.at(o['at'] + o['width'])
                u, v, _ = along(p, q)
                a = p[0] - u[0] * o['at'], p[1] - u[1] * o['at']
            s, d = o['at'] + o['width'] / 2, -sides.get(i, 1) * (t / 2 + 0.28)
            if o.get('kind') != 'door' and Polygon(lv['outline']).contains(Point(a[0] + u[0] * s + v[0] * d, a[1] + u[1] * s + v[1] * d)):
                d = -d
            text(*P(a[0] + u[0] * s + v[0] * d, a[1] + u[1] * s + v[1] * d), o['tag'], 6, *([90] if how.get('tags') == 'along' and abs(u[1]) > 0.7 else []))

    c.layer = 'A-GRID'
    # grid lines in their bubbles, and the dimensions between them
    grids = [] if how.get('stated') or how.get('bar') else b.get('grids') or []
    ups = sorted((g for g in grids if g.get('x') is not None), key=lambda g: g['x'])
    across = sorted((g for g in grids if g.get('y') is not None), key=lambda g: g['y'])
    bx, by = LEFT, H - TOP
    c.setStrokeGray(0.4)
    for g in ups:
        x = P(g['x'], 0)[0]
        c.setLineWidth(GRID); c.setDash([12, 3, 2, 3]); c.line(x, by - BUBBLE, x, P(0, y0)[1] - 8 * mm)
    for g in across:
        y = P(0, g['y'])[1]
        c.setLineWidth(GRID); c.setDash([12, 3, 2, 3]); c.line(bx + BUBBLE, y, P(x1, 0)[0] + 8 * mm, y)
    c.setStrokeGray(0); c.setDash([]); c.setLineWidth(THIN)
    for g in ups:
        c.circle(P(g['x'], 0)[0], by, BUBBLE); text(P(g['x'], 0)[0], by, g['name'], 14)
    for g in across:
        c.circle(bx, P(0, g['y'])[1], BUBBLE); text(bx, P(0, g['y'])[1], g['name'], 14)

    c.layer = 'A-ANNO-DIMS'
    def dims(at, stops, vertical):  # a row of dimensions: a line, a tick at each stop, the number above the middle
        c.setLineWidth(THIN)
        for s, e in zip(stops, stops[1:]):
            p, q = (P(0, s)[1], P(0, e)[1]) if vertical else (P(s, 0)[0], P(e, 0)[0])
            c.line(*((at, p, at, q) if vertical else (p, at, q, at)))
            for m in (p, q):
                c.line(*((at - 3, m - 3, at + 3, m + 3) if vertical else (m - 3, at - 3, m + 3, at + 3)))
            text(*((at - 5, (p + q) / 2) if vertical else ((p + q) / 2, at + 5)), written(e - s, how), 7, 90 if vertical else 0)
    for stops, vertical, near, far in (([g['x'] for g in ups], False, by - 14 * mm, by - 8 * mm), ([g['y'] for g in across], True, bx + 14 * mm, bx + 8 * mm)):
        if how.get('dims'):  # from face to face of the walls that reach this side of the building
            k0, top = (1, 0) if vertical else (0, 1)
            edge = min(p[0] for p in pts) if vertical else max(p[1] for p in pts)
            met = {a[k0] for a, z, t in walls if abs(a[k0] - z[k0]) < 1e-6 and min(abs(a[top] - edge), abs(z[top] - edge)) < 1e-6}
            faces = sorted({round(m + d * t / 2, 4) for m in met for a, z, t in walls if a[k0] == z[k0] == m for d in (-1, 1)})
            dims(near + (0 if how['dims'] == 'walls' else -5 * mm if not vertical else 5 * mm), [f for i, f in enumerate(faces)], vertical)
            if how['dims'] == 'walls':
                continue
        if len(stops) > 1:
            dims(near, stops, vertical)
            dims(far, [stops[0], stops[-1]], vertical)

    if how.get('bar') == 'rows':
        low = P(0, y0)[1]
        stops = sorted({round(p[0] + d, 3) for a, z, t in walls if abs(a[0] - z[0]) < 1e-6 and min(a[1], z[1]) < y0 + 1e-6 for p, d in ((a, -t / 2), (a, t / 2))})
        c.setLineWidth(THIN)
        for row, ends in ((5 * mm, [stops[0], *stops[2:-2:2], stops[-1]]), (11 * mm, [stops[0], stops[-1]])):
            for s in ends:
                c.line(P(s, 0)[0], low - 2 * mm, P(s, 0)[0], low - row - 1.5 * mm)
            for s, e in zip(ends, ends[1:]):
                p, q, words = P(s, 0)[0], P(e, 0)[0], written(e - s, {'units': 'ft'})
                half = 2.4 * len(words)
                c.line(p, low - row, (p + q) / 2 - half, low - row); c.line((p + q) / 2 + half, low - row, q, low - row)
                text((p + q) / 2, low - row, words, 7)

    c.layer = 'S-COLS'
    if how.get('columns'):  # one at every crossing of the grid inside the building
        for g in ups:
            for h in across:
                s = how['columns'] / 2
                if Polygon(lv['outline']).buffer(0.01).contains(Point(g['x'], h['y'])):
                    x, y = P(g['x'] - s, h['y'] - s); c.setFillGray(0.3); c.rect(x, y, 2 * s * k, 2 * s * k, fill=1); c.setFillGray(0)
    c.layer = 'A-ANNO-DIMS'
    if how.get('inner_dims'):  # and one across every room, near its lower wall
        for room in lv.get('rooms') or []:
            x, y = room['at']
            free = LineString([(x - 60, y - 1.6), (x + 60, y - 1.6)]).difference(body)
            for g in getattr(free, 'geoms', [free]):
                (s, h), (e, _) = g.coords[0], g.coords[-1]
                if s < x < e and e - s < 30:
                    p, q = P(s, h), P(e, h)
                    c.setLineWidth(THIN); c.setDash([]); c.line(*p, *q); text((p[0] + q[0]) / 2, p[1] + 5, written(e - s, how) if str(how.get('units')).startswith('ft') else str(round((e - s) * 1000)), 6)
    c.layer = 'A-FURN'
    if how.get('crowd'):  # shelves along the walls: pairs of lines that are not walls
        for room in (lv.get('rooms') or [])[::2]:
            x, y = room['at']
            for d in (0, 0.3, 0.6):
                line((x - 0.9, y + 1.1 + d), (x + 0.9, y + 1.1 + d), THIN)

    c.layer = 'A-ANNO-TEXT'
    # level mark, in the middle of nothing: under the plan, with the drawing's name
    foot, edge = P(0, y0)[1] - 18 * mm, P(x1, y0)
    box = [bx - 2 * BUBBLE, foot - 6 * mm, edge[0] + 12 * mm, by + 2 * BUBBLE]
    if lean:
        c.restoreState(); a, lean = math.radians(lean), 0
        at = [(stand[0] + (x - middle[0]) * math.cos(a) - (y - middle[1]) * math.sin(a), stand[1] + (x - middle[0]) * math.sin(a) + (y - middle[1]) * math.cos(a)) for x in box[::2] for y in (box[1] + 20 * mm, box[3])]
        foot = min(y for _, y in at) - 6 * mm
        box = [min(x for x, _ in at), foot - 6 * mm, max(x for x, _ in at), max(y for _, y in at)]
    text(stand[0] if how.get('turn') else middle[0], foot, f"{lv['name'].upper()} PLAN", 12, font='Helvetica-Bold')
    if how.get('stated'):  # no grid and no dimensions: only words say how large it is
        text(stand[0] if how.get('turn') else middle[0], foot - 5 * mm, f'SCALE 1:{scale}', 8)
    if how.get('bar'):  # 0 to 15 feet, the pieces black by turns
        ft = 0.3048 * 1000 / scale * mm
        x, y = W - 105 * mm - 15 * ft, 16 * mm
        c.setLineWidth(WALL); c.rect(x, y, 15 * ft, 2 * mm)
        for lo, hi, up in ((0, 1, 0), (1, 2, 1), (2, 3, 0), (3, 4, 1), (4, 5, 0), (5, 10, 1), (10, 15, 0)):
            c.rect(x + lo * ft, y + up * mm, (hi - lo) * ft, mm, fill=1)
        for n in (0, 5, 10, 15):
            text(x + n * ft, y + 5 * mm, str(n), 8)
        text(x + 7.5 * ft, y - 3 * mm, 'SCALE OF FEET', 7)
    if how.get('marks', True):
        text(stand[0] - 60 * mm if how.get('turn') else P(x0 + 1.5, 0)[0], foot, '\u00b10.00' if abs(level) < 1e-9 else ('+' if level > 0 else '-') + written(abs(level), how) if str(how.get('units')).startswith('ft') else f'{level:+.2f}', 9)
    if how.get('zones'):  # A to D down the sheet and 6 to 1 along it, as on many American sheets
        for i in range(6):
            text(10 * mm + (i + 0.5) * (W - 20 * mm) / 6, H - 5 * mm, str(6 - i), 9)
        for i in range(4):
            text(5 * mm, H - 10 * mm - (i + 0.5) * (H - 20 * mm) / 4, 'DCBA'[i], 9)
    # title block
    tx = W - 95 * mm
    c.setLineWidth(WALL); c.rect(10 * mm, 10 * mm, W - 20 * mm, H - 20 * mm); c.line(tx, 10 * mm, tx, H - 10 * mm)
    if how.get('frame'):  # its two lines stand as far apart as those of a wall
        c.setLineWidth(1.2 * WALL); c.rect(*(v * mm for v in (10 - how['frame'], 10 - how['frame'])), W - (20 - 2 * how['frame']) * mm, H - (20 - 2 * how['frame']) * mm)
    for i, (label, value) in enumerate((('PROJECT', b['name']), ('DRAWING', f"{lv['name']} plan"), ('SCALE', 'as the bar shows' if how.get('bar') else f'1:{scale} at A2'), ('SHEET', f'A-{101 + sheet}'),
                                        ('NOTE', 'A made-up building, drawn by Model Shop'), ('UNITS', f"Dimensions in {how.get('units', 'mm')}, levels in {'feet' if str(how.get('units')).startswith('ft') else 'm'}"))):
        y = H - 25 * mm - i * 16 * mm
        if how.get('outlined'):
            as_shapes(c, tx + 40 * mm, y - 6 * mm, value, 9)
            continue
        c.setFont('Helvetica', 6); c.drawString(tx + 5 * mm, y, label)
        c.setFont('Helvetica', 11); c.drawString(tx + 5 * mm, y - 6 * mm, value)
    return [max(0, box[0]), max(0, H - box[3]), min(W, box[2]), min(H, H - box[1])]  # left, top, right, bottom, from the page's top


def schedule_of(b):
    """The door and window schedules, as rows of text: one row for each tag. Sizes in millimetres."""
    kinds = {}
    for lv in b['levels']:
        for o in lv.get('openings') or []:
            if o.get('tag'):
                kinds.setdefault(o['tag'], []).append(o)
    mm_ = lambda v: str(round(v * 1000))
    name = {'single': 'Single swing', 'double': 'Double swing', 'sliding': 'Sliding', 'folding': 'Folding'}
    doors = [[tag, mm_(o[0]['width']), mm_(o[0]['height']), name.get(o[0].get('door'), '-'), str(len(o))] for tag, o in sorted(kinds.items()) if o[0].get('kind') == 'door']
    windows = [[tag, mm_(o[0]['width']), mm_(o[0]['height']), mm_(o[0].get('sill', 0)), str(len(o))] for tag, o in sorted(kinds.items()) if o[0].get('kind') != 'door']
    return [t for t in (['DOOR SCHEDULE', ['MARK', 'WIDTH', 'HEIGHT', 'TYPE', 'NO. OFF'], *doors], ['WINDOW SCHEDULE', ['MARK', 'WIDTH', 'HEIGHT', 'SILL', 'NO. OFF'], *windows]) if len(t) > 2]


def draw_schedules(c, tables):
    row, wide, y = 9 * mm, 32 * mm, H - 40 * mm
    for title, *rows in tables:
        c.setFont('Helvetica-Bold', 12); c.drawString(LEFT, y, title)
        y -= 5 * mm
        c.setLineWidth(THIN); c.setDash([])
        for i in range(len(rows) + 1):
            c.line(LEFT, y - i * row, LEFT + wide * len(rows[0]), y - i * row)
        for j in range(len(rows[0]) + 1):
            c.line(LEFT + j * wide, y, LEFT + j * wide, y - len(rows) * row)
        for i, cells in enumerate(rows):
            for j, t in enumerate(cells):
                c.setFont('Helvetica-Bold' if i == 0 else 'Helvetica', 9); c.drawString(LEFT + j * wide + 2 * mm, y - i * row - 6 * mm, t)
        y -= len(rows) * row + 20 * mm


def draw_pictures(c, tables, how):
    """The door schedule as an office draws it: each door as it looks, its mark over it and its size written along it."""
    title, _, *rows = tables[0]
    c.setFont('Helvetica-Bold', 12); c.drawString(LEFT, H - 40 * mm, title)
    k, step = 1000 * mm / 25, 90 * mm  # 1:25
    for i, (tag, w, h, *_) in enumerate(rows):
        x, y, wide, tall = LEFT + 15 * mm + i % 5 * step, H - 160 * mm - i // 5 * 130 * mm, int(w) / 1000 * k, int(h) / 1000 * k
        c.setFont('Helvetica', 9); c.drawString(x, y + tall + 12 * mm, tag)
        c.setLineWidth(WALL); c.rect(x, y, wide, tall); c.setLineWidth(THIN); c.rect(x + 4, y + 4, wide - 8, tall - 8)
        c.line(x, y - 6 * mm, x + wide, y - 6 * mm); c.line(x - 6 * mm, y, x - 6 * mm, y + tall)
        for p, q in ((x, y - 6 * mm), (x + wide, y - 6 * mm), (x - 6 * mm, y), (x - 6 * mm, y + tall)):
            c.line(p - 3, q - 3, p + 3, q + 3)
        c.setFont('Helvetica', 7); c.drawCentredString(x + wide / 2, y - 6 * mm + 3, written(int(w) / 1000, how))
        c.saveState(); c.translate(x - 6 * mm - 3, y + tall / 2); c.rotate(90); c.drawCentredString(0, 0, written(int(h) / 1000, how)); c.restoreState()


def draw_views(c, b, how):
    """Elevations of the four sides, two over two, unless `cut`, and a section through the middle, each with its level lines marked at both ends."""
    slab, floors, z = b.get('slab', 0.2), [], b.get('base', 0)
    for lv in b['levels']:
        floors.append((lv['name'], z, lv)); z += lv['height'] + slab
    r = b.get('roof')  # pitched: as lib/building.ts has it, and `parts`, the rectangles it stands on, each with the way its ridge runs
    storeys = [(n, v) for n, v, _ in floors] + ([('Eaves', r['eaves']), ('Ridge', r['ridge'])] if r else [('Roof', z)])
    z = r['ridge'] if r else z
    pts = [p for _, _, lv in floors for p in lv['outline']]
    lo, hi = [min(p[k] for p in pts) for k in (0, 1)], [max(p[k] for p in pts) for k in (0, 1)]
    wide, high = max(hi[0] - lo[0], hi[1] - lo[1]), z - floors[0][1]
    scale = next(s for s in (50, 100, 200, 500) if 2 * (wide * 1000 / s + 90) * mm < W and 2 * (high * 1000 / s + 50) * mm < H)
    k = 1000 * mm / scale

    def words(x, y, s, size=8, font='Helvetica'):  # from x to the right
        if how.get('outlined'):
            as_shapes(c, x + len(s) * size * 0.3, y - 0.36 * size, s, size)
        else:
            c.setFont(font, size); c.drawString(x, y - 0.36 * size, s)

    def said(name, v):
        if how['views'] == 'short':
            t = f'{abs(v):.3f}'
            return ('\u00b1' if not v else '-' if v < 0 else '') + t + f" ({name.upper() if name in ('Eaves', 'Ridge') else 'RF' if name == 'Roof' else 'GF' if name.startswith('Ground') else str(1 + ['First', 'Second', 'Third', 'Fourth'].index(name.split()[0])) + 'F'})"
        sign = '\u00b1' if not v else '+' if v > 0 else '-'
        return f"{name.upper()}  {sign}{written(abs(v), how) if str(how.get('units')).startswith('ft') else f'{abs(v):.2f}'}"

    def frame(ox, oy, length, title):  # the level lines with their marks, and the drawing's name
        for name, v in storeys:
            y = oy + (v - floors[0][1]) * k
            c.setLineWidth(GRID); c.setDash([12, 3, 2, 3]); c.line(ox - 8 * mm, y, ox + length * k + 8 * mm, y); c.setDash([])
            for x in (ox - 40 * mm, ox + length * k + 10 * mm):
                words(x, y + 4, said(name, v), 7)
        words(ox + length * k / 2 - 15 * mm, oy - 12 * mm, title, 10)

    def box(x, y, w, h, line=THIN):
        c.setLineWidth(line); c.setDash([])
        for q in ((x, y, x + w, y), (x, y + h, x + w, y + h), (x, y, x, y + h), (x + w, y, x + w, y + h)):
            c.line(*q)

    def slopes(X, run, way):  # the roof as a side shows it, what stands in front hiding what is behind
        o, t = r.get('overhang', 0.4) + b['wallThickness'] / 2, 0.2  # t: how thick it is, straight down
        parts = r.get('parts') or [[[*lo, *hi], r.get('along', 'x' if hi[0] - lo[0] >= hi[1] - lo[1] else 'y')]]
        halves = [(q[3] - q[1] if along == 'x' else q[2] - q[0]) / 2 for q, along in parts]
        fall, near = (r['ridge'] - t - r['eaves']) / max(halves), Polygon()
        face = lambda q: -max(way[0] * q[0], way[0] * q[2], way[1] * q[1], way[1] * q[3]) if way[0] + way[1] > 0 else min(q[0], q[2]) if way[0] else min(q[1], q[3])
        for (q, along), half in sorted(zip(parts, halves), key=lambda p: (round(face(p[0][0]), 3), -p[1])):
            a, z_ = q[run], q[run + 2]
            foot, top = r['eaves'] + t - fall * o, r['eaves'] + t + fall * half
            if how.get('plain'):  # its outline without its slopes, as some sheets have it
                continue
            if (along == 'x') == (run == 1):  # end on
                up = [(a - o, foot), ((a + z_) / 2, top), (z_ + o, foot)]
                lines = [up, [(x, y - t) for x, y in up]]
            else:
                up = [(a - o, foot), (a + half, top), (z_ - half, top), (z_ + o, foot)] if r.get('hip') else [(a - o, foot), (a - o, top), (z_ + o, top), (z_ + o, foot)]
                lines = [up]
            shape = Polygon([*up, *((x, y - t) for x, y in ((up[-1], up[0]) if len(up) == 4 else reversed(up)))])
            for line in (*lines, [up[0], (up[0][0], foot - t)], [up[-1], (up[-1][0], foot - t)], *([[(up[0][0], foot - t), (up[-1][0], foot - t)]] if len(up) == 4 else [])):
                left = LineString(line).difference(near)
                for piece in getattr(left, 'geoms', [left]):
                    q_ = list(piece.coords)
                    for (x0, y0), (x1, y1) in zip(q_, q_[1:]):
                        c.line(X(x0), oy + (y0 - floors[0][1]) * k, X(x1), oy + (y1 - floors[0][1]) * k)
            near = near.union(shape).union(Polygon(up)).union(Polygon([up[0], up[-1], (up[-1][0], 0), (up[0][0], 0)]))

    c.layer = 'A-ELEV'
    for i, (title, way) in enumerate(() if how.get('cut') else (('SOUTH ELEVATION', (0, -1)), ('NORTH ELEVATION', (0, 1)), ('WEST ELEVATION', (-1, 0)), ('EAST ELEVATION', (1, 0)))):
        run = 0 if way[0] == 0 else 1  # which plan coordinate runs along this side
        flip = way in ((0, 1), (-1, 0))  # seen from outside, plan's left may be on the right
        ox, oy = W / 2 * (i % 2) + 45 * mm, H - (high * k + 25 * mm) - (H / 2) * (i // 2)
        length = hi[run] - lo[run]
        frame(ox, oy, length, title)
        for name, v, lv in floors:
            o, body = lv['outline'], Polygon(lv['outline'])
            across = [p[run] for p in o]
            X = lambda q: ox + ((hi[run] - q) if flip else (q - lo[run])) * k
            a, z_ = sorted((X(min(across)), X(max(across))))
            box(a, oy + (v - floors[0][1]) * k, z_ - a, (lv['height'] + slab) * k, WALL)
            for q in lv.get('openings') or []:
                if q['wall'] >= len(o):
                    continue
                p0, p1 = o[q['wall']], o[(q['wall'] + 1) % len(o)]
                u, n, _ = along(p0, p1)
                mid = ((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2)
                out = n if not body.contains(Point(mid[0] + n[0] * 0.05, mid[1] + n[1] * 0.05)) else (-n[0], -n[1])
                if abs(out[0] - way[0]) > 0.01 or abs(out[1] - way[1]) > 0.01:
                    continue
                e = sorted(X(p0[run] + u[run] * t) for t in (q['at'], q['at'] + q['width']))
                y = oy + (v - floors[0][1] + q.get('sill', 0)) * k
                box(e[0], y, e[1] - e[0], q['height'] * k)
                if 'sill' in q:  # the sash inside its frame
                    box(e[0] + 0.05 * k, y + 0.05 * k, e[1] - e[0] - 0.1 * k, (q['height'] - 0.1) * k)
        if r:
            c.setLineWidth(THIN); c.setDash([])
            slopes(lambda q: ox + ((hi[run] - q) if flip else (q - lo[run])) * k, run, way)
    c.showPage()
    c.layer, ox, oy = 'A-SECT', 60 * mm, H / 3
    frame(ox, oy, hi[0] - lo[0], 'SECTION 1-1')
    for name, v, lv in floors:
        y = oy + (v - floors[0][1]) * k
        box(ox, y - slab * k, (hi[0] - lo[0]) * k, slab * k, WALL)
        for x in (lo[0], hi[0]):
            box(ox + (x - lo[0]) * k - b['wallThickness'] / 2 * k, y, b['wallThickness'] * k, lv['height'] * k, WALL)
    if r:
        c.setLineWidth(THIN)
        slopes(lambda q: ox + (q - lo[0]) * k, 0, (0, -1))
    c.showPage()


class DxfCanvas:
    """What this file asks of a PDF canvas, written as a DXF instead: every sheet at full size, in millimetres, side by side in the model."""
    def __init__(self, out, scale, layers={}):  # layers: another office's names for them
        import ezdxf
        self.out, self.doc, self.layers = out, ezdxf.new('R2010', setup=True, units=4), layers
        self.k, self.sheet, self.layer = scale / mm, 0, '0'  # drawing millimetres in a point of paper
        self.at, self.kept, self.wide, self.dash, self.font = (0, 0, 0), [], 0.25, False, ('Helvetica', 10)
        self.m = self.doc.modelspace()

    def _p(self, x, y):
        ox, oy, r = self.at
        x, y = ox + x * math.cos(r) - y * math.sin(r), oy + x * math.sin(r) + y * math.cos(r)
        return (x + self.sheet * (W + 40 * mm)) * self.k, y * self.k

    def _how(self):
        name = self.layers.get(self.layer, self.layers.get('*', self.layer))
        if name not in self.doc.layers:
            self.doc.layers.add(name)
        weights = (0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70)  # the only ones a DXF knows, in hundredths of a millimetre
        return {'layer': name, 'lineweight': min(weights, key=lambda w: abs(w - self.wide * 2540 / 72)), **({'linetype': 'DASHDOT', 'ltscale': self.k * 10} if self.dash else {})}

    def setTitle(self, s): pass
    def setFillGray(self, g): pass
    def setStrokeGray(self, g): pass
    def setLineWidth(self, w): self.wide = w
    def setDash(self, d): self.dash = bool(d)
    def setFont(self, name, size): self.font = name, size
    def saveState(self): self.kept.append(self.at)
    def restoreState(self): self.at = self.kept.pop()
    def translate(self, x, y): self.at = self.at[0] + x, self.at[1] + y, self.at[2]
    def rotate(self, a): self.at = *self.at[:2], self.at[2] + math.radians(a)
    def line(self, x0, y0, x1, y1): self.m.add_line(self._p(x0, y0), self._p(x1, y1), self._how())
    def circle(self, x, y, r): self.m.add_circle(self._p(x, y), r * self.k, self._how())

    def arc(self, x0, y0, x1, y1, start, turn):
        a, z = (start, start + turn) if turn >= 0 else (start + turn, start)
        self.m.add_arc(self._p((x0 + x1) / 2, (y0 + y1) / 2), abs(x1 - x0) / 2 * self.k, a, z, dxfattribs=self._how())

    def ellipse(self, x0, y0, x1, y1):
        w, h = abs(x1 - x0) / 2 * self.k, abs(y1 - y0) / 2 * self.k
        self.m.add_ellipse(self._p((x0 + x1) / 2, (y0 + y1) / 2), (w, 0) if w >= h else (0, h), min(w, h) / max(w, h), dxfattribs=self._how())

    def rect(self, x, y, w, h, fill=0):
        ring = [self._p(*q) for q in ((x, y), (x + w, y), (x + w, y + h), (x, y + h))]
        self.m.add_lwpolyline(ring, close=True, dxfattribs=self._how())
        if fill:
            self.m.add_hatch(dxfattribs=self._how()).paths.add_polyline_path(ring)

    def beginPath(self):
        path = type('Path', (), {})()
        path.rings = []
        path.moveTo = lambda x, y: path.rings.append([(x, y)])
        path.lineTo = lambda x, y: path.rings[-1].append((x, y))
        path.close = lambda: None
        return path

    def drawPath(self, path, stroke=1, fill=0, fillMode=None):
        for ring in path.rings if stroke else []:
            self.m.add_lwpolyline([self._p(*q) for q in ring], close=True, dxfattribs=self._how())
        if fill:
            hatch = self.m.add_hatch(dxfattribs=self._how())
            for ring in path.rings:
                hatch.paths.add_polyline_path([self._p(*q) for q in ring])

    def _text(self, x, y, s, where):
        name, size = self.font
        self.m.add_text(s, height=size * 0.718 * self.k, rotation=math.degrees(self.at[2]), dxfattribs=self._how()).set_placement(self._p(x, y), align=where)

    def drawString(self, x, y, s):
        from ezdxf.enums import TextEntityAlignment as A
        self._text(x, y, s, A.LEFT)

    def drawCentredString(self, x, y, s):
        from ezdxf.enums import TextEntityAlignment as A
        self._text(x, y, s, A.CENTER)

    def showPage(self): self.sheet += 1
    def save(self): self.doc.saveas(self.out)


def draw(b, out: Path, schedules=None, how={}):
    pts = [p for l in b['levels'] for p in l['outline']]
    wide, deep = (max(p[i] for p in pts) - min(p[i] for p in pts) for i in (0, 1))
    if how.get('turn'):
        wide = deep = math.hypot(wide, deep)
    scale = how.get('scale') or next((s for s in (50, 100, 200) if wide * 1000 / s * mm <= W - LEFT - AWAY - 110 * mm and deep * 1000 / s * mm <= H - TOP - AWAY - 40 * mm), None)
    if not scale:
        raise SystemExit(f'{wide:.0f} by {deep:.0f} m is too big for an A2 sheet at 1:200')
    c = DxfCanvas(out, scale, how.get('layers', {})) if out.suffix == '.dxf' else Canvas(str(out), pagesize=(W, H), invariant=1)  # invariant: no dates inside, so the same numbers give the same file
    c.setTitle(b['name'])
    boxes, floor = [], b.get('base', 0)
    for i, lv in enumerate(b['levels']):
        box = draw_level(c, b, lv, floor, i, scale, how)
        boxes.append({'page': i + 1, 'name': f"{lv['name']} plan", 'level': round(floor, 3), 'box': [round(v, 1) for v in box], 'furniture': bool(lv.get('fixtures'))})
        floor += lv['height'] + b.get('slab', 0.2)
        c.showPage()
    if how.get('views'):
        draw_views(c, b, how)
    if schedules := [] if how.get('outlined') else schedule_of(b) if schedules is None else schedules:
        draw_pictures(c, schedules, how) if how.get('pictured') else draw_schedules(c, schedules)
        c.showPage()
    c.save()
    out.with_suffix('.boxes.json').write_text(json.dumps(boxes, indent=1) + '\n')
    return boxes


if __name__ == '__main__':
    draw(json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2]))
    print(sys.argv[2])
