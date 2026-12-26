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

// ---------- the file ----------

const SIZES: Record<string, [number, 'getInt8' | 'getUint8' | 'getInt16' | 'getUint16' | 'getInt32' | 'getUint32' | 'getFloat32' | 'getFloat64']> = {
  char: [1, 'getInt8'], int8: [1, 'getInt8'], uchar: [1, 'getUint8'], uint8: [1, 'getUint8'], short: [2, 'getInt16'], int16: [2, 'getInt16'], ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
  int: [4, 'getInt32'], int32: [4, 'getInt32'], uint: [4, 'getUint32'], uint32: [4, 'getUint32'], float: [4, 'getFloat32'], float32: [4, 'getFloat32'], double: [8, 'getFloat64'], float64: [8, 'getFloat64'],
};
const MOST = 3_000_000; // points used: more are thinned out evenly

/** The points of a .ply file or of a plain list (.xyz, .txt, .csv, .pts), as x, y, z in turn. Throws an Error with words for the page. */
export function readPoints(bytes: ArrayBuffer): Float64Array {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 65536)), out: number[] = [];
  const put = (x: number, y: number, z: number) => { if (Number.isFinite(x + y + z)) out.push(x, y, z); };
  if (/^ply\r?\n/.test(head)) {
    const end = head.match(/end_header\r?\n/), at = end ? end.index! + end[0].length : 0;
    const lines = head.slice(0, at).split(/\r?\n/), kind = lines.find((l) => l.startsWith('format'))?.split(/\s+/)[1];
    const first = lines.findIndex((l) => l.startsWith('element')), count = Number(lines[first]?.match(/^element\s+vertex\s+(\d+)/)?.[1]);
    const props: string[][] = [];
    for (let i = first + 1; lines[i]?.startsWith('property') || lines[i]?.startsWith('comment'); i++) if (lines[i].startsWith('property')) props.push(lines[i].split(/\s+/).slice(1));
    const where = ['x', 'y', 'z'].map((k) => props.findIndex((p) => p[1] === k));
    if (!at || !count || where.includes(-1) || props.some((p) => !SIZES[p[0]])) throw new Error('This .ply file has no list of points in it.');
    const skip = Math.ceil(count / MOST);
    if (kind === 'ascii') {
      const rows = new TextDecoder().decode(bytes.slice(at)).split('\n');
      for (let i = 0; i < count; i += skip) { const v = (rows[i] ?? '').trim().split(/\s+/).map(Number); put(v[where[0]], v[where[1]], v[where[2]]); }
    } else {
      const starts = props.map((_, i) => props.slice(0, i).reduce((s, p) => s + SIZES[p[0]][0], 0)), long = props.reduce((s, p) => s + SIZES[p[0]][0], 0), view = new DataView(bytes, at), little = kind === 'binary_little_endian';
      if (view.byteLength < count * long) throw new Error('This .ply file ends before its last point. Was the download finished?');
      const get = (i: number, k: number) => view[SIZES[props[where[k]][0]][1]](i * long + starts[where[k]], little);
      for (let i = 0; i < count; i += skip) put(get(i, 0), get(i, 1), get(i, 2));
    }
  } else {
    if (head.includes('\0') || /^(ASTM-E57|LASF)/.test(head)) throw new Error('This kind of scan file cannot be opened here. Save the scan as .ply or .xyz in the program that made it.');
    const rows = new TextDecoder().decode(bytes).split('\n'), skip = Math.ceil(rows.length / MOST);
    for (let i = 0; i < rows.length; i += skip) { const v = rows[i].trim().split(/[\s,;]+/).map(Number); if (v.length >= 3) put(v[0], v[1], v[2]); }
  }
  if (out.length < 3 * 2000) throw new Error('There are too few points in this file to find walls in. Save the scan as a point cloud, not as a drawing or a list of corners.');
  return Float64Array.from(out);
}

// ---------- the scan as a plan ----------

const range = (v: Float64Array, k: number) => { let [a, z] = [Infinity, -Infinity]; for (let i = k; i < v.length; i += 3) { if (v[i] < a) a = v[i]; if (v[i] > z) z = v[i]; } return [a, z]; };
const CELL = 0.05;
const BIN = 0.1; // metres of wall that one dot speaks for

type Flat = { walls: Point[]; ground: Point[] };
const flat = new WeakMap<Float64Array, Flat>(); // a scan is looked at again after each correction of the model

/** The walls of the scan as dots on a plan, and the floor it saw. Everything else is furniture, or people. */
function flatten(raw: Float64Array): Flat {
  const known = flat.get(raw); if (known) return known;
  const v = Float64Array.from(raw), sizes = [0, 1, 2].map((k) => { const [a, z] = range(v, k); return z - a; });
  if (Math.max(...sizes) > 1000) for (let i = 0; i < v.length; i++) v[i] /= 1000; // in millimetres
  // which way is up: floor and ceiling hold more points at one height than any wall does at one place. Scanners write z up, phones y up
  const layer = (k: number) => { const [a, z] = range(v, k), bins = new Uint32Array(Math.floor((z - a) / 0.02) + 2); for (let i = k; i < v.length; i += 3) bins[Math.floor((v[i] - a) / 0.02)]++; return { bins, a }; };
  const best = (k: number) => { const b = [...layer(k).bins].sort((p, q) => q - p); return b[0] + b[1] + b[2] + b[3]; };
  if (best(1) > 1.2 * best(2)) for (let i = 0; i < v.length; i += 3) [v[i + 1], v[i + 2]] = [-v[i + 2], v[i + 1]];
  const { bins, a } = layer(2), pair = (i: number) => bins[i] + (bins[i + 1] ?? 0), top = Math.max(...bins.map((_, i) => pair(i)));
  const levels = [...bins.keys()].filter((i) => pair(i) > 0.2 * top), low = a + (levels[0] + 1) * 0.02;
  const over = levels.filter((i) => a + i * 0.02 > low + 1.9), high = over.length ? a + over[over.length - 1] * 0.02 : low + 2.6; // no ceiling in the scan: as if there were one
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
function grain(dots: Point[]): number {
  const crowd = (t: number) => { const [c, s] = [Math.cos(t), Math.sin(t)]; let sum = 0; for (const [p, q] of [[c, s], [-s, c]]) { const n = new Map<number, number>(); for (const d of dots) { const k = Math.round((d[0] * p + d[1] * q) / 0.03); n.set(k, (n.get(k) ?? 0) + 1); } for (const v of n.values()) sum += v * v; } return sum; };
  const around = (from: number, to: number, step: number) => { let best = [from, -1]; for (let t = from; t < to; t += step) { const v = crowd(t); if (v > best[1]) best = [t, v]; } return best[0]; };
  const deg = Math.PI / 180, t = around(0, 90 * deg, 0.5 * deg);
  return around(t - 0.5 * deg, t + 0.5 * deg, 0.05 * deg);
}
const lay = ({ x, y, turn }: Omit<Fit, 'share'>) => { const [c, s] = [Math.cos(turn), Math.sin(turn)]; return ([p, q]: Point): Point => [p * c - q * s + x, p * s + q * c + y]; };

function* fits(dots: Point[], faces: Face[], turns: number[]): Generator<Fit> {
  const drawn = faces.flatMap((f) => Array.from({ length: Math.ceil(f.L / CELL) }, (_, i): Point => [f.a[0] + f.u[0] * i * CELL, f.a[1] + f.u[1] * i * CELL]));
  const near = new Set<string>(); // the plan within one cell of a drawn face
  for (const [x, y] of drawn) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near.add(`${Math.round(x / CELL) + i} ${Math.round(y / CELL) + j}`);
  const rows = (pts: Point[], k: 0 | 1) => { const n = new Map<number, number>(); for (const p of pts) { const r = Math.round(p[k] / CELL); n.set(r, (n.get(r) ?? 0) + 1); } return n; };
  const steps = (from: Map<number, number>, to: Map<number, number>) => { // how far to push one set of rows so that they fall on the other: the five best, no two side by side
    const sum = new Map<number, number>(), strong = [...from].sort((a, z) => z[1] - a[1]).slice(0, 60);
    for (const [r, n] of strong) for (const [q, k] of to) sum.set(q - r, (sum.get(q - r) ?? 0) + Math.min(n, 200) * Math.min(k, 200));
    const out: number[] = [];
    for (const [d] of [...sum].sort((a, z) => z[1] - a[1])) { if (out.every((o) => Math.abs(o - d) > 2)) out.push(d); if (out.length === 5) break; }
    return out;
  };
  const few = dots.length > 6000 ? dots.filter((_, i) => i % Math.ceil(dots.length / 6000) === 0) : dots, to = [rows(drawn, 0), rows(drawn, 1)];
  for (const turn of turns) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)], P = few.map(([x, y]): Point => [x * c - y * s, x * s + y * c]);
    let best: Fit = { x: 0, y: 0, turn, share: -1 };
    for (const dx of steps(rows(P, 0), to[0])) for (const dy of steps(rows(P, 1), to[1])) {
      let n = 0; for (const p of P) if (near.has(`${Math.round(p[0] / CELL) + dx} ${Math.round(p[1] / CELL) + dy}`)) n++;
      if (n / P.length > best.share) best = { x: dx * CELL, y: dy * CELL, turn, share: n / P.length };
    }
    yield best;
  }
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
  const some = dots.length > 8000 ? dots.filter((_, i) => i % Math.ceil(dots.length / 8000) === 0) : dots, c0 = [mean(some.map((p) => p[0])), mean(some.map((p) => p[1]))] as Point;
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
  const { walls: raw, ground } = flatten(points), walls = straightWalls(b, level), faces = facesOf(walls);
  if (raw.length < 100) throw new Error('No walls were found in this scan. It should show the walls up to the ceiling.');
  const lean = grain(facesOf(walls).flatMap((f) => Array.from({ length: Math.ceil(f.L / 0.1) }, (_, i): Point => [f.a[0] + f.u[0] * i * 0.1, f.a[1] + f.u[1] * i * 0.1]))) - grain(raw);
  const ways = [...fits(raw, faces, [0, 1, 2, 3].map((q) => lean + (q * Math.PI) / 2))].sort((p, q) => q.share - p.share).slice(0, 4).map((f) => settle(raw, faces, f)).sort((p, q) => q.share - p.share);
  const fit = vote(raw, walls, ways[which % ways.length]), to = lay(fit), dots = raw.map(to), floor = ground.map(to);
  const says = `${Math.round(fit.share * 100)}% of its walls fall on drawn ones`, wrong = () => new Error(`This scan does not fit this floor: only ${says}. Is it the right floor?`);
  if (fit.share < 0.5) throw wrong();
  const notes: string[] = [];
  const alike = ways.length > 1 && ways[1].share > 0.85 * ways[0].share;
  if (fit.share < 0.75) notes.push(`Only ${says}. Make sure that it is a scan of this floor before you change anything.`);
  if (alike) notes.push('The scan fits this floor nearly as well turned round. If the changes look wrong, turn it.');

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
  walls.forEach((w, i) => {
    const bins = new Set(own[i].filter((o) => o.s > 0 && o.s < w.L).map((o) => Math.floor(o.s / BIN))), holes = (b.levels[level].openings ?? []).filter((o) => w.parts.includes(o.wall)).reduce((s, o) => s + o.width, 0);
    const wanted = Math.max(2, (w.L - 2 * w.t - 0.7 * holes) / BIN);
    if (bins.size >= 0.4 * wanted) { // it stands, or nearly: how far off are its two faces, on the whole?
      checked++;
      const sides = ([1, -1] as const).map((k) => own[i].filter((o) => o.side === k && o.s > 0 && o.s < w.L).map((o) => o.d)).filter((v) => v.length > 5).map(middle), d = mean(sides.length ? sides : [0]);
      if (Math.abs(d) >= least) moved(w, d);
      return;
    }
    // not there: does something as long and as thick stand beside it?
    const by = [...free].map((p) => ({ p, ...place(w, p) })).filter((q) => q.s > 0.05 && q.s < w.L - 0.05 && Math.abs(q.d) < REACH + w.t);
    let best = { d: 0, n: 0 };
    for (let d = -REACH; d <= REACH; d += 0.01) {
      const rows = [1, -1].map((k) => new Set(by.filter((q) => Math.abs(q.d - d - (k * w.t) / 2) < 0.025).map((q) => Math.floor(q.s / BIN)))), n = new Set([...rows[0], ...rows[1]]).size + 0.5 * Math.min(rows[0].size, rows[1].size); // both faces count, or one face would do for a wall on either side of it
      if (n > best.n || (n === best.n && Math.abs(d) < Math.abs(best.d))) best = { d, n };
    }
    if (best.n >= 0.5 * wanted) {
      const mine = by.filter((q) => Math.abs(Math.abs(q.d - best.d) - w.t / 2) < 0.04), sides = [1, -1].map((k) => mine.filter((q) => (q.d - best.d) * k > 0).map((q) => q.d - (k * w.t) / 2)).filter((v) => v.length > 5).map(middle);
      for (const q of by) if (Math.abs(q.d - best.d) < w.t / 2 + 0.05) free.delete(q.p);
      checked++; moved(w, mean(sides));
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
    const used = new Set<Point>(), lines = runs.flatMap((r) => { if (r.filter((q) => used.has(q.p)).length > 0.3 * r.length) return []; for (const q of r) used.add(q.p); return [{ d: middle(r.map((q) => q.d)), s0: r[0].s, s1: r.at(-1)!.s, r }]; });
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const [p, q] = [lines[i], lines[j]], t = Math.abs(p.d - q.d), [s0, s1] = [Math.min(p.s0, q.s0), Math.max(p.s1, q.s1)];
      if (t < 0.05 || t > 0.5 || Math.min(p.s1, q.s1) - Math.max(p.s0, q.s0) < 0.6 * (s1 - s0)) continue;
      const d = (p.d + q.d) / 2, at = (s: number): Point => [u[0] * s - u[1] * d, u[1] * s + u[0] * d], thick = Math.round(t * 100) / 100;
      found.push({ what: 'added', kind: 'wall', level, text: `A wall that was not drawn, ${m(s1 - s0)} long and ${Math.round(thick * 1000)} mm thick`, now: { from: at(s0), to: at(s1), t: thick }, fix: { add: [at(s0), at(s1), thick] } });
      lines.splice(j, 1); lines.splice(i, 1); i--; break;
    }
  }
  if (fit.share < 0.75 && checked < 0.6 * walls.length) throw wrong(); // a small floor finds a corner of a large one that suits it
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
