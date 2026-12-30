// A building described as numbers (metres), turned into exact pieces for the 3D view.
// Generative models guess shapes; drawings carry measurements, so buildings are built, not generated.
import { hipped, shared, square, trim, winged } from './hip.ts';
import { wrongFinishes, type Finish } from './surfaces.ts';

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
  up?: number; // how high above the floor it stands, when it stands on something: a lamp on a desk
  h?: number; // landings: height of the top above the floor; models: their own height
  name?: string; file?: string; // models that somebody brought in: what they are called, and the fingerprint (SHA-256) of the .glb file (app/components/Models.tsx)
};

export type Level = {
  name: string;
  height: number; // floor to ceiling
  assumed?: true; // nothing in the drawing gives that height: it was guessed
  outline: Point[]; // exterior wall centrelines, as a closed loop
  sides?: number[]; // thickness of each outside wall, in the outline's order, when they are not all the building's
  walls?: [Point, Point, number?, Mark?][]; // interior walls, centrelines; an optional third number is that wall's own thickness
  maybe?: [Point, Point, number, 'door'?][]; // what the reader left out, not built, but a person may want it back: pairs of lines taken for furniture, and doors with no wall to stand in
  curves?: { wall: number; bow: number }[]; // walls that are arcs, numbered as openings number them; bow: how far the wall's middle stands to the left of the straight line from its start to its end, in metres (to the right when negative)
  openings?: Opening[];
  fixtures?: Fixture[];
  sheet?: Sheet;
  rooms?: { name: string; number?: string; at: Point }[]; // labels only, each at a point inside its room: the walls make the rooms (lib/rooms.ts)
  finishes?: (Finish & { at: Point })[]; // what somebody chose for the floor, the walls or the ceiling of one room, each at a point inside it (lib/surfaces.ts)
};

/** Where a level was read: the page of the drawing set, and where the plan's zero point is on its picture (pixels) and on the paper (mm). */
export type Sheet = { picture: number; size: Point; at: Point; scale: number; page: number; name?: string; scan?: true; paper: { at: Point; scale: number; turn?: number }; outline: Mark };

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
  roof?: Roof; // a pitched roof, with a gable at each end or sloping from every wall. Missing: a flat roof slab
  // ground round the building, metres from the ground floor (0). The first entry is the ground everywhere else;
  // each later one covers only its outline: a sunken yard, a raised terrace. Default: just under the ground-floor slab.
  site?: { level: number; outline?: Point[] }[];
  colors?: { outside?: string; inside?: string; frame?: string; glass?: string }; // CSS colours, when the drawings name the materials
  finishes?: Record<string, Finish>; // what somebody chose for all rooms of a kind (lib/surfaces.ts). A room's own choice goes before it
  grids?: { name: string; x?: number; y?: number }[]; // structural grid lines: x for a line up the plan at that x, y for one across it
};

/** Heights in metres from the ground floor (0). Eaves: where the underside of the roof meets the line of the outside walls. Ridge: the very top. */
export type Roof = { eaves: number; ridge: number; along?: 'x' | 'y'; hip?: true; wings?: true; overhang?: number }; // hip: it slopes up from every outside wall, equally steep; wings: each wing of the plan has a ridge of its own and a gable at its end; along: which way the ridge runs on the plan, over the middle of the top floor (with wings: of the widest one); overhang: how far it goes past the walls all round

// Three.js space: x = plan x, y = up, z = -plan y (so north stays up the screen from above).
export type Piece =
  | { kind: 'wall' | 'glass' | 'frame' | 'thing'; center: [number, number, number]; size: [number, number, number]; rotY: number; exterior?: boolean; roof?: boolean; mat?: Mat; leaf?: boolean; step?: boolean; of?: Fixture; made?: { f: Fixture; at: P3 } | true } // made: the thing that this box and the ones after it, which only say `true`, stand for, and where: it is drawn in its own shape (lib/shapes.ts); leaf: of an open door; step: of a stair or a landing, made to be stood on; of: a model that somebody brought in, for which this is a box as big
  | { kind: 'slab'; outline: Point[]; holes?: Point[][]; y: number; thickness: number; roof?: boolean }
  | { kind: 'solid'; of: 'wall' | 'slab'; points: P3[]; faces: number[][]; exterior?: boolean; roof: true }; // sloping parts: corners in plan x, plan y and height, and flat faces that run anticlockwise seen from outside
export type P3 = [x: number, y: number, z: number];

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
  shelves: (w, d) => [...[-w / 2, w / 2 - 0.02].map((x): Part => [x, x + 0.02, -d / 2, d / 2, 0, 1.8, 'wood']), [-w / 2 + 0.02, w / 2 - 0.02, d / 2 - 0.01, d / 2, 0, 1.8, 'wood'], ...[0.06, 0.4, 0.75, 1.1, 1.45, 1.78].map((z): Part => [-w / 2 + 0.02, w / 2 - 0.02, -d / 2, d / 2 - 0.01, z, z + 0.02, 'wood'])],
  wardrobe: (w, d) => [[-w / 2, w / 2, -d / 2 + 0.02, d / 2, 0, 2, 'wood'], [-w / 2 + 0.01, -0.004, -d / 2, -d / 2 + 0.02, 0.06, 1.98, 'wood'], [0.004, w / 2 - 0.01, -d / 2, -d / 2 + 0.02, 0.06, 1.98, 'wood']],
  bed: (w, d) => [[-w / 2, w / 2, d / 2 - 0.05, d / 2, 0, 0.95, 'wood'], [-w / 2, w / 2, -d / 2, d / 2 - 0.05, 0.12, 0.3, 'wood'], [-w / 2 + 0.03, w / 2 - 0.03, -d / 2 + 0.03, d / 2 - 0.05, 0.3, 0.52, 'porcelain'], [-w / 2 + 0.02, w / 2 - 0.02, -d / 2 + 0.02, d / 2 - 0.65, 0.52, 0.56, 'fabric']],
  model: (w, d, f) => [[-w / 2, w / 2, -d / 2, d / 2, 0, f.h ?? 1, 'wood']], // as big as the model, and seen when its file is not at hand
  fridge: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 1.6, 'steel']],
  wc: (w, d) => [[-w * 0.4, w * 0.4, -d / 2, d * 0.15, 0, 0.4, 'porcelain'], [-w / 2, w / 2, d * 0.15, d / 2, 0, 0.8, 'porcelain']],
  basin: (w, d) => [[-0.08, 0.08, 0, d / 2, 0, 0.7, 'porcelain'], [-w / 2, w / 2, -d / 2, d / 2, 0.7, 0.85, 'porcelain']],
  planter: (w, d) => [[-w / 2, w / 2, -d / 2, d / 2, 0, 0.45, 'stone'], [-0.03, 0.03, -0.03, 0.03, 0.45, 0.62, 'wood'], // a small tree in a pot, narrower towards the top
    ...[[0.45, 0.62, 0.86], [0.34, 0.86, 1.08], [0.2, 1.08, 1.3]].map(([r, z0, z1]): Part => [-r * w, r * w, -r * d, r * d, z0, z1, 'plant'])],
  stair: (w, d, f) => { // solid steps, lowest at +y, each about 0.175 m high
    const from = f.from ?? 0, to = f.to ?? from + 1.4, n = Math.max(1, Math.round((to - from) / 0.175)), run = d / n;
    return Array.from({ length: n }, (_, i): Part => [-w / 2, w / 2, d / 2 - (i + 1) * run, d / 2 - i * run, from, from + ((i + 1) * (to - from)) / n, 'stone']);
  },
  landing: (w, d, f) => [[-w / 2, w / 2, -d / 2, d / 2, (f.h ?? 1.4) - 0.15, f.h ?? 1.4, 'stone']],
};
SHAPES.sofa = SHAPES.armchair;
/** The boxes a fitting is made of, in its own frame: across, back and up from the floor. */
export const partsOf = (f: Fixture): Part[] => (SHAPES[f.kind]?.(f.size[0], f.size[1], f) ?? []).map(([x0, x1, y0, y1, z0, z1, mat]) => [x0, x1, y0, y1, z0 + (f.up ?? 0), z1 + (f.up ?? 0), mat]);
/** How high a thing is by itself, wherever it stands. */
export const tallOf = (f: Fixture) => Math.max(0, ...partsOf(f).map((p) => p[5])) - (f.up ?? 0);

export type Wall = { from: Point; to: Point; length: number; exterior: boolean; thickness?: number; mark?: Mark; bow?: number; run?: [number, number]; meets?: [number, number] }; // no thickness: the building's; run: how far its body goes on past each end to close the corner, when that is not half its own thickness; meets: that, as a part of half its thickness, where it or its neighbour is curved

const len = ([ax, ay]: Point, [bx, by]: Point) => Math.hypot(bx - ax, by - ay);

type Line = { from: Point; to: Point; bow?: number };
const FLAT = 0.005; // m: a curve made of straight pieces lies no further than this from the true one

/** The circle a curved wall lies on, where on it the wall starts, and how far round it goes. Null for a straight wall. */
export function circleOf({ from: a, to: b, bow }: Line): { c: Point; r: number; start: number; turn: number; side: 1 | -1 } | null {
  const L = len(a, b);
  if (!bow || !L) return null;
  const side = bow > 0 ? 1 : -1, h = Math.abs(bow), r = (L * L / 4 + h * h) / (2 * h), k = side * (h - r) / L;
  const c: Point = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * k, (a[1] + b[1]) / 2 + (b[0] - a[0]) * k];
  return { c, r, side, start: Math.atan2(a[1] - c[1], a[0] - c[0]), turn: 4 * Math.atan2(2 * h, L) }; // it bends away from its middle: clockwise when the middle stands to the left
}
/** How far a wall's body goes on past each end to close its corners, in metres. */
export const runOf = (w: Wall, thickness: number): [number, number] => { const h = (w.thickness ?? thickness) / 2; return w.run ?? [h * (w.meets?.[0] ?? 1), h * (w.meets?.[1] ?? 1)]; };
export const lengthOf = (w: Line) => { const o = circleOf(w); return o ? o.r * o.turn : len(w.from, w.to); };

/** The point `s` metres along a wall and `d` to the left of its middle; before its start or past its end, the wall is carried on. */
export function pointOn(w: Line, s: number, d = 0): Point {
  const o = circleOf(w);
  if (o) { const a = o.start - (o.side * s) / o.r, r = o.r + o.side * d; return [o.c[0] + r * Math.cos(a), o.c[1] + r * Math.sin(a)]; }
  const L = len(w.from, w.to) || 1, u = [(w.to[0] - w.from[0]) / L, (w.to[1] - w.from[1]) / L];
  return [w.from[0] + u[0] * s - u[1] * d, w.from[1] + u[1] * s + u[0] * d];
}

/** A wall, or its part from s0 to s1, as straight walls: itself when it is straight. The pieces of a curve run on just far enough for their outer faces to meet. */
export function straights(w: Wall, thickness: number, part?: [number, number]): Wall[] {
  const o = circleOf(w), t = w.thickness ?? thickness, [s0, s1] = part ?? [0, w.length];
  if (!o) return [part ? { ...w, from: pointOn(w, s0), to: pointOn(w, s1), length: s1 - s0, run: [0, 0] } : w];
  const n = Math.min(90, Math.max(1, Math.ceil((s1 - s0) / o.r / (2 * Math.acos(Math.max(0, 1 - FLAT / o.r)))))), step = (s1 - s0) / n;
  const meet = (t / 2) * Math.tan(step / o.r / 2), [r0, r1] = part ? [meet, meet] : runOf(w, thickness);
  const stops = Array.from({ length: n + 1 }, (_, i) => (!part && i === n ? w.to : !part && !i ? w.from : pointOn(w, s0 + i * step)));
  return stops.slice(1).map((to, i) => ({ ...w, bow: undefined, from: stops[i], to, length: len(stops[i], to), run: [i ? meet : r0, i < n - 1 ? meet : r1] }));
}

const outsideOf = (lv: Level) => wallsOf(lv).slice(0, lv.outline.length);
/** A floor's outline with every curved side as short straight ones. */
export const outlineOf = (lv: Level): Point[] => (lv.curves?.length ? outsideOf(lv).flatMap((w) => straights(w, 0).map((p) => p.from)) : lv.outline);

/** How far to the left the way turns from the end of one wall to the start of the next, in radians. */
function bendAt(a: Wall, z: Wall) {
  const way = (w: Wall, end: 1 | -1) => Math.atan2(w.to[1] - w.from[1], w.to[0] - w.from[0]) + (end * Math.sign(w.bow ?? 0) * (circleOf(w)?.turn ?? 0)) / 2, bend = way(z, 1) - way(a, -1);
  return bend - 2 * Math.PI * Math.round(bend / 2 / Math.PI);
}

/** The outside walls of a floor, each with its length along the outer face, from corner to corner: what a tape gives outside. */
export function facesOf(lv: Level, thickness: number): (Wall & { face: number })[] {
  const walls = outsideOf(lv), n = walls.length, half = (w: Wall) => (w.thickness ?? thickness) / 2;
  const left = walls.reduce((sum, w, i) => sum + bendAt(walls[(i + n - 1) % n], w) - (w.bow ? Math.sign(w.bow) * circleOf(w)!.turn : 0), 0) > 0 ? 1 : -1; // once round to the left, or to the right
  const past = (w: Wall, next: Wall, bend: number) => left * (Math.abs(Math.sin(bend)) > 0.3 ? (half(next) - half(w) * Math.cos(bend)) / Math.sin(bend) // to where the two outer faces cross
    : Math.cos(bend) > 0 ? half(w) * Math.tan(bend / 2) : 0); // nearly straight on: a thicker neighbour does not move that corner
  return walls.map((w, i) => {
    const [a, z] = [walls[(i + n - 1) % n], walls[(i + 1) % n]], o = circleOf(w);
    return { ...w, face: w.length + (o ? o.side * -left * half(w) * o.turn : 0) + past(w, a, bendAt(a, w)) + past(w, z, bendAt(w, z)) };
  });
}

export function wallsOf(level: Level): Wall[] {
  const n = level.outline.length;
  const outer = level.outline.map((p, i) => ({ from: p, to: level.outline[(i + 1) % n], exterior: true, ...(level.sheet && { mark: level.sheet.outline }),
    ...(level.sides && { thickness: level.sides[i], run: [level.sides[(i + n - 1) % n] / 2, level.sides[(i + 1) % n] / 2] as [number, number] }) }));
  const inner = (level.walls ?? []).map(([a, b, t, mark]) => ({ from: a, to: b, exterior: false, ...(t !== undefined && { thickness: t }), ...(mark && { mark }) }));
  const all = [...outer, ...inner].map((w, i): Wall => {
    const bow = level.curves?.find((c) => c.wall === i)?.bow;
    return { ...w, ...(bow && { bow }), length: bow ? lengthOf({ ...w, bow }) : len(w.from, w.to) };
  });
  if (all.some((w) => w.bow && w.exterior)) for (let i = 0; i < n; i++) { // a corner at a curve is seldom square: each wall goes on only to where the two outer faces meet
    const [a, z] = [all[i], all[(i + 1) % n]];
    if (!a.bow && !z.bow) continue;
    const k = Math.min(2, Math.abs(Math.tan(bendAt(a, z) / 2)));
    a.meets = [a.meets?.[0] ?? 1, k]; z.meets = [k, z.meets?.[1] ?? 1];
    if (a.run) a.run = [a.run[0], a.run[1] * k];
    if (z.run) z.run = [z.run[0] * k, z.run[1]];
  }
  return all;
}

/** A door's leaves as its drawing shows them, open at a right angle: each from its hinge, on the wall's face, to its tip; shut, the tip is at `shut`. */
export function leavesOf(w: Wall, o: Opening, thickness: number): { hinge: Point; tip: Point; shut: Point }[] {
  if (!o.opens || !w.length || (o.door === 'double' ? false : o.door !== 'single' || !o.hinge)) return [];
  const side = o.opens === 'left' ? 1 : -1, face = side * (w.thickness ?? thickness) / 2;
  const from = pointOn(w, o.at), to = pointOn(w, o.at + o.width), k = len(from, to) / o.width; // straight from jamb to jamb, in a curved wall too
  const at = (s: number, d: number) => pointOn({ from, to }, (s - o.at) * k, d);
  const leaf = (s: number, r: number) => ({ hinge: at(s, face), tip: at(s, face + side * Math.abs(r)), shut: at(s + r, face) });
  const [a, z] = [o.at, o.at + o.width];
  return o.door === 'double' ? [leaf(a, o.width / 2), leaf(z, -o.width / 2)] : [o.hinge === 'start' ? leaf(a, o.width) : leaf(z, -o.width)];
}

/** Outside size in metres, to the outside faces of the walls; height from the ground to the top of the roof slab, and depth below ground. */
export function extents(b: Building) {
  const pts = b.levels.flatMap(outlineOf);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), half = b.wallThickness / 2;
  // the outside faces: half a wall beyond the centrelines, each side by its own thickness where the sides differ
  const faces = b.levels.flatMap((l) => (l.sides ? outsideOf(l).filter((w) => w.length).flatMap((w) => straights(w, b.wallThickness)).flatMap((w) => { const [nx, ny] = [(w.from[1] - w.to[1]) / w.length * w.thickness! / 2, (w.to[0] - w.from[0]) / w.length * w.thickness! / 2]; return [w.from, w.to].flatMap(([x, y]): Point[] => [[x + nx, y + ny], [x - nx, y - ny]]); })
    : outlineOf(l).flatMap(([x, y]): Point[] => [[x - half, y - half], [x + half, y + half]])));
  const [left, right, low, high] = [Math.min(...faces.map((p) => p[0])), Math.max(...faces.map((p) => p[0])), Math.min(...faces.map((p) => p[1])), Math.max(...faces.map((p) => p[1]))];
  const slab = b.slab ?? 0.2;
  const base = b.base ?? 0;
  return {
    minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
    width: right - left, depth: high - low, left, high,
    height: b.roof?.ridge ?? base + b.levels.reduce((h, l) => h + l.height, 0) + slab * b.levels.length, // floors between levels, plus the roof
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
    if (lv.maybe !== undefined && !(Array.isArray(lv.maybe) && lv.maybe.every((w) => Array.isArray(w) && (w.length === 3 || (w.length === 4 && w[3] === 'door')) && [...(w[0] ?? []), ...(w[1] ?? []), w[2]].every(Number.isFinite)))) out.push(`${where}: maybe must be a list of [[x, y], [x, y], thickness], in metres, with 'door' after it for a door in no wall.`);
    if (lv.sheet !== undefined && !(lv.sheet && [...(lv.sheet.size ?? []), ...(lv.sheet.at ?? []), lv.sheet.scale, lv.sheet.picture].filter(Number.isFinite).length === 6 && lv.sheet.scale > 0)) out.push(`${where}: sheet says where the plan is on the drawing; leave it as it was read, or take it out.`);
    if (lv.curves !== undefined && !Array.isArray(lv.curves)) return out.push(`${where}: curves must be a list of { wall, bow }.`);
    const straight = wallsOf({ ...lv, curves: undefined }), bent = new Set<number>();
    const wrong = (lv.curves ?? []).flatMap((c, ci) => {
      const w = straight[c?.wall], name = `${where}, curve ${ci + 1}`;
      if (!w) return [`${name}: there is no wall ${c?.wall} (this level has walls 0 to ${straight.length - 1}).`];
      if (bent.has(c.wall)) return [`${name}: wall ${c.wall} has a curve already.`];
      bent.add(c.wall);
      if (!Number.isFinite(c.bow) || !c.bow) return [`${name}: bow must be a number of metres: how far the wall's middle stands to the left of its ends, or to the right when negative.`];
      const o = circleOf({ ...w, bow: c.bow });
      return !o || Math.abs(c.bow) > w.length || o.r <= (w.thickness ?? b.wallThickness) / 2 + 0.1 ? [`${name}: wall ${c.wall} cannot bend that far. Its bow can be up to ${w.length.toFixed(2)} m, and its curve must be wider than the wall is thick.`] : [];
    });
    if (wrong.length) return out.push(...wrong);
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
      if (!Object.hasOwn(SHAPES, f.kind)) out.push(`${where}, fitting ${fi + 1}: unknown kind "${f.kind}" (use ${Object.keys(SHAPES).join(', ')}).`);
      else if (!(f.size?.[0] > 0 && f.size?.[1] > 0) || !f.at?.every(Number.isFinite)) out.push(`${where}, fitting ${fi + 1}: needs at [x, y] and a positive size [width, depth].`);
      else if (f.kind === 'model' && !(f.h! > 0 && typeof f.name === 'string' && f.name && typeof f.file === 'string')) out.push(`${where}, fitting ${fi + 1}: a model needs a name, its height h and the fingerprint of its file.`);
      else if (f.name !== undefined && typeof f.name !== 'string') out.push(`${where}, fitting ${fi + 1}: its name must be in quotes.`);
      else if (f.up !== undefined && !(Number.isFinite(f.up) && f.up >= 0)) out.push(`${where}, fitting ${fi + 1}: up is how high above the floor it stands, in metres, and cannot be below 0.`);
    });
  });
  if (b.roof !== undefined && !out.length) {
    const r = b.roof, top = ceilingOf(b);
    if (!r || ![r.eaves, r.ridge, r.overhang ?? 0].every(Number.isFinite) || !(r.hip === true || r.wings === true || ['x', 'y'].includes(r.along!)) || (r.along !== undefined && !['x', 'y'].includes(r.along)) || (r.hip && r.wings) || (r.overhang ?? 0) < 0) out.push('roof: needs eaves and ridge, heights in metres from the ground floor, and along, "x" or "y", the way the ridge runs, or hip, true, or wings, true.');
    else if ((r.hip || r.wings) && (b.levels[b.levels.length - 1].curves?.length || !square(b.levels[b.levels.length - 1].outline))) out.push(`roof: a ${r.hip ? 'hipped roof' : 'roof with wings'} needs a top floor with straight outside walls and square corners.`);
    else if (r.wings && !winged(b.levels[b.levels.length - 1].outline, 0, r.along)) out.push('roof: two wings in one line are not equally wide here, so a gable would stand over the inside of the building. Take hip, true, instead.');
    else if (r.eaves < top - 1e-9) out.push(`roof: the eaves are below the top floor's ceiling, which is ${top.toFixed(2)} m from the ground floor.`);
    else if (r.ridge < r.eaves + ROOF + 0.1) out.push(`roof: the ridge must be at least ${(ROOF + 0.1).toFixed(1)} m above the eaves.`);
    else if (b.parapet || b.balustrade) out.push('roof: a pitched roof has no parapet or balustrade. Take one or the other out.');
  }
  if (!out.length) out.push(...wrongFinishes(b));
  return out;
}

const ROOF = 0.2, CEILING = 0.05; // m: how thick a pitched roof is, straight down through it, and the ceiling under it
/** The height of the top floor's ceiling. */
const ceilingOf = (b: Building) => b.levels.reduce((h, l) => h + l.height, b.base ?? 0) + (b.slab ?? 0.2) * (b.levels.length - 1);

/** A flat shape on the plan made solid between two heights, each a flat or sloping plane over it. The shape runs anticlockwise.
 *  Where the two heights meet there is one corner, not two in one place, and no side: other programs refuse a face with nothing in it. */
const between = (ring: Point[], low: (p: Point) => number, high: (p: Point) => number): { points: P3[]; faces: number[][] } => {
  const own = ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-5; }), n = own.length;
  const points = own.map((p): P3 => [...p, low(p)]), up = own.map((p, i) => (high(p) - low(p) < 1e-5 ? i : points.push([...p, high(p)]) - 1));
  return { points, faces: [own.map((_, i) => n - 1 - i), up, ...own.map((_, i) => [i, (i + 1) % n, up[(i + 1) % n], up[i]])].map((f) => f.filter((v, i) => v !== f[(i + 1) % f.length])).filter((f) => f.length > 2) };
};
/** What of a shape lies on one side of a line across the plan: `far` keeps where k * v[axis] > k * at. */
const cut = (ring: Point[], axis: 0 | 1, at: number, k: 1 | -1): Point[] => ring.flatMap((p, i) => {
  const q = ring[(i + 1) % ring.length], [a, z] = [k * (p[axis] - at), k * (q[axis] - at)];
  return [...(a >= 0 ? [p] : []), ...(a * z < 0 ? [[p[0] + ((q[0] - p[0]) * a) / (a - z), p[1] + ((q[1] - p[1]) * a) / (a - z)] as Point] : [])];
});
const around = (r: Point[]) => r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % r.length]; return s + x * y2 - x2 * y; }, 0);

type Sloping = { points: P3[]; faces: number[][] };
/** A pitched roof: its slopes, and what of the outside walls stands between the top floor's ceiling and the roof. */
export function roofOf(b: Building): { slopes: (Sloping & { outline: Point[]; area: number; low: (p: Point) => number })[]; gables: (Sloping & { wall: number })[]; under: (p: Point) => number } | null {
  if (!b.roof) return null;
  if (b.roof.hip || b.roof.wings) return hipOf(b, b.roof);
  const { eaves, ridge, along, overhang = 0.4 } = b.roof, top = b.levels[b.levels.length - 1], line = outlineOf(top), axis = along === 'x' ? 1 : 0, vs = line.map((p) => p[axis]);
  const [lo, hi] = [Math.min(...vs), Math.max(...vs)], mid = (lo + hi) / 2, half = (hi - lo) / 2, fall = (ridge - ROOF - eaves) / half;
  const under = (p: Point) => ridge - ROOF - fall * Math.abs(p[axis] - mid), over = (p: Point) => under(p) + ROOF;
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]), o = overhang + b.wallThickness / 2;
  const box: Point[] = [[Math.min(...xs) - o, Math.min(...ys) - o], [Math.max(...xs) + o, Math.min(...ys) - o], [Math.max(...xs) + o, Math.max(...ys) + o], [Math.min(...xs) - o, Math.max(...ys) + o]];
  const slopes = ([-1, 1] as const).map((k) => { const outline = cut(box, axis, mid, k); return { outline, ...between(outline, under, over), area: area(outline) * Math.hypot(1, fall), low: (p: Point) => ridge - ROOF - fall * k * (p[axis] - mid) }; });
  const ceiling = ceilingOf(b), gables = outsideOf(top).flatMap((w, wall) => straights(w, b.wallThickness).flatMap((p) => {
    const t = (w.thickness ?? b.wallThickness) / 2, [r0, r1] = runOf(p, b.wallThickness), P = (s: number, d: number) => pointOn(p, s, d);
    const strip = [P(-r0, -t), P(p.length + r1, -t), P(p.length + r1, t), P(-r0, t)];
    return ([-1, 1] as const).flatMap((k) => { // each side of the ridge on its own, so that its top is one slope; none where the roof has come down to the ceiling
      const ring = cut(cut(strip, axis, mid, k), axis, mid + (k * (ridge - ROOF - ceiling)) / fall, k === 1 ? -1 : 1);
      return ring.length > 2 && Math.abs(around(ring)) > 1e-6 ? [{ wall, ...between(around(ring) > 0 ? ring : [...ring].reverse(), () => ceiling, under) }] : [];
    });
  }));
  return { slopes, gables, under };
}

/** A roof that slopes up from every outside wall, or one with a gable at the end of each wing: with a valley where two wings meet. */
function hipOf(b: Building, { eaves, ridge, along, wings, overhang = 0.4 }: Roof): NonNullable<ReturnType<typeof roofOf>> {
  const top = b.levels[b.levels.length - 1], o = overhang + b.wallThickness / 2, ceiling = ceilingOf(b), { faces, half } = (wings && winged(top.outline, o, along)) || hipped(top.outline, o), fall = (ridge - ROOF - eaves) / half;
  const planes = faces.map((f) => ({ ...f, low: (p: Point) => eaves + fall * (f.inward(p) - o) }));
  const slopes = planes.map(({ outline, low }) => ({ outline, ...between(outline, low, (p) => low(p) + ROOF), area: area(outline) * Math.hypot(1, fall), low }));
  const gables = outsideOf(top).flatMap((w, wall) => {
    const t = (w.thickness ?? b.wallThickness) / 2, [r0, r1] = runOf(w, b.wallThickness), P = (s: number, d: number) => pointOn(w, s, d), strip = [P(-r0, -t), P(w.length + r1, -t), P(w.length + r1, t), P(-r0, t)];
    return planes.flatMap(({ outline, low }) => shared(strip, outline).map((r) => trim(r, (p) => low(p) - ceiling - 1e-6)).filter((r) => r.length > 2 && area(r) > 1e-5).map((r) => ({ wall, ...between(r, () => ceiling, low) })));
  });
  return { slopes, gables, under: (p) => planes.find((f) => within(f.outline, p))?.low(p) ?? eaves };
}
const within = (ring: Point[], [x, y]: Point) => ring.reduce((n, p, i) => { const q = ring[(i + 1) % ring.length]; return p[1] > y !== q[1] > y && x < p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]) ? !n : n; }, false);

/**
 * Cut each wall into solid boxes around its openings. Walls are extended by half their thickness at
 * both ends so corners close; lengths in the spec are centreline lengths, as on most dimension strings.
 */
export function pieces(b: Building, covered = false): Piece[] {
  const t = b.wallThickness;
  const slab = b.slab ?? 0.2;
  const F = 0.05; // window frame width
  const out: Piece[] = [];
  // A box along wall w: s0 to s1 along its centreline, y0 to y1 above `at` (the floor it stands on).
  const box = (w: Wall, at: number, s0: number, s1: number, y0: number, y1: number, kind: 'wall' | 'glass' | 'frame' = 'wall', depth = w.thickness ?? t, roof = false) => {
    if (s1 - s0 < 1e-6 || y1 - y0 < 1e-6) return;
    if (w.bow) {
      for (const p of straights({ ...w, thickness: depth }, depth, [s0, s1])) box(p, at, -p.run![0], p.length + p.run![1], y0, y1, kind, depth, roof);
      return;
    }
    const th = Math.atan2(w.to[1] - w.from[1], w.to[0] - w.from[0]), c = (s0 + s1) / 2;
    out.push({
      kind, rotY: th, size: [s1 - s0, y1 - y0, depth], exterior: w.exterior, ...(roof && { roof }),
      center: [w.from[0] + Math.cos(th) * c, at + (y0 + y1) / 2, -(w.from[1] + Math.sin(th) * c)],
    });
  };
  // covered: the outside walls go on past the edge of each slab, which ends on their centrelines, as they do on a real house. A millimetre short of its faces, so none lies in the plane of another.
  const cover = (lv: Level, at: number, roof = false) => covered && outsideOf(lv).forEach((w) => { const [r0, r1] = runOf(w, t); box(w, at, -r0, w.length + r1, 0.001 - slab, -0.001, 'wall', w.thickness ?? t, roof); });
  let floor = b.base ?? 0;
  b.levels.forEach((lv) => {
    out.push({ kind: 'slab', outline: outlineOf(lv), y: floor - slab, thickness: slab });
    cover(lv, floor);
    wallsOf(lv).forEach((w, wi) => {
      const holes = (lv.openings ?? []).filter((o) => o.wall === wi).sort((a, z) => a.at - z.at);
      const run = runOf(w, t);
      let cursor = -run[0];
      for (const o of holes) {
        const bottom = o.kind === 'door' || o.sill === undefined ? 0 : o.sill, top = bottom + o.height;
        box(w, floor, cursor, o.at, 0, lv.height);
        box(w, floor, o.at, o.at + o.width, 0, bottom); // below a window
        box(w, floor, o.at, o.at + o.width, top, lv.height); // above the opening
        for (const { hinge, tip, shut } of bottom ? [] : leavesOf(w, o, t)) { // each leaf stands open, just inside the jamb it hangs on
          const D = 0.04, r = len(hinge, shut), [ux, uy] = [(shut[0] - hinge[0]) / r, (shut[1] - hinge[1]) / r];
          out.push({ kind: 'thing', mat: 'wood', leaf: true, rotY: Math.atan2(tip[1] - hinge[1], tip[0] - hinge[0]), size: [r, o.height, D],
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
      for (const [i, [x0, x1, y0, y1, z0, z1, mat]] of partsOf(f).entries()) {
        const lx = (x0 + x1) / 2, ly = (y0 + y1) / 2, px = f.at[0] + lx * cos - ly * sin, py = f.at[1] + lx * sin + ly * cos;
        out.push({ kind: 'thing', mat, ...(f.kind === 'stair' || f.kind === 'landing' ? { step: true } : f.kind === 'model' ? { of: f } : { made: i ? true : { f, at: [f.at[0], floor, -f.at[1]] } }), rotY: r, size: [x1 - x0, z1 - z0, y1 - y0], center: [px, floor + (z0 + z1) / 2, -py] });
      }
    }
    floor += lv.height + slab;
  });
  const top = b.levels[b.levels.length - 1];
  const pitched = roofOf(b);
  if (pitched) {
    out.push({ kind: 'slab', outline: outlineOf(top), y: floor - slab, thickness: CEILING, roof: true });
    for (const { points, faces } of pitched.gables) out.push({ kind: 'solid', of: 'wall', points, faces, exterior: true, roof: true });
    for (const { points, faces } of pitched.slopes) out.push({ kind: 'solid', of: 'slab', points, faces, roof: true });
    return out;
  }
  out.push({ kind: 'slab', outline: outlineOf(top), y: floor - slab, thickness: slab, roof: true }); // flat roof
  cover(top, floor, true);
  if (b.parapet) for (const w of outsideOf(top)) { // round the roof edge, on top of the roof slab
    const [r0, r1] = runOf(w, t);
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
          { wall: 2, at: 0.6, width: 3, height: 2.2, sill: 0.3, kind: 'window' },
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
  {
    name: 'House with a round end and a pitched roof',
    wallThickness: 0.23,
    roof: { eaves: 3, ridge: 5.6, along: 'x', overhang: 0.5 },
    levels: [{
      name: 'Ground', height: 3,
      outline: [[0, 0], [9, 0], [9, 7], [0, 7]],
      walls: [[[5, 0], [5, 4.2], 0.12], [[5, 4.2], [0, 4.2], 0.12], [[5, 4.2], [5, 7], 0.12]],
      curves: [{ wall: 1, bow: -2.2 }, { wall: 6, bow: -0.8 }],
      rooms: [{ name: 'Living room', at: [8, 3.5] }, { name: 'Bedroom', at: [2.5, 2] }, { name: 'Kitchen', at: [2.5, 5.6] }],
      openings: [
        { wall: 0, at: 6.4, width: 1, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
        { wall: 1, at: 1.6, width: 1.8, height: 1.5, sill: 0.8, kind: 'window' },
        { wall: 1, at: 5.2, width: 1.8, height: 1.5, sill: 0.8, kind: 'window' },
        { wall: 0, at: 1.7, width: 1.5, height: 1.2, sill: 0.9, kind: 'window' },
        { wall: 3, at: 0.8, width: 1.2, height: 1.2, sill: 1, kind: 'window' },
        { wall: 4, at: 2.8, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'end', opens: 'left' },
        { wall: 6, at: 1, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
      ],
    }],
  },
  {
    name: 'L-shaped bungalow with a hipped roof',
    wallThickness: 0.23,
    roof: { eaves: 2.8, ridge: 5.2, hip: true, overhang: 0.5 },
    levels: [{
      name: 'Ground', height: 2.8,
      outline: [[0, 0], [14, 0], [14, 6.5], [7, 6.5], [7, 11.5], [0, 11.5]],
      walls: [[[7, 0], [7, 6.5], 0.12], [[0, 6.5], [7, 6.5], 0.12], [[10.6, 0], [10.6, 6.5], 0.12], [[7, 3.6], [10.6, 3.6], 0.12]],
      rooms: [{ name: 'Living room', at: [3.5, 3.2] }, { name: 'Kitchen', at: [3.5, 9] }, { name: 'Bathroom', at: [8.8, 1.8] }, { name: 'Study', at: [8.8, 5] }, { name: 'Bedroom', at: [12.3, 3.2] }],
      openings: [
        { wall: 0, at: 5, width: 1, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
        { wall: 0, at: 1.4, width: 1.8, height: 1.3, sill: 0.8, kind: 'window' },
        { wall: 0, at: 8.4, width: 0.8, height: 0.6, sill: 1.5, kind: 'window' },
        { wall: 1, at: 2.4, width: 1.8, height: 1.3, sill: 0.8, kind: 'window' },
        { wall: 2, at: 4.6, width: 1.2, height: 1.3, sill: 0.8, kind: 'window' },
        { wall: 3, at: 1.8, width: 1.5, height: 2.1, kind: 'door', door: 'double', opens: 'right' },
        { wall: 4, at: 2.6, width: 1.8, height: 1.3, sill: 0.8, kind: 'window' },
        { wall: 5, at: 2, width: 1.5, height: 1.3, sill: 0.8, kind: 'window' },
        { wall: 5, at: 7.6, width: 1.8, height: 1.3, sill: 0.8, kind: 'window' },
        { wall: 6, at: 4.6, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
        { wall: 7, at: 3, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
        { wall: 8, at: 4.6, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
        { wall: 9, at: 1.3, width: 0.8, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
      ],
    }],
  },
  {
    name: 'House with two gabled wings',
    wallThickness: 0.25,
    roof: { eaves: 5.7, ridge: 8.6, wings: true, overhang: 0.4 },
    levels: [
      {
        name: 'Ground', height: 2.7,
        outline: [[0, 0], [13, 0], [13, 6.6], [6, 6.6], [6, 11.4], [0, 11.4]],
        walls: [[[6, 0], [6, 6.6], 0.12], [[0, 6.6], [6, 6.6], 0.12], [[9.2, 0], [9.2, 6.6], 0.12]],
        rooms: [{ name: 'Living room', at: [3, 3.3] }, { name: 'Kitchen', at: [3, 9] }, { name: 'Hall', at: [6.6, 1] }, { name: 'Dining room', at: [11.1, 3.3] }],
        fixtures: [{ kind: 'stair', at: [8.6, 3.9], size: [1, 3.4], from: 0, to: 2.9 }],
        openings: [
          { wall: 0, at: 6.9, width: 1, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
          { wall: 0, at: 1.8, width: 2.4, height: 1.4, sill: 0.8, kind: 'window' },
          { wall: 0, at: 10.2, width: 1.8, height: 1.4, sill: 0.8, kind: 'window' },
          { wall: 1, at: 2.2, width: 2.2, height: 2.1, sill: 0.1, kind: 'window' },
          { wall: 2, at: 1.2, width: 1.8, height: 1.4, sill: 0.8, kind: 'window' },
          { wall: 3, at: 1.4, width: 1.8, height: 2.1, kind: 'door', door: 'double', opens: 'right' },
          { wall: 4, at: 2.1, width: 1.8, height: 1.2, sill: 1, kind: 'window' },
          { wall: 5, at: 7.2, width: 1.8, height: 1.4, sill: 0.8, kind: 'window' },
          { wall: 6, at: 1, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
          { wall: 7, at: 4.4, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'end', opens: 'left' },
          { wall: 8, at: 1, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
        ],
      },
      {
        name: 'First floor', height: 2.6,
        outline: [[0, 0], [13, 0], [13, 6.6], [6, 6.6], [6, 11.4], [0, 11.4]],
        walls: [[[6, 0], [6, 6.6], 0.12], [[0, 6.6], [6, 6.6], 0.12], [[9.2, 0], [9.2, 6.6], 0.12]],
        rooms: [{ name: 'Bedroom 1', at: [3, 3.3] }, { name: 'Bedroom 2', at: [3, 9] }, { name: 'Landing', at: [6.6, 1] }, { name: 'Bedroom 3', at: [11.1, 3.3] }],
        openings: [
          { wall: 0, at: 2.1, width: 1.8, height: 1.2, sill: 0.9, kind: 'window' },
          { wall: 0, at: 6.9, width: 1, height: 1.2, sill: 0.9, kind: 'window' },
          { wall: 0, at: 10.2, width: 1.8, height: 1.2, sill: 0.9, kind: 'window' },
          { wall: 1, at: 2.4, width: 1.8, height: 1.2, sill: 0.9, kind: 'window' },
          { wall: 3, at: 1.6, width: 1.4, height: 1.2, sill: 0.9, kind: 'window' },
          { wall: 4, at: 2.1, width: 1.8, height: 1.2, sill: 0.9, kind: 'window' },
          { wall: 5, at: 7.2, width: 1.8, height: 1.2, sill: 0.9, kind: 'window' },
          { wall: 6, at: 1, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'left' },
          { wall: 7, at: 4.4, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'end', opens: 'left' },
          { wall: 8, at: 1, width: 0.9, height: 2.1, kind: 'door', door: 'single', hinge: 'start', opens: 'right' },
        ],
      },
    ],
  },
];

export const FIRST = SAMPLES.length - 1; // the one the page opens with: a house shows more of what it can do than a box
