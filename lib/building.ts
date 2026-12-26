// A building described as numbers (metres), turned into exact pieces for the 3D view.
// Generative models guess shapes; drawings carry measurements, so buildings are built, not generated.

export type Point = [number, number]; // plan coordinates in metres: x to the right, y up the sheet (north)

/** Where a part of a reading comes from, and whether more than one sign says it is there. Parts a person typed carry none. */
export type Mark = { from: 'lines' | 'ai' | 'tag' | 'you'; sure: boolean; checked?: true }; // checked: a person looked at it on the drawing and kept it, or put it there

export type Opening = Partial<Mark> & {
  wall: number; // index: outline edges first (edge i runs from outline[i] to outline[i + 1]), then interior walls
  at: number; // distance from the wall's start point to the near edge of the opening, along the centreline
  width: number;
  height: number;
  sill?: number; // windows: height of the bottom edge above the floor; doors have none
  kind?: 'door' | 'window';
  assumed?: 'height' | 'sill'; // nothing in the drawing gives its height (or only not its sill), so the usual one stands in
  tag?: string; // the drawing's own mark, such as D4 or W2
  // How a door opens, as far as it is known. Missing means nobody knows, and then nothing is drawn or claimed.
  door?: 'single' | 'double' | 'sliding' | 'folding';
  hinge?: 'start' | 'end'; // a single door's hinge: the jamb nearer the wall's start, or the one nearer its end
  opens?: 'left' | 'right'; // the side of the wall it opens to, looking along the wall from its start
};

/** Furniture and fittings. At rot 0 the front (where a person sits or stands) faces -y; rot turns it anticlockwise, in degrees. */
export type Fixture = {
  kind: string; // one of the keys of SHAPES
  at: Point; // centre, in plan
  size: [number, number]; // width and depth, metres
  rot?: number;
  from?: number; to?: number; // stairs: heights of the bottom and top of the flight above the floor; rot 0 climbs towards -y
  h?: number; // landings: height of the top above the floor
};

export type Level = {
  name: string;
  height: number; // floor to ceiling
  assumed?: true; // nothing in the drawing gives that height: it was guessed
  outline: Point[]; // exterior wall centrelines, as a closed loop
  sides?: number[]; // thickness of each outside wall, in the outline's order, when they are not all the building's
  walls?: [Point, Point, number?, Mark?][]; // interior walls, centrelines; an optional third number is that wall's own thickness
  maybe?: [Point, Point, number][]; // pairs of lines the reader took for furniture and left out: not built, but a person may want one back
  openings?: Opening[];
  fixtures?: Fixture[];
  sheet?: Sheet;
  rooms?: { name: string; number?: string; at: Point }[]; // labels only, each at a point inside its room: the walls make the rooms (lib/rooms.ts)
};

/** Where a level was read: the page of the drawing set, and where the plan's zero point is on its picture (pixels) and on the paper (mm). */
export type Sheet = { picture: number; size: Point; at: Point; scale: number; page: number; name?: string; paper: { at: Point; scale: number; turn?: number }; outline: Mark };

/** Where a point of a floor is on the paper, in millimetres from its left and top edge. A plan drawn at an angle has a `turn`, in degrees, counter-clockwise. */
export function onPaper({ paper: { at, scale, turn = 0 } }: Sheet, [x, y]: Point): Point {
  const a = (turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [Math.round(at[0] + (x * c - y * s) * scale), Math.round(at[1] - (x * s + y * c) * scale)];
}

export type Building = {
  name: string; wallThickness: number; slab?: number; levels: Level[];
  source?: { file: string; app: string; read: string; ai: boolean; type?: 'DXF' }; // a drawing's fingerprint (SHA-256), the app's version, the day it was read, whether AI took part, and what file it was if not a PDF
  accepted?: { by: string; on: string; app: string; version: string }; // who accepted which version of these numbers (lib/accept.ts): any change makes it another version
  north?: number; // which way north is: degrees clockwise from straight up the plan (90 = north is to the right). Missing: up the plan
  base?: number; // floor level of the first level, metres from the ground: -8.4 puts three 2.8 m basements underground
  parapet?: number; // solid wall round the roof edge, metres above the roof
  balustrade?: number; // glass on top of the parapet, metres
  // ground round the building, metres from the ground floor (0). The first entry is the ground everywhere else;
  // each later one covers only its outline: a sunken yard, a raised terrace. Default: just under the ground-floor slab.
  site?: { level: number; outline?: Point[] }[];
  colors?: { outside?: string; inside?: string; frame?: string; glass?: string }; // CSS colours, when the drawings name the materials
  grids?: { name: string; x?: number; y?: number }[]; // structural grid lines: x for a line up the plan at that x, y for one across it
};

// Three.js space: x = plan x, y = up, z = -plan y (so north stays up the screen from above).
export type Piece =
  | { kind: 'wall' | 'glass' | 'frame' | 'thing'; center: [number, number, number]; size: [number, number, number]; rotY: number; exterior?: boolean; roof?: boolean; mat?: Mat }
  | { kind: 'slab'; outline: Point[]; holes?: Point[][]; y: number; thickness: number; roof?: boolean };

export type Mat = 'wood' | 'fabric' | 'porcelain' | 'steel' | 'stone' | 'plant';
type Part = [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: Mat]; // a box in the fitting's own frame, front at -y

// ponytail: every fitting is a few boxes, no curves or models; swap a kind for a real model when one is wanted
const SHAPES: Record<string, (w: number, d: number, f: Fixture) => Part[]> = {
  desk: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0.72, 0.75, 'wood'], [-w / 2, -w / 2 + 0.03, -d / 2, d / 2, 0, 0.72, 'wood'], [w / 2 - 0.03, w / 2, -d / 2, d / 2, 0, 0.72, 'wood']],
  table: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0.72, 0.75, 'wood'],
    ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([i, j]): Part => [i * (w / 2 - 0.1) - 0.03, i * (w / 2 - 0.1) + 0.03, j * (d / 2 - 0.1) - 0.03, j * (d / 2 - 0.1) + 0.03, 0, 0.72, 'steel'])],
  chair: (w, d) => [[-0.03, 0.03, -0.03, 0.03, 0, 0.42, 'steel'], [-w / 2, w / 2, -d / 2, d / 2, 0.42, 0.48, 'fabric'], [-w / 2, w / 2, d / 2 - 0.05, d / 2, 0.48, 0.9, 'fabric']],
  armchair: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 0.42, 'fabric'], [-w / 2, w / 2, d / 2 - 0.18, d / 2, 0.42, 0.8, 'fabric'],
    [-w / 2, -w / 2 + 0.15, -d / 2, d / 2, 0.42, 0.6, 'fabric'], [w / 2 - 0.15, w / 2, -d / 2, d / 2, 0.42, 0.6, 'fabric']],
  cabinet: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 1, 'wood']],
  counter: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 0.86, 'wood'], [-w / 2, w / 2, -d / 2, d / 2, 0.86, 0.9, 'stone']],
  sink: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 0.86, 'wood'], [-w / 2, w / 2, -d / 2, d / 2, 0.86, 0.9, 'steel']],
  fridge: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 1.6, 'steel']],
  wc: (w, d) => [[-w * 0.4, w * 0.4, -d / 2, d * 0.15, 0, 0.4, 'porcelain'], [-w / 2, w / 2, d * 0.15, d / 2, 0, 0.8, 'porcelain']],
  basin: (w, d) => [[-0.08, 0.08, 0, d / 2, 0, 0.7, 'porcelain'], [-w / 2, w / 2, -d / 2, d / 2, 0.7, 0.85, 'porcelain']],
  planter: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 0.5, 'stone'], [-w * 0.4, w * 0.4, -d * 0.4, d * 0.4, 0.5, 1.3, 'plant']],
  stair: (w, d, f) => { // solid steps, lowest at +y, each about 0.175 m high
    const from = f.from ?? 0, to = f.to ?? from + 1.4, n = Math.max(1, Math.round((to - from) / 0.175)), run = d / n;
    return Array.from({ length: n }, (_, i): Part => [-w / 2, w / 2, d / 2 - (i + 1) * run, d / 2 - i * run, from, from + ((i + 1) * (to - from)) / n, 'stone']);
  },
  landing: (w, d, f) => [[-w / 2, w / 2, -d / 2, d / 2, (f.h ?? 1.4) - 0.15, f.h ?? 1.4, 'stone']],
};
SHAPES.sofa = SHAPES.armchair;
/** The boxes a fitting is made of, in its own frame: across, back and up from the floor. */
export const partsOf = (f: Fixture): Part[] => SHAPES[f.kind]?.(f.size[0], f.size[1], f) ?? [];

export type Wall = { from: Point; to: Point; length: number; exterior: boolean; thickness?: number; mark?: Mark; run?: [number, number] }; // no thickness: the building's; run: how far its body goes on past each end to close the corner, when that is not half its own thickness

const len = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(bx - ax, by - ay);

export function wallsOf(level: Level): Wall[] {
  const n = level.outline.length;
  const outer = level.outline.map((p, i) => ({ from: p, to: level.outline[(i + 1) % n], exterior: true, ...(level.sheet && { mark: level.sheet.outline }),
    ...(level.sides && { thickness: level.sides[i], run: [level.sides[(i + n - 1) % n] / 2, level.sides[(i + 1) % n] / 2] as [number, number] }) }));
  const inner = (level.walls ?? []).map(([a, b, t, mark]) => ({ from: a, to: b, exterior: false, ...(t !== undefined && { thickness: t }), ...(mark && { mark }) }));
  return [...outer, ...inner].map((w) => ({ ...w, length: len(w.from, w.to) }));
}

/** A door's leaves as its drawing shows them, open at a right angle: each from its hinge, on the wall's face, to its tip; shut, the tip is at `shut`. */
export function leavesOf(w: Wall, o: Opening, thickness: number): { hinge: Point; tip: Point; shut: Point }[] {
  if (!o.opens || !w.length || (o.door === 'double' ? false : o.door !== 'single' || !o.hinge)) return [];
  const u = [(w.to[0] - w.from[0]) / w.length, (w.to[1] - w.from[1]) / w.length], side = o.opens === 'left' ? 1 : -1, face = side * (w.thickness ?? thickness) / 2;
  const at = (s: number, d: number): Point => [w.from[0] + u[0] * s - u[1] * d, w.from[1] + u[1] * s + u[0] * d];
  const leaf = (s: number, r: number) => ({ hinge: at(s, face), tip: at(s, face + side * Math.abs(r)), shut: at(s + r, face) });
  const [a, z] = [o.at, o.at + o.width];
  return o.door === 'double' ? [leaf(a, o.width / 2), leaf(z, -o.width / 2)] : [o.hinge === 'start' ? leaf(a, o.width) : leaf(z, -o.width)];
}

/** Outside size in metres, to the outside faces of the walls; height from the ground to the top of the roof slab, and depth below ground. */
export function extents(b: Building) {
  const pts = b.levels.flatMap((l) => l.outline);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), half = b.wallThickness / 2;
  // the outside faces: half a wall beyond the centrelines, each side by its own thickness where the sides differ
  const faces = b.levels.flatMap((l) => (l.sides ? wallsOf({ ...l, walls: [] }).filter((w) => w.length).flatMap((w) => { const [nx, ny] = [(w.from[1] - w.to[1]) / w.length * w.thickness! / 2, (w.to[0] - w.from[0]) / w.length * w.thickness! / 2]; return [w.from, w.to].flatMap(([x, y]): Point[] => [[x + nx, y + ny], [x - nx, y - ny]]); })
    : l.outline.flatMap(([x, y]): Point[] => [[x - half, y - half], [x + half, y + half]])));
  const [left, right, low, high] = [Math.min(...faces.map((p) => p[0])), Math.max(...faces.map((p) => p[0])), Math.min(...faces.map((p) => p[1])), Math.max(...faces.map((p) => p[1]))];
  const slab = b.slab ?? 0.2;
  const base = b.base ?? 0;
  return {
    minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
    width: right - left, depth: high - low, left, high,
    height: base + b.levels.reduce((h, l) => h + l.height, 0) + slab * b.levels.length, // floors between levels, plus the roof
    below: Math.max(0, -base),
    ground: b.site?.[0]?.level ?? 0, // the main ground level, for heights measured from the ground
  };
}

/** Shoelace formula: plan area inside the wall centrelines, in square metres. */
export const area = (pts: Point[]) =>
  Math.abs(pts.reduce((s, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x * y2 - x2 * y; }, 0)) / 2;

/** Everything wrong with a spec, in plain words. Empty means it can be built. */
export function problems(b: Building): string[] {
  const out: string[] = [];
  if (!(b.wallThickness > 0)) out.push('wallThickness must be a positive number of metres.');
  if (b.north !== undefined && !Number.isFinite(b.north)) out.push('north must be a number of degrees, clockwise from straight up the plan.');
  if (b.grids !== undefined && !Array.isArray(b.grids)) out.push('grids must be a list of grid lines.');
  else b.grids?.forEach((g, i) => {
    if (!g || typeof g.name !== 'string' || !g.name || Number.isFinite(g.x) === Number.isFinite(g.y)) out.push(`grid line ${i + 1}: needs a name and exactly one of x or y, in metres.`);
  });
  if (!b.levels?.length) out.push('Add at least one level.');
  b.site?.slice(1).forEach((a, i) => { if ((a.outline?.length ?? 0) < 3) out.push(`site area ${i + 2} needs an outline of at least 3 corners.`); });
  b.levels?.forEach((lv, li) => {
    const where = `Level ${li + 1} (${lv.name})`;
    if (!(lv.height > 0)) out.push(`${where}: height must be positive.`);
    if (!(lv.outline?.length >= 3)) return out.push(`${where}: the outline needs at least 3 corners.`);
    if (lv.sides !== undefined && !(Array.isArray(lv.sides) && lv.sides.length === lv.outline.length && lv.sides.every((t) => t > 0))) return out.push(`${where}: sides needs a thickness for each of its ${lv.outline.length} outside walls, a positive number of metres.`);
    const pts = [...lv.outline, ...(lv.walls ?? []).flatMap((w) => (Array.isArray(w) ? w.slice(0, 2) : [w]))];
    if (!pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return out.push(`${where}: every corner must be [x, y] in metres.`);
    (lv.walls ?? []).forEach((w, wi) => {
      if (w.length > 4 || (w.length >= 3 && !(Number.isFinite(w[2]) && w[2]! > 0))) out.push(`${where}, inside wall ${wi + 1}: the third number is its thickness, a positive number of metres.`);
    });
    if (lv.maybe !== undefined && !(Array.isArray(lv.maybe) && lv.maybe.every((w) => Array.isArray(w) && w.length === 3 && [...(w[0] ?? []), ...(w[1] ?? []), w[2]].every(Number.isFinite)))) out.push(`${where}: maybe must be a list of [[x, y], [x, y], thickness], in metres.`);
    if (lv.sheet !== undefined && !(lv.sheet && [...(lv.sheet.size ?? []), ...(lv.sheet.at ?? []), lv.sheet.scale, lv.sheet.picture].filter(Number.isFinite).length === 6 && lv.sheet.scale > 0)) out.push(`${where}: sheet says where the plan is on the drawing; leave it as it was read, or take it out.`);
    const walls = wallsOf(lv);
    (lv.openings ?? []).forEach((o, oi) => {
      const w = walls[o.wall];
      const name = `${where}, opening ${oi + 1}`;
      if (!w) return out.push(`${name}: there is no wall ${o.wall} (this level has walls 0 to ${walls.length - 1}).`);
      if (!(o.width > 0 && o.height > 0 && o.at >= 0)) return out.push(`${name}: needs a positive width and height, and at of 0 or more.`);
      if (o.at < 0 || o.at + o.width > w.length + 1e-9) out.push(`${name}: runs past the end of wall ${o.wall}, which is ${w.length.toFixed(2)} m long.`);
      const odd = ([['door', ['single', 'double', 'sliding', 'folding']], ['hinge', ['start', 'end']], ['opens', ['left', 'right']]] as const).find(([k, ok]) => o[k] !== undefined && !(ok as readonly unknown[]).includes(o[k]));
      if (odd) out.push(`${name}: ${odd[0]} must be ${odd[1].map((v) => `"${v}"`).join(' or ')}, or left out when it is not known.`);
      if (o.tag !== undefined && typeof o.tag !== 'string') out.push(`${name}: its tag must be in quotes.`);
      if ((o.sill ?? 0) + o.height > lv.height + 1e-9) out.push(`${name}: its top is above the ceiling.`);
    });
    if (lv.rooms !== undefined && !Array.isArray(lv.rooms)) out.push(`${where}: rooms must be a list of room labels.`);
    else lv.rooms?.forEach((r, ri) => {
      if (!r || typeof r.name !== 'string' || !(r.number === undefined || typeof r.number === 'string') || !(r.name || r.number)
        || !(Array.isArray(r.at) && r.at.length === 2 && r.at.every(Number.isFinite))) out.push(`${where}, room ${ri + 1}: needs a name in quotes and at [x, y], a point inside the room; its number, if it has one, in quotes too.`);
    });
    (lv.fixtures ?? []).forEach((f, fi) => {
      if (!SHAPES[f.kind]) out.push(`${where}, fitting ${fi + 1}: unknown kind "${f.kind}" (use ${Object.keys(SHAPES).join(', ')}).`);
      else if (!(f.size?.[0] > 0 && f.size?.[1] > 0) || !f.at?.every(Number.isFinite)) out.push(`${where}, fitting ${fi + 1}: needs at [x, y] and a positive size [width, depth].`);
    });
  });
  return out;
}

/**
 * Cut each wall into solid boxes around its openings. Walls are extended by half their thickness at
 * both ends so corners close; lengths in the spec are centreline lengths, as on most dimension strings.
 */
export function pieces(b: Building): Piece[] {
  const t = b.wallThickness;
  const slab = b.slab ?? 0.2;
  const F = 0.05; // window frame width
  const out: Piece[] = [];
  // A box along wall w: s0 to s1 along its centreline, y0 to y1 above `at` (the floor it stands on).
  const box = (w: Wall, at: number, s0: number, s1: number, y0: number, y1: number, kind: 'wall' | 'glass' | 'frame' = 'wall', depth = w.thickness ?? t, roof = false) => {
    if (s1 - s0 < 1e-6 || y1 - y0 < 1e-6) return;
    const th = Math.atan2(w.to[1] - w.from[1], w.to[0] - w.from[0]), c = (s0 + s1) / 2;
    out.push({
      kind, rotY: th, size: [s1 - s0, y1 - y0, depth], exterior: w.exterior, ...(roof && { roof }),
      center: [w.from[0] + Math.cos(th) * c, at + (y0 + y1) / 2, -(w.from[1] + Math.sin(th) * c)],
    });
  };
  let floor = b.base ?? 0;
  b.levels.forEach((lv) => {
    out.push({ kind: 'slab', outline: lv.outline, y: floor - slab, thickness: slab });
    wallsOf(lv).forEach((w, wi) => {
      const holes = (lv.openings ?? []).filter((o) => o.wall === wi).sort((a, z) => a.at - z.at);
      const tw = w.thickness ?? t;
      const run = w.run ?? [tw / 2, tw / 2];
      let cursor = -run[0];
      for (const o of holes) {
        const bottom = o.kind === 'door' || o.sill === undefined ? 0 : o.sill, top = bottom + o.height;
        box(w, floor, cursor, o.at, 0, lv.height);
        box(w, floor, o.at, o.at + o.width, 0, bottom); // below a window
        box(w, floor, o.at, o.at + o.width, top, lv.height); // above the opening
        for (const { hinge, tip, shut } of bottom ? [] : leavesOf(w, o, t)) { // each leaf stands open, just inside the jamb it hangs on
          const D = 0.04, r = len(hinge, shut), [ux, uy] = [(shut[0] - hinge[0]) / r, (shut[1] - hinge[1]) / r];
          out.push({ kind: 'thing', mat: 'wood', rotY: Math.atan2(tip[1] - hinge[1], tip[0] - hinge[0]), size: [r, o.height, D],
            center: [(hinge[0] + tip[0]) / 2 + ux * D / 2, floor + o.height / 2, -((hinge[1] + tip[1]) / 2 + uy * D / 2)] });
        }
        if (bottom > 0) {
          const [a, z] = [o.at, o.at + o.width];
          box(w, floor, a, z, bottom, top, 'glass', 0.02);
          box(w, floor, a, a + F, bottom, top, 'frame', 0.08); // jambs
          box(w, floor, z - F, z, bottom, top, 'frame', 0.08);
          box(w, floor, a + F, z - F, bottom, bottom + F, 'frame', 0.08); // sill and head
          box(w, floor, a + F, z - F, top - F, top, 'frame', 0.08);
          if (o.width >= 1) box(w, floor, (a + z - F) / 2, (a + z + F) / 2, bottom + F, top - F, 'frame', 0.08); // centre mullion
        }
        cursor = o.at + o.width;
      }
      box(w, floor, cursor, w.length + run[1], 0, lv.height);
    });
    for (const f of lv.fixtures ?? []) {
      const r = ((f.rot ?? 0) * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
      for (const [x0, x1, y0, y1, z0, z1, mat] of partsOf(f)) {
        const lx = (x0 + x1) / 2, ly = (y0 + y1) / 2, px = f.at[0] + lx * cos - ly * sin, py = f.at[1] + lx * sin + ly * cos;
        out.push({ kind: 'thing', mat, rotY: r, size: [x1 - x0, z1 - z0, y1 - y0], center: [px, floor + (z0 + z1) / 2, -py] });
      }
    }
    floor += lv.height + slab;
  });
  const top = b.levels[b.levels.length - 1];
  out.push({ kind: 'slab', outline: top.outline, y: floor - slab, thickness: slab, roof: true }); // flat roof
  if (b.parapet) for (const w of wallsOf({ ...top, walls: [] })) { // round the roof edge, on top of the roof slab
    const [r0, r1] = w.run ?? [t / 2, t / 2];
    box(w, floor, -r0, w.length + r1, 0, b.parapet, 'wall', w.thickness ?? t, true);
    if (b.balustrade) box(w, floor, -r0, w.length + r1, b.parapet, b.parapet + b.balustrade, 'glass', 0.02, true);
  }
  return out;
}

/**
 * The ground as flat pieces at their levels: the main ground (a square `half` metres each way from the
 * building's middle) with holes for the building and for each site area, then each area. Never higher than
 * the bottom of the ground-floor slab, so the ground cannot flicker against a floor.
 */
export function grounds(b: Building, half: number) {
  const e = extents(b), t = b.wallThickness / 2, slab = b.slab ?? 0.2;
  const [main = { level: 0 }, ...areas] = b.site ?? [];
  const cx = (e.minX + e.maxX) / 2, cy = (e.minY + e.maxY) / 2;
  const box = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  // ponytail: the building's hole is its bounding box, exact for rectangles; an L-shaped plan would leave bare ground in its corner
  const footprint = box(e.minX - t, e.minY - t, e.maxX + t, e.maxY + t);
  const y = (level: number) => Math.min(level, -slab);
  return [
    { y: y(main.level), outline: box(cx - half, cy - half, cx + half, cy + half), holes: [footprint, ...areas.map((a) => a.outline!)] },
    ...areas.map((a) => ({ y: y(a.level), outline: a.outline!, holes: [] as Point[][] })),
  ];
}

/** JSON with each point, wall and opening kept on one line, so a plan reads as a short list. */
export const pretty = (b: Building) => JSON.stringify(b, null, 2)
  .replace(/\[\s*(-?[\d.]+),\s*(-?[\d.]+)\s*\]/g, '[$1, $2]')
  .replace(/\[\s*(\[[^[\]]*\]),\s*(\[[^[\]]*\])(?:,\s*(-?[\d.e+-]+))?(?:,\s*\{([^{}]*)\})?\s*\]/g, (_, a, z, t, m) => `[${a}, ${z}${t ? `, ${t}` : ''}${m ? `, { ${m.trim().replace(/\s+/g, ' ')} }` : ''}]`)
  .replace(/\{[^{}[\]]*\}/g, (m) => m.replace(/\s+/g, ' '));

export const SAMPLES: Building[] = [
  {
    name: 'Studio, 6 by 4 m',
    wallThickness: 0.2,
    levels: [{
      name: 'Ground', height: 2.7,
      outline: [[0, 0], [6, 0], [6, 4], [0, 4]],
      rooms: [{ name: 'Studio', at: [3, 2] }],
      openings: [
        { wall: 0, at: 1, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
        { wall: 0, at: 3.4, width: 1.8, height: 1.2, sill: 0.9, kind: 'window' },
        { wall: 2, at: 2.1, width: 1.8, height: 1.2, sill: 0.9, kind: 'window' },
      ],
    }],
  },
  {
    name: 'Two-bedroom bungalow, 12 by 8 m',
    wallThickness: 0.23,
    levels: [{
      name: 'Ground', height: 3,
      outline: [[0, 0], [12, 0], [12, 8], [0, 8]],
      walls: [[[6, 0], [6, 8]], [[6, 4], [12, 4]]],
      rooms: [{ name: 'Living and kitchen', at: [3, 4] }, { name: 'Bedroom 1', at: [9, 2] }, { name: 'Bedroom 2', at: [9, 6] }],
      openings: [
        { wall: 0, at: 2.4, width: 1, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
        { wall: 0, at: 7.5, width: 1.5, height: 1.2, sill: 1, kind: 'window' },
        { wall: 1, at: 1.25, width: 1.5, height: 1.2, sill: 1, kind: 'window' },
        { wall: 1, at: 5.25, width: 1.5, height: 1.2, sill: 1, kind: 'window' },
        { wall: 2, at: 8, width: 2.4, height: 1.5, sill: 0.9, kind: 'window' },
        { wall: 3, at: 3, width: 2, height: 1.2, sill: 1, kind: 'window' },
        { wall: 4, at: 1.5, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
        { wall: 4, at: 5.6, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'end', opens: 'right' },
      ],
    }],
  },
  {
    name: 'Two-storey house, 9 by 7 m',
    wallThickness: 0.23,
    levels: [
      {
        name: 'Ground', height: 3,
        outline: [[0, 0], [9, 0], [9, 7], [0, 7]],
        walls: [[[5, 0], [5, 7]]],
        rooms: [{ name: 'Living room', at: [2.5, 3.5] }, { name: 'Kitchen', at: [7, 3.5] }],
        openings: [
          { wall: 0, at: 1.5, width: 1.2, height: 2.4, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
          { wall: 0, at: 6, width: 2, height: 1.5, sill: 0.9, kind: 'window' },
          { wall: 2, at: 1, width: 3, height: 2.2, sill: 0.3, kind: 'window' },
          { wall: 4, at: 3, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
        ],
      },
      {
        name: 'First floor', height: 2.8,
        outline: [[0, 0], [9, 0], [9, 7], [0, 7]],
        walls: [[[4.5, 0], [4.5, 7]]],
        rooms: [{ name: 'Bedroom 1', at: [2.2, 3.5] }, { name: 'Bedroom 2', at: [6.8, 3.5] }],
        openings: [
          { wall: 0, at: 1.2, width: 1.5, height: 1.2, sill: 1, kind: 'window' },
          { wall: 0, at: 6.2, width: 1.5, height: 1.2, sill: 1, kind: 'window' },
          { wall: 2, at: 1.2, width: 1.5, height: 1.2, sill: 1, kind: 'window' },
          { wall: 2, at: 6.2, width: 1.5, height: 1.2, sill: 1, kind: 'window' },
          { wall: 4, at: 3, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
        ],
      },
    ],
  },
];
