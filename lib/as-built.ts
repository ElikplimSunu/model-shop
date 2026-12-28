// A scan of a real floor laid on the model read from its drawing: which walls stand where they were drawn, and which do not.
// The scan is a cloud of points from a phone or a laser scanner, in metres. All of it runs in the browser: the scan is not sent anywhere.
import { addWall, moveWall, remove } from './edit.ts';
import { wallsOf, type Building, type Point } from './building.ts';
import type { Change } from './compare.ts';

/** What a wall that differs asks for: move these pieces of it by this much, take them out, or put one in. */
export type Fix = { move: number[]; by: Point } | { drop: number[] } | { add: [Point, Point, number] };
export type Found = Change & { fix: Fix };
export type Fit = { x: number; y: number; turn: number; share: number }; // where the scan lies on the plan: moved, turned (radians), and how much of it falls on drawn walls
export type AsBuilt = { found: Found[]; notes: string[]; fit: Fit; alike: boolean; dots: Point[]; checked: number; seen: number };

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const middle = (v: number[]) => [...v].sort((a, z) => a - z)[Math.floor(v.length / 2)];
const m = (v: number) => `${v.toFixed(2)} m`;
const thin = <T>(v: T[], most: number) => (v.length > most ? v.filter((_, i) => i % Math.ceil(v.length / most) === 0) : v);

// ---------- the file ----------

const SIZES: Record<string, [number, 'getInt8' | 'getUint8' | 'getInt16' | 'getUint16' | 'getInt32' | 'getUint32' | 'getFloat32' | 'getFloat64']> = {
  char: [1, 'getInt8'], int8: [1, 'getInt8'], uchar: [1, 'getUint8'], uint8: [1, 'getUint8'], short: [2, 'getInt16'], int16: [2, 'getInt16'], ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
  int: [4, 'getInt32'], int32: [4, 'getInt32'], uint: [4, 'getUint32'], uint32: [4, 'getUint32'], float: [4, 'getFloat32'], float32: [4, 'getFloat32'], double: [8, 'getFloat64'], float64: [8, 'getFloat64'],
};
const MOST = 3_000_000; // points used: more are thinned out evenly

/** The points of a .ply file or of a plain list (.xyz, .txt, .csv, .pts), as x, y, z in turn, and their colours when the file has them. Throws an Error with words for the page. */
export function readCloud(bytes: ArrayBuffer): { points: Float64Array; colors: Uint8Array | null } {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 65536)), out: number[] = [], paint: number[] = [];
  const put = (x: number, y: number, z: number, c?: number[]) => { if (Number.isFinite(x + y + z)) { out.push(x, y, z); if (c) paint.push(...c.map((v) => Math.max(0, Math.min(255, Math.round(v) || 0)))); } };
  if (/^ply\r?\n/.test(head)) {
    const end = head.match(/end_header\r?\n/), at = end ? end.index! + end[0].length : 0;
    const lines = head.slice(0, at).split(/\r?\n/), kind = lines.find((l) => l.startsWith('format'))?.split(/\s+/)[1];
    const first = lines.findIndex((l) => l.startsWith('element')), count = Number(lines[first]?.match(/^element\s+vertex\s+(\d+)/)?.[1]);
    const props: string[][] = [];
    for (let i = first + 1; lines[i]?.startsWith('property') || lines[i]?.startsWith('comment'); i++) if (lines[i].startsWith('property')) props.push(lines[i].split(/\s+/).slice(1));
    const find = (...names: string[]) => names.map((k) => props.findIndex((p) => p[1] === k)), where = find('x', 'y', 'z');
    if (!at || !count || where.includes(-1) || props.some((p) => !SIZES[p[0]])) throw new Error('This .ply file has no list of points in it.');
    // colours stand as red, green and blue, whole numbers to 255 or parts of 1; a gaussian splat keeps them as the first term of a series
    const [plain, splat] = [find('red', 'green', 'blue'), find('f_dc_0', 'f_dc_1', 'f_dc_2')], hue = !plain.includes(-1) ? plain : !splat.includes(-1) ? splat : null;
    const shade = hue === splat ? (v: number) => 255 * (0.5 + 0.28209479 * v) : hue && /^(float|double)/.test(props[hue[0]][0]) ? (v: number) => 255 * v : hue && SIZES[props[hue[0]][0]][0] === 2 ? (v: number) => v / 257 : (v: number) => v;
    const skip = Math.ceil(count / MOST);
    if (kind === 'ascii') {
      const rows = new TextDecoder().decode(bytes.slice(at)).split('\n');
      for (let i = 0; i < count; i += skip) { const v = (rows[i] ?? '').trim().split(/\s+/).map(Number); put(v[where[0]], v[where[1]], v[where[2]], hue?.map((k) => shade(v[k]))); }
    } else {
      const starts = props.map((_, i) => props.slice(0, i).reduce((s, p) => s + SIZES[p[0]][0], 0)), long = props.reduce((s, p) => s + SIZES[p[0]][0], 0), view = new DataView(bytes, at), little = kind === 'binary_little_endian';
      if (view.byteLength < count * long) throw new Error('This .ply file ends before its last point. Was the download finished?');
      const get = (i: number, k: number) => view[SIZES[props[k][0]][1]](i * long + starts[k], little);
      for (let i = 0; i < count; i += skip) put(get(i, where[0]), get(i, where[1]), get(i, where[2]), hue?.map((k) => shade(get(i, k))));
    }
  } else {
    if (head.includes('\0') || /^(ASTM-E57|LASF)/.test(head)) throw new Error('This kind of scan file cannot be opened here. Save the scan as .ply or .xyz in the program that made it.');
    const rows = new TextDecoder().decode(bytes).split('\n'), skip = Math.ceil(rows.length / MOST);
    let tinted: boolean | null = null; // red, green and blue are the last three of a row, after an intensity in some
    for (let i = 0; i < rows.length; i += skip) {
      const v = rows[i].trim().split(/[\s,;]+/).map(Number); if (v.length < 3 || !Number.isFinite(v[0] + v[1] + v[2])) continue;
      const c = v.slice(-3); tinted ??= v.length >= 6 && v.length <= 7 && c.every((q) => Number.isInteger(q) && q >= 0 && q <= 255);
      put(v[0], v[1], v[2], tinted ? c : undefined);
    }
  }
  if (out.length < 3 * 2000) throw new Error('There are too few points in this file to find walls in. Save the scan as a point cloud, not as a drawing or a list of corners.');
  return { points: Float64Array.from(out), colors: paint.length === out.length ? Uint8Array.from(paint) : null };
}
export const readPoints = (bytes: ArrayBuffer) => readCloud(bytes).points;

// ---------- the scan as a plan ----------

const range = (v: Float64Array, k: number) => { let [a, z] = [Infinity, -Infinity]; for (let i = k; i < v.length; i += 3) { if (v[i] < a) a = v[i]; if (v[i] > z) z = v[i]; } return [a, z]; };
const CELL = 0.05;
const BIN = 0.1; // metres of wall that one dot speaks for

type Flat = { walls: Point[]; ground: Point[] };
const flat = new WeakMap<Float64Array, Flat>(), placed = new WeakMap<Float64Array, Fit[]>(); // a scan is looked at again after each correction of the model, and then lies where it lay

/** How many points there are at each height, in steps of 2 cm. */
const layer = (v: Float64Array, k: number) => { const [a, z] = range(v, k), bins = new Uint32Array(Math.floor((z - a) / 0.02) + 2); for (let i = k; i < v.length; i += 3) bins[Math.floor((v[i] - a) / 0.02)]++; return { bins, a }; };
/** Whether y points up. Floor and ceiling hold more points at one height than any wall does at one place. Scanners write z up, phones y up. */
export function lying(v: Float64Array): boolean {
  const best = (k: number) => { const b = layer(v, k).bins.sort().reverse(); return b[0] + b[1] + b[2] + b[3]; };
  return best(1) > 1.2 * best(2);
}
/** Where the floor lies, and the ceiling, or where one would be. */
export function heights(v: Float64Array): { low: number; high: number } {
  const { bins, a } = layer(v, 2), pair = (i: number) => bins[i] + (bins[i + 1] ?? 0), top = bins.reduce((m, _, i) => Math.max(m, pair(i)), 0);
  const levels = [...bins.keys()].filter((i) => pair(i) > 0.2 * top), low = a + (levels[0] + 1) * 0.02;
  const over = levels.filter((i) => a + i * 0.02 > low + 1.9), high = over.length ? a + over[over.length - 1] * 0.02 : low + 2.6; // no ceiling in the scan: as if there were one
  return { low, high };
}

/** The walls of the scan as dots on a plan, and the floor it saw. Everything else is furniture, or people. */
export function flatten(raw: Float64Array): Flat {
  const known = flat.get(raw); if (known) return known;
  const v = Float64Array.from(raw), sizes = [0, 1, 2].map((k) => { const [a, z] = range(v, k); return z - a; });
  if (Math.max(...sizes) > 1000) for (let i = 0; i < v.length; i++) v[i] /= 1000; // in millimetres
  if (lying(v)) for (let i = 0; i < v.length; i += 3) [v[i + 1], v[i + 2]] = [-v[i + 2], v[i + 1]];
  const { low, high } = heights(v);
  // walls: high up, over most of the furniture, where there are points at most heights above one another
  const [z0, z1] = [low + 0.55 * (high - low), high - 0.12], steps = 6, cells = new Map<string, [number, number, number, number]>(), ground = new Map<string, Point>();
  for (let i = 0; i < v.length; i += 3) {
    const [x, y, z] = [v[i], v[i + 1], v[i + 2]];
    if (Math.abs(z - low) < 0.06) { const k = `${Math.floor(x / 0.02)} ${Math.floor(y / 0.02)}`; if (!ground.has(k)) ground.set(k, [x, y]); continue; }
    if (z < z0 || z > z1) continue;
    const k = `${Math.floor(x / CELL)} ${Math.floor(y / CELL)}`, c = cells.get(k) ?? [0, 0, 0, 0];
    c[0] += x; c[1] += y; c[2]++; c[3] |= 1 << Math.min(steps - 1, Math.floor(((z - z0) / (z1 - z0)) * steps));
    cells.set(k, c);
  }
  const tall = (n: number) => { let k = 0; for (; n; n &= n - 1) k++; return k; };
  const out: Flat = { walls: [...cells.values()].filter((c) => tall(c[3]) >= 0.5 * steps).map((c): Point => [c[0] / c[2], c[1] / c[2]]), ground: [...ground.values()] };
  flat.set(raw, out);
  return out;
}

// ---------- laying it on the drawing ----------

type Face = { a: Point; u: Point; L: number; wall: number; side: 1 | -1 };
type Wall = { from: Point; to: Point; u: Point; L: number; t: number; out: boolean; parts: number[] };

/** The straight walls of a floor. Pieces of one wall in a row count as one, because a reader may cut it at a crossing and may not. */
function straightWalls(b: Building, level: number): Wall[] {
  const all = wallsOf(b.levels[level]).map((w, i): Wall & { bent: boolean } => ({ from: w.from, to: w.to, L: w.length, u: [(w.to[0] - w.from[0]) / w.length, (w.to[1] - w.from[1]) / w.length], t: w.thickness ?? b.wallThickness, out: w.exterior, parts: [i], bent: !!w.bow })).filter((w) => w.L > 0.3 && !w.bent);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const [p, q] = [all[i], all[j]], at = (r: Point) => (r[0] - p.from[0]) * p.u[0] + (r[1] - p.from[1]) * p.u[1], off = (r: Point) => Math.abs((r[1] - p.from[1]) * p.u[0] - (r[0] - p.from[0]) * p.u[1]);
    if (p.out !== q.out || Math.abs(p.t - q.t) > 0.005 || off(q.from) > 0.02 || off(q.to) > 0.02 || Math.min(at(q.from), at(q.to)) > p.L + 0.02 || Math.max(at(q.from), at(q.to)) < -0.02) continue;
    const ends = [p.from, p.to, q.from, q.to].sort((r, s) => at(r) - at(s));
    all[i] = { ...p, from: ends[0], to: ends[3], L: at(ends[3]) - at(ends[0]), parts: [...p.parts, ...q.parts] }; all.splice(j, 1); i = -1; break;
  }
  return all;
}
const facesOf = (walls: Wall[]): Face[] => walls.flatMap((w, wall) => ([1, -1] as const).map((side) => ({ a: [w.from[0] - (w.u[1] * side * w.t) / 2, w.from[1] + (w.u[0] * side * w.t) / 2] as Point, u: w.u, L: w.L, wall, side })));

/** Which way most of it runs, from 0 up to a quarter turn: turned that far, the dots stand in the fewest rows. */
export function grain(all: Point[]): number {
  const dots = thin(all, 10_000);
  const crowd = (t: number) => { const [c, s] = [Math.cos(t), Math.sin(t)]; let sum = 0; for (const [p, q] of [[c, s], [-s, c]]) { const n = new Map<number, number>(); for (const d of dots) { const k = Math.round((d[0] * p + d[1] * q) / 0.03); n.set(k, (n.get(k) ?? 0) + 1); } for (const v of n.values()) sum += v * v; } return sum; };
  const around = (from: number, to: number, step: number) => { let best = [from, -1]; for (let t = from; t < to; t += step) { const v = crowd(t); if (v > best[1]) best = [t, v]; } return best[0]; };
  const deg = Math.PI / 180, t = around(0, 90 * deg, 0.5 * deg);
  return around(t - 0.5 * deg, t + 0.5 * deg, 0.05 * deg);
}
const lay = ({ x, y, turn }: Omit<Fit, 'share'>) => { const [c, s] = [Math.cos(turn), Math.sin(turn)]; return ([p, q]: Point): Point => [p * c - q * s + x, p * s + q * c + y]; };

const box = (pts: Point[]) => pts.reduce((r, [x, y]) => [Math.min(r[0], x), Math.min(r[1], y), Math.max(r[2], x), Math.max(r[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

/** The places where most of the scan falls on drawn faces, turned each of these ways: first anywhere on the plan, coarsely and with a few of the dots, then round
 * the best of those with more of them. It may be a scan of one corridor of a large floor, so it is enough that its middle lies on the plan. */
function fits(dots: Point[], faces: Face[], turns: number[]): Fit[] {
  const drawn = faces.flatMap((f) => Array.from({ length: Math.ceil(f.L / CELL) }, (_, i): Point => [f.a[0] + f.u[0] * i * CELL, f.a[1] + f.u[1] * i * CELL])), [x0, y0, x1, y1] = box(drawn);
  const grid = (cell: number, on = 1) => { // the plan in squares: 1 within one square of a drawn face, and `on` where it runs
    const w = Math.ceil((x1 - x0) / cell) + 3, h = Math.ceil((y1 - y0) / cell) + 3, near = new Uint8Array(w * h);
    for (const [x, y] of drawn) { const at = (Math.floor((y - y0) / cell) + 1) * w + Math.floor((x - x0) / cell) + 1; for (const k of [-w, 0, w]) near.fill(1, at + k - 1, at + k + 2); }
    if (on > 1) for (const [x, y] of drawn) near[(Math.floor((y - y0) / cell) + 1) * w + Math.floor((x - x0) / cell) + 1] = on;
    const place = (v: number[], from: number) => Int32Array.from(v, (q) => Math.floor((q - from) / cell) + 1);
    /** What the dots fall on when they are pushed so many squares. `enough`: how many of the first hundred it takes to go on. */
    const count = (X: Int32Array, Y: Int32Array, i: number, j: number, enough = 0) => {
      let n = 0;
      for (let k = 0; k < X.length; k++) { const [x, y] = [X[k] + i, Y[k] + j]; if (x >= 0 && y >= 0 && x < w && y < h) n += near[y * w + x]; if (k === 99 && n < enough) return 0; }
      return n;
    };
    return { place, count, cell };
  };
  const wide = grid(3 * CELL), fine = grid(CELL, 2), most = thin(dots, 6000), few = thin(dots, 500).map((p, i) => ({ p, r: (i * 0.618034) % 1 })).sort((a, z) => a.r - z.r).map((q) => q.p); // mixed, so that the first hundred speak for all
  return turns.flatMap((turn) => {
    const to = lay({ x: 0, y: 0, turn }), P = few.map(to), mid = [mean(P.map((p) => p[0])), mean(P.map((p) => p[1]))], X = wide.place(P.map((p) => p[0]), x0), Y = wide.place(P.map((p) => p[1]), y0);
    const good: { i: number; j: number; n: number }[] = []; let top = 0;
    for (let j = Math.floor((y0 - mid[1]) / wide.cell); j * wide.cell < y1 - mid[1]; j++) for (let i = Math.floor((x0 - mid[0]) / wide.cell); i * wide.cell < x1 - mid[0]; i++) {
      const n = wide.count(X, Y, i, j, 50); if (n > 0.75 * top && n) good.push({ i, j, n }); if (n > top) top = n;
    }
    const places: typeof good = [];
    for (const g of good.sort((a, z) => z.n - a.n)) { if (places.every((q) => Math.max(Math.abs(q.i - g.i), Math.abs(q.j - g.j)) > 3)) places.push(g); if (places.length === 5) break; }
    const Q = most.map(to), U = fine.place(Q.map((p) => p[0]), x0), V = fine.place(Q.map((p) => p[1]), y0);
    return places.map(({ i, j }) => {
      let best: Fit = { x: 0, y: 0, turn, share: -1 };
      for (let dj = 3 * j - 10; dj <= 3 * j + 10; dj++) for (let di = 3 * i - 10; di <= 3 * i + 10; di++) { const share = fine.count(U, V, di, dj) / (2 * Q.length); if (share > best.share) best = { x: di * CELL, y: dj * CELL, turn, share }; }
      return best;
    });
  });
}

/** The nearest drawn face to a point: how far off it is, to the left of the face's line, and which one. */
function onFace(faces: Face[], [x, y]: Point, over: number, reach: number): { d: number; f: Face } | null {
  let best: { d: number; f: Face } | null = null;
  for (const f of faces) {
    const [dx, dy] = [x - f.a[0], y - f.a[1]], s = dx * f.u[0] + dy * f.u[1];
    if (s < -over || s > f.L + over) continue;
    const d = dy * f.u[0] - dx * f.u[1];
    if (Math.abs(d) < (best ? Math.abs(best.d) : reach)) best = { d, f };
  }
  return best;
}

/** Turned and pushed until the dots lie on the faces they are near. Those further off, on walls that moved, have no say. */
function settle(dots: Point[], faces: Face[], fit: Fit): Fit {
  let { x, y, turn } = fit;
  const some = thin(dots, 8000), c0 = [mean(some.map((p) => p[0])), mean(some.map((p) => p[1]))] as Point;
  for (let round = 0; round < 12; round++) {
    const to = lay({ x, y, turn }), mid = to(c0), A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], B = [0, 0, 0];
    for (const p of some) {
      const q = to(p), hit = onFace(faces, q, 0.1, round < 4 ? 0.12 : 0.04); if (!hit) continue;
      const n = [-hit.f.u[1], hit.f.u[0]], row = [n[0], n[1], n[1] * (q[0] - mid[0]) - n[0] * (q[1] - mid[1])];
      for (let i = 0; i < 3; i++) { B[i] -= row[i] * hit.d; for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j]; }
    }
    const det = (M: number[][]) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]), D = det(A);
    if (Math.abs(D) < 1e-6) break;
    const [dx, dy, dt] = [0, 1, 2].map((k) => det(A.map((r, i) => r.map((v, j) => (j === k ? B[i] : v)))) / D);
    if (Math.hypot(dx, dy) > 0.15) break; // too few of them lie along one way to say
    turn += dt; const [c, s] = [Math.cos(turn), Math.sin(turn)];
    x = mid[0] + dx - (c0[0] * c - c0[1] * s); y = mid[1] + dy - (c0[0] * s + c0[1] * c);
    if (Math.hypot(dx, dy) < 1e-5 && Math.abs(dt) < 1e-6) break;
  }
  const to = lay({ x, y, turn });
  return { x, y, turn, share: some.filter((p) => onFace(faces, to(p), 0.1, 0.05)).length / some.length };
}

/** The last centimetres go by vote of whole walls: a wall that was moved a little must not pull the rest along, and an outside wall is the least likely to have moved. */
function vote(dots: Point[], walls: Wall[], fit: Fit): Fit {
  let next = fit;
  for (const across of [false, true]) {
    const to = lay(next), P = dots.map(to), u0 = walls.reduce((a, w) => (w.L > a.L ? w : a)).u, dir: Point = across ? [-u0[1], u0[0]] : u0, n: Point = [-dir[1], dir[0]];
    const rows = walls.filter((w) => Math.abs(w.u[0] * n[0] + w.u[1] * n[1]) < 0.05).map((w) => ({
      w, near: P.map(([x, y]) => ({ s: (x - w.from[0]) * dir[0] + (y - w.from[1]) * dir[1], d: (x - w.from[0]) * n[0] + (y - w.from[1]) * n[1] })).map((q) => ({ ...q, s: w.u[0] * dir[0] + w.u[1] * dir[1] > 0 ? q.s : -q.s })).filter((q) => q.s > 0 && q.s < w.L && Math.abs(q.d) < w.t / 2 + 0.25),
    }));
    let best = { by: 0, score: -1 };
    for (let i = 0; i <= 80; i++) {
      const by = (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 0.005; // from no shift outwards
      const score = rows.reduce((sum, { w, near }) => sum + (w.out ? 2 : 1) * new Set(near.filter((q) => Math.abs(Math.abs(q.d + by) - w.t / 2) < 0.012).map((q) => Math.floor(q.s / BIN))).size, 0);
      if (score > best.score * 1.02) best = { by, score };
    }
    const left = rows.flatMap(({ w, near }) => near.map((q) => (q.d + best.by > 0 ? q.d + best.by - w.t / 2 : q.d + best.by + w.t / 2)).filter((d) => Math.abs(d) < 0.015)), by = best.by - (left.length ? mean(left) : 0);
    next = { ...next, x: next.x + n[0] * by, y: next.y + n[1] * by };
  }
  return next;
}

// ---------- what differs ----------

const REACH = 1.5; // metres: a wall that went further than this is one gone and one new

/** Lay a scan of one floor on its plan and list every wall that is more than `least` metres off. `which` takes another of the ways it fits, for a floor that looks much the same turned round. */
export function asBuilt(b: Building, level: number, points: Float64Array, least = 0.05, which = 0): AsBuilt {
  const { walls: raw, ground } = flatten(points), all = straightWalls(b, level), drawn = facesOf(all);
  if (raw.length < 100) throw new Error('No walls were found in this scan. It should show the walls up to the ceiling.');
  // a scan may be of one part of a large floor: only what is drawn round there has to do with it
  const beside = <T extends { L: number; u: Point }>(v: T[], from: (q: T) => Point, fit: Fit) => { const [x0, y0, x1, y1] = box(raw.map(lay(fit))); return v.filter((q) => { const [a, r] = [from(q), REACH / 2], z = [a[0] + q.u[0] * q.L, a[1] + q.u[1] * q.L]; return Math.max(a[0], z[0]) > x0 - r && Math.min(a[0], z[0]) < x1 + r && Math.max(a[1], z[1]) > y0 - r && Math.min(a[1], z[1]) < y1 + r; }); };
  const heart: Point = [mean(raw.map((p) => p[0])), mean(raw.map((p) => p[1]))], down = (f: Fit) => settle(raw, beside(drawn, (q) => q.a, f), f);
  const search = () => {
    const lean = grain(drawn.flatMap((f) => Array.from({ length: Math.ceil(f.L / 0.1) }, (_, i): Point => [f.a[0] + f.u[0] * i * 0.1, f.a[1] + f.u[1] * i * 0.1]))) - grain(raw), out: Fit[] = [];
    for (const f of fits(raw, drawn, [0, 1, 2, 3].map((q) => lean + (q * Math.PI) / 2)).sort((p, q) => q.share - p.share).slice(0, 6).map(down).sort((p, q) => q.share - p.share)) {
      const at = lay(f)(heart); if (!out.some((g) => { const o = lay(g)(heart); return Math.hypot(at[0] - o[0], at[1] - o[1]) < 0.3 && Math.cos(f.turn - g.turn) > 0.9; })) out.push(f); // two of them may settle in one place
    }
    return out;
  };
  const last = placed.get(points)?.map(down), ways = last && last[0].share > 0.95 * placed.get(points)![0].share ? last : search();
  if (!ways.length) throw new Error('This scan does not fit this floor. Is it the right floor?');
  placed.set(points, ways);
  const first = ways[which % ways.length], walls = beside(all, (w) => w.from, first), faces = facesOf(walls);
  const fit = vote(raw, walls, first), to = lay(fit), dots = raw.map(to), floor = ground.map(to);
  const says = `${Math.round(fit.share * 100)}% of its walls fall on drawn ones`, wrong = () => new Error(`This scan does not fit this floor: only ${says}. Is it the right floor?`);
  if (fit.share < 0.5) throw wrong();
  const notes: string[] = [];
  const alike = ways.length > 1 && ways[1].share > 0.85 * ways[0].share;
  if (fit.share < 0.75) notes.push(`Only ${says}. Make sure that it is a scan of this floor before you change anything.`);
  if (alike) notes.push(`The scan fits this floor nearly as well ${Math.cos(ways[1].turn - ways[0].turn) > 0.9 ? 'in another place' : 'turned round'}. If the changes look wrong, try the next place.`);
  if (walls.length < all.length) notes.push(`The scan is of a part of this floor. The ${all.length - walls.length} ${all.length - walls.length === 1 ? 'wall' : 'walls'} beyond it were not compared.`);

  // a dot near a drawn face belongs to that wall, or to its line drawn on, when the wall it met has moved away
  const tol = Math.max(0.04, Math.min(0.08, least)), loose: Point[] = [], own: { s: number; d: number; side: 1 | -1 }[][] = walls.map(() => []);
  for (const p of dots) {
    const hit = onFace(faces, p, 0.02, tol) ?? onFace(faces, p, REACH, 0.03);
    if (hit) own[hit.f.wall].push({ s: (p[0] - hit.f.a[0]) * hit.f.u[0] + (p[1] - hit.f.a[1]) * hit.f.u[1], d: hit.d, side: hit.f.side }); else loose.push(p);
  }
  const place = (w: Wall, [x, y]: Point) => ({ s: (x - w.from[0]) * w.u[0] + (y - w.from[1]) * w.u[1], d: (y - w.from[1]) * w.u[0] - (x - w.from[0]) * w.u[1] });
  const free = new Set(loose), found: Found[] = [], unseen: Wall[] = [];
  const line = (w: Wall, by: Point = [0, 0]) => ({ from: [w.from[0] + by[0], w.from[1] + by[1]] as Point, to: [w.to[0] + by[0], w.to[1] + by[1]] as Point, t: w.t });
  const name = (w: Wall) => (w.out ? 'Outside wall' : 'Inside wall'), way = ([x, y]: Point) => [Math.abs(x) >= 0.02 && `${m(Math.abs(x))} to the ${x > 0 ? 'right' : 'left'}`, Math.abs(y) >= 0.02 && `${m(Math.abs(y))} ${y > 0 ? 'up' : 'down'}`].filter(Boolean).join(' and ');
  const moved = (w: Wall, d: number) => { const by: Point = [-w.u[1] * d, w.u[0] * d]; found.push({ what: 'moved', kind: 'wall', level, text: `${name(w)} stands ${way(by)} from where it was drawn`, was: line(w), now: line(w, by), fix: { move: w.parts, by } }); };
  let checked = 0;
  // A scan of a corridor sees one face of its walls, and a face is seen only from the side it faces. So the floor that was seen in front of a dot, from 5 to 30 cm
  // off, says which face it is on: 1 for the one to the left of the wall's line, -1 for the one to the right, 0 when that is not clear.
  const tiles = new Map<string, number>(), tile = (x: number, y: number) => `${Math.floor(x / CELL)} ${Math.floor(y / CELL)}`;
  for (const [x, y] of floor) tiles.set(tile(x, y), (tiles.get(tile(x, y)) ?? 0) + 1);
  const facing = (w: Wall, s: number, d: number) => {
    const count = (k: number) => [1, 2, 3, 4, 5, 6].flatMap((n) => [-2, -1, 0, 1, 2].map((on): Point => [s + on * CELL, d + k * n * CELL])).reduce((sum, [i, j]) => sum + (tiles.get(tile(w.from[0] + w.u[0] * i - w.u[1] * j, w.from[1] + w.u[1] * i + w.u[0] * j)) ?? 0), 0);
    const [left, right] = [count(1), count(-1)];
    return left > 5 && right < 0.2 * left ? 1 : right > 5 && left < 0.2 * right ? -1 : 0;
  };
  const lines = wallsOf(b.levels[level]), openings = b.levels[level].openings ?? []; // what is seen in a door or a window is the door or the glass, often set back in the wall
  const holes = walls.map((w) => openings.filter((o) => w.parts.includes(o.wall)).map((o) => { const { from, to, length } = lines[o.wall]; return [o.at, o.at + o.width].map((v) => place(w, [from[0] + ((to[0] - from[0]) * v) / length, from[1] + ((to[1] - from[1]) * v) / length]).s).sort((p, q) => p - q); }));
  const solid = (i: number, s: number) => holes[i].every(([from, to]) => s < from - 0.05 || s > to + 0.05);
  const looked = walls.map((w, i) => {
    const on = own[i].filter((o) => o.s > 0 && o.s < w.L && solid(i, o.s)), bins = new Set(on.map((o) => Math.floor(o.s / BIN))).size;
    const wanted = Math.max(2, (w.L - 2 * w.t - holes[i].reduce((sum, [from, to]) => sum + to - from, 0)) / BIN), stands = bins >= 0.4 * wanted;
    if (!stands) return { stands, wanted, bins };
    checked++; // it stands, or nearly: how far off are its two faces, on the whole?
    const two = ([1, -1] as const).map((k) => { const v = on.filter((o) => o.side === k); return { v: v.map((o) => o.d), far: v.filter((o) => facing(w, o.s, (k * w.t) / 2 + o.d) === -k).length > v.length / 2 ? k * w.t : 0 }; });
    // seen from the other side, it is that other face: then the wall stands further off by its thickness, unless the face itself is there and this is a door set back in it; and a few dots of a door's reveal are no face
    const sides = two.filter(({ v, far }, k) => v.length > Math.max(5, two[1 - k].v.length * (far ? 2 : 0.25))).map(({ v, far }) => middle(v) + far), d = mean(sides.length ? sides : [0]);
    if (Math.abs(d) >= least) { moved(w, d); for (const p of free) { const q = place(w, p); if (q.s > 0 && q.s < w.L && Math.abs(Math.abs(q.d - d) - w.t / 2) < 0.05) free.delete(p); } }
    return { stands, wanted, bins };
  });
  walls.forEach((w, i) => {
    const { stands, wanted, bins } = looked[i]; if (stands) return;
    // not there: does something as long and as thick stand beside it, nearer to it than to any other wall that runs the same way?
    const along = faces.filter((f) => Math.abs(f.u[0] * w.u[1] - f.u[1] * w.u[0]) < 0.05);
    const by = [...free].map((p) => ({ p, ...place(w, p) })).filter((q) => q.s > 0.05 && q.s < w.L - 0.05 && Math.abs(q.d) < REACH + w.t && solid(i, q.s) && onFace(along, q.p, 0, REACH + w.t)?.f.wall === i).map((q) => ({ ...q, side: facing(w, q.s, q.d) }));
    const face = (d: number, k: number, off: number) => by.filter((q) => q.side !== -k && Math.abs(q.d - d - (k * w.t) / 2) < off);
    const tries = Array.from({ length: 2 * REACH * 100 + 1 }, (_, i) => i / 100 - REACH).map((d) => {
      const rows = [1, -1].map((k) => new Set(face(d, k, 0.025).map((q) => Math.floor(q.s / BIN))));
      return { d, n: new Set([...rows[0], ...rows[1]]).size + 0.5 * Math.min(rows[0].size, rows[1].size), both: Math.min(rows[0].size, rows[1].size) > 0.2 * Math.max(rows[0].size, rows[1].size) }; // both faces count, or one face would do for a wall on either side of it
    });
    const most = Math.max(...tries.map((q) => q.n)), near = tries.filter((q) => q.n >= 0.9 * most).reduce((a, q) => (Math.abs(q.d) < Math.abs(a.d) ? q : a)); // the nearest of those that do as well
    const best = tries.filter((q) => Math.abs(q.d - near.d) < 0.035).reduce((a, q) => (q.n > a.n ? q : a));
    // one face alone may be a row of cupboards: it has to be nearly as long as the wall, with nothing of the wall itself to be seen beside it
    const itself = () => new Set(by.filter((q) => Math.abs(Math.abs(q.d) - w.t / 2) < 0.12).map((q) => Math.floor(q.s / BIN))).size + bins;
    if (best.both ? best.n >= 0.5 * wanted : best.n >= Math.min(0.8 * wanted, 0.5 * wanted + 5) && (Math.abs(best.d) < 0.2 || itself() < 0.1 * wanted)) {
      const sides = [1, -1].map((k) => face(best.d, k, 0.04).map((q) => q.d - (k * w.t) / 2)).filter((v) => v.length > 5).map(middle);
      for (const q of by) if (Math.abs(q.d - best.d) < w.t / 2 + 0.05) free.delete(q.p);
      checked++; moved(w, mean(sides.length ? sides : [best.d]));
      return;
    }
    const n = Math.max(2, Math.round((w.L - w.t) / 0.5)), bare = new Set(floor.map((p) => place(w, p)).filter((q) => Math.abs(q.d) < w.t / 2 - 0.02 && q.s > w.t && q.s < w.L - w.t).map((q) => Math.floor((q.s / w.L) * n))).size; // floor where the wall should stand
    if (bare > 0.6 * n && !w.out) { checked++; found.push({ what: 'removed', kind: 'wall', level, text: `${name(w)} is not there, ${m(w.L)} long: the scan saw floor in its place`, was: line(w), fix: { drop: w.parts } }); } else unseen.push(w);
  });

  // what is left over and stands in two rows as far apart as a wall is thick: a wall nobody drew
  for (const u of [[1, 0], [0, 1]].map(([x, y]): Point => { const t = grain(facesOf(walls).flatMap((f) => [f.a, [f.a[0] + f.u[0] * f.L, f.a[1] + f.u[1] * f.L] as Point])); return [x * Math.cos(t) + y * Math.sin(t), y * Math.cos(t) - x * Math.sin(t)]; })) {
    const rows = new Map<number, { p: Point; s: number; d: number }[]>();
    for (const p of free) { const d = p[1] * u[0] - p[0] * u[1], k = Math.round(d / 0.03); rows.set(k, [...(rows.get(k) ?? []), { p, s: p[0] * u[0] + p[1] * u[1], d }]); }
    const runs = [...rows.keys()].flatMap((k) => { // straight stretches of 0.8 m or more
      const v = [...rows.get(k)!, ...(rows.get(k + 1) ?? [])].sort((a, z) => a.s - z.s), out: typeof v[] = [];
      for (const q of v) { const last = out.at(-1); if (last && q.s - last.at(-1)!.s < 0.25) last.push(q); else out.push([q]); }
      return out.filter((r) => r.at(-1)!.s - r[0].s > 0.8 && r.length > 10);
    }).sort((a, z) => z.length - a.length);
    const used = new Set<Point>(), rowsOf = runs.flatMap((r) => { if (r.filter((q) => used.has(q.p)).length > 0.3 * r.length) return []; for (const q of r) used.add(q.p); return [{ d: middle(r.map((q) => q.d)), s0: r[0].s, s1: r.at(-1)!.s, r }]; });
    for (let i = 0; i < rowsOf.length; i++) for (let j = i + 1; j < rowsOf.length; j++) {
      const [p, q] = [rowsOf[i], rowsOf[j]], t = Math.abs(p.d - q.d), [s0, s1] = [Math.min(p.s0, q.s0), Math.max(p.s1, q.s1)];
      if (t < 0.05 || t > 0.5 || Math.min(p.s1, q.s1) - Math.max(p.s0, q.s0) < 0.6 * (s1 - s0)) continue;
      const d = (p.d + q.d) / 2, at = (s: number): Point => [u[0] * s - u[1] * d, u[1] * s + u[0] * d], thick = Math.round(t * 100) / 100;
      found.push({ what: 'added', kind: 'wall', level, text: `A wall that was not drawn, ${m(s1 - s0)} long and ${Math.round(thick * 1000)} mm thick`, now: { from: at(s0), to: at(s1), t: thick }, fix: { add: [at(s0), at(s1), thick] } });
      rowsOf.splice(j, 1); rowsOf.splice(i, 1); i--; break;
    }
  }
  // a small floor finds a corner of a large one that suits it, and then mostly more than one
  if (alike && (walls.length < all.length ? fit.share < 0.7 : fit.share < 0.75 && checked < 0.6 * walls.length)) throw wrong();
  if (unseen.length) notes.push(`${unseen.length} ${unseen.length === 1 ? 'wall was' : 'walls were'} not seen well enough in the scan to say, ${m(unseen.reduce((s, w) => s + w.L, 0))} in all.`);
  if ((b.levels[level].curves ?? []).length) notes.push('Curved walls are not compared.');
  return { found, notes, fit, alike, dots, checked, seen: walls.length };
}

/** The building with one difference taken over from the scan. */
export function takeOver(b: Building, { level, fix }: Found): Building {
  if ('add' in fix) return addWall(b, level, ...fix.add);
  if ('drop' in fix) return [...fix.drop].sort((p, q) => q - p).reduce((next, i) => remove(next, { level, kind: 'wall', i }), b);
  const walls = wallsOf(b.levels[level]); // where each piece stood before any of them moved: two edges of the outline share a corner
  return fix.move.reduce((next, i) => { const w = walls[i]; return moveWall(next, { level, kind: 'wall', i }, [w.from[0] + fix.by[0], w.from[1] + fix.by[1]], [w.to[0] + fix.by[0], w.to[1] + fix.by[1]]); }, b);
}
