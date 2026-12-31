// What is worked out before the painted pictures of a room can go on its walls: how far each point of them is to be trusted, and what every
// point of the unfolded room is to look like. It takes a second or two, so it is done beside the page (app/components/coat.worker.ts), and
// whoever is walking walks on. Drawing and reading back is the graphics card's part (app/components/coat.ts).
import { trustOf } from './blend.ts';
import type { Building } from './building.ts';
import { HALF, roomOnly, type From } from './imagine.ts';
import { level } from './level.ts';
import { before, handles, HANG, leafy, lightOf, nearTo, OUT, strange, THING, type Shape } from './look.ts';
import type { Room } from './rooms.ts';
import { stands, type Face } from './unfold.ts';

export const ROUND = 0.35; // metres past the faces of the walls that still belong to a room: its window frames, and the sides of its doorways
export const SIZE = 1024; // points across: the sheet that a room is unfolded on, as it is worked out here. What is put on the walls may be finer
export const STEP = 2; // points of the sheet: how far apart our own pictures are looked at, of which only the light is wanted
export const CELL = 4; // points of the sheet: a cell in which the light is one
const ENOUGH = 0.3; // square metres of a stuff that must be seen before what is made of it takes its colour
const THIN = { wall: 0.25, thing: 0.04 }; // metres: what is narrower than that is mostly edge in a picture, so it takes the colour of the rest that is made of the same, or the light of the walls
const LIGHT = Math.log(2) - 0.01; // how much lighter the plain room can be made by multiplying it: twice, as the graphics card does it
const FADE = 0.88; // of its difference from the rest of the face, what a cell passes on to the next one where nothing was painted: a patch of sun does not go on for metres
const SLIP = 3; // points of a picture: how far beside what was left out of it nothing is believed either
const FAINT = 2; // of 255: a cell in which no point of a face is trusted more than that is all edge
const FAINTEST = 0.35; // of the joints and planks of the plain room, what is left of them where nothing was painted, however little of them the painter kept
const JOINT = 0.003; // how much lighter or darker the points of a face are than the next ones, as a logarithm, if it has a pattern
const EVEN = 1.1; // how much rougher than all that was painted of the same stuff a part of it may look
const NEAR = 4; // cells: how far round about one looks for that
const NEXT = 2.5; // cells: how far past what was painted its colour still covers the plain face

/** One painted picture: where it was taken from, what our own picture showed there and what was painted over it, both `px` points across. */
export type Seen = { from: From; shape: Shape; own: Uint8ClampedArray; painted: Uint8ClampedArray };
/** Of every point of a picture: how far off it is, 0 where it says nothing, and how far to be trusted. */
export type Told = { far: Float32Array };
/** How a face is to be drawn: `light` only makes the plain face lighter, darker, redder or bluer; `solid` covers it with what was painted; `both` does the second where it was painted, and the first where it was not; null leaves it plain. */
export type How = 'light' | 'solid' | 'both' | null;

function told(b: Building, at: number, room: Room, px: number, { from, shape: all, own, painted }: Seen): Told {
  const wrong = (i: number) => painted[i * 4 + 3] < 250; // where the painter did not keep to the building, the picture was made transparent (Look.tsx)
  for (let i = 0; i < px * px; i++) if (wrong(i)) for (let c = 0; c < 3; c++) painted[i * 4 + c] = own[i * 4 + c];
  const shape = roomOnly(all, px, b, at, room, from, ROUND), { mask } = strange(shape, lightOf(painted), lightOf(own), px, HALF), front = before(shape, painted, own, px, HALF).mask, knobs = handles(shape, painted, px, HALF), trust = trustOf(shape, px, mask.map((m, i) => (wrong(i) || front[i] || knobs[i] ? 1 : m))), far = new Float32Array(px * px * 2);
  const beside = nearTo(px, SLIP, (i) => wrong(i) || !!front[i] || !!knobs[i]); // right beside that the ceiling, or a dark window frame, would be taken for a last strip of the wall that was left out, and all of that wall would get its colour
  // a plant is drawn as a few green boxes and painted with leaves: those that hang past the boxes are its own, and the wall that is seen between them is not the colour of a leaf
  const leaf = (i: number) => shape[i * 4 + 3] < 0.5 && shape[i * 4 + 2] > 0 && leafy(own, i), plant = nearTo(px, Math.round(HANG * px), leaf);
  for (let i = 0; i < trust.length; i++) if (leaf(i) && !leafy(painted, i)) trust[i] = 0;
  for (let i = 0; i < trust.length; i++) { far[i * 2] = beside[i] || trust[i] < 0 || shape[i * 4 + 3] === OUT || (mask[i] === THING && !plant[i]) ? 0 : Math.min(shape[i * 4 + 2] || 1000, 1000); far[i * 2 + 1] = Math.max(0, trust[i]); }
  return { far };
}

/** `painted`: what each picture says of every point of the sheet, colour and trust; `plain`: the same of our own pictures, every other point. */
export type Mix = { faces: Face[]; fine: number; painted: Uint8Array[]; plain: Uint8Array[] };
/** All a cell of the sheet to a point, red, green and blue as logarithms and in half floats. `base`: the colour of every face without its grain, and how far it covers the face where nothing was painted, 0 to 1; `lift`: how many times lighter than the plain room it is; `gain`: by how much each picture is to be made lighter to agree with the others, and how much of its grain it keeps. */
export type Mixed = { base: Uint16Array<ArrayBuffer>; lift: Uint16Array<ArrayBuffer>; gain: Uint16Array<ArrayBuffer>[]; how: How[] };

type Cells = { /** Colour as a logarithm, and trust, four numbers a cell. */ seen: Float32Array[]; w: number; h: number };
/** What a face looks like in one picture, put together cell by cell. `step`: how far apart the points of that picture's sheet are, in points of this one. `faint`: gets a 1 for each cell in which it is hardly to be trusted anywhere. */
function coarse(f: Face, w: number, h: number, from: Uint8Array, faint?: Uint8Array): Float32Array {
  const S = Math.sqrt(from.length / 4), step = SIZE / S, out = new Float32Array(w * h * 4), best = faint && new Uint8Array(w * h);
  for (let y = Math.ceil(f.y / step); y * step < f.y + f.h; y++) for (let x = Math.ceil(f.x / step); x * step < f.x + f.w; x++) {
    const i = (y * S + x) * 4, k = from[i + 3], o = (Math.floor((y * step - f.y) / CELL) * w + Math.floor((x * step - f.x) / CELL)) * 4;
    if (k) { for (let c = 0; c < 3; c++) out[o + c] += k * from[i + c]; out[o + 3] += k; if (best) best[o / 4] = Math.max(best[o / 4], k); }
  }
  best?.forEach((k, i) => { if (k && k <= FAINT) faint![i] = 1; });
  for (let o = 0; o < out.length; o += 4) if (out[o + 3]) for (let c = 0; c < 3; c++) out[o + c] = Math.log((out[o + c] / out[o + 3] + 2) / 257);
  return out;
}
/** What several pictures say of a face, without the cells of which one sees no more than an edge, if better ones are known: a dark line of a window's frame would be taken for the colour of the wall there, and the wall beside it be made as much lighter. */
function firm(f: Face, w: number, h: number, from: Uint8Array[]): Float32Array[] {
  const faint = from.map(() => new Uint8Array(w * h)), seen = from.map((x, k) => coarse(f, w, h, x, faint[k]));
  if (seen.some((s, k) => faint[k].some((v, i) => !v && s[i * 4 + 3] > 0))) seen.forEach((s, k) => faint[k].forEach((v, i) => { if (v) s.fill(0, i * 4, i * 4 + 4); }));
  return seen;
}
/** Square metres of a face that a picture shows, `fine` points to a metre. */
const shownOf = (f: Face, fine: number, from: Uint8Array) => { let n = 0; for (let y = f.y; y < f.y + f.h; y += 2) for (let x = f.x; x < f.x + f.w; x += 2) if (from[(y * SIZE + x) * 4 + 3]) n++; return n * (2 / fine) ** 2; };
/** Adds up how much of the pattern of our own picture, of its joints and planks, was painted too: `to` gets what both have of it, what ours has, and how rough both are. Tells of every cell how rough it was painted, and how much there was to go by, two numbers a cell. */
function pattern(f: Face, painted: Uint8Array, own: Uint8Array, to: number[], w: number, h: number): Float32Array {
  const S = SIZE / STEP, rough = new Float32Array(w * h * 2), light = (x: Uint8Array, i: number) => Math.log(x[i] + 2 * x[i + 1] + x[i + 2] + 8);
  for (let y = Math.ceil(f.y / STEP); (y + 1) * STEP < f.y + f.h; y++) for (let x = Math.ceil(f.x / STEP); (x + 1) * STEP < f.x + f.w; x++) for (const [r, d] of [[1, 0], [0, 1]]) {
    const i = (y * S + x) * 4, j = ((y + d) * S + x + r) * 4, m = (y * STEP * SIZE + x * STEP) * 4, n = ((y + d) * STEP * SIZE + (x + r) * STEP) * 4, t = Math.min(own[i + 3], own[j + 3], painted[m + 3], painted[n + 3]);
    if (t <= FAINT) continue;
    const ours = light(own, j) - light(own, i), theirs = light(painted, n) - light(painted, m);
    to[0] += t * ours * theirs; to[1] += t * ours * ours; to[2] += t * Math.abs(ours); to[3] += t; to[4] += t * Math.abs(theirs);
    const o = (Math.floor((y * STEP - f.y) / CELL) * w + Math.floor((x * STEP - f.x) / CELL)) * 2;
    rough[o] += t * Math.abs(theirs); rough[o + 1] += t;
  }
  return around(around(rough, w, h, 2), h, w, 2);
}
/** Sums over the cells to the left and the right, as far as `NEAR`, with the rows and the columns changed round: done twice, it is the sum over a square. */
function around(v: Float32Array, w: number, h: number, n: number): Float32Array {
  const out = new Float32Array(v.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let i = Math.max(0, x - NEAR); i <= Math.min(w - 1, x + NEAR); i++) for (let c = 0; c < n; c++) out[(x * h + y) * n + c] += v[(y * w + i) * n + c];
  return out;
}
/** Carries what is known on into the cells where nothing is, ring by ring. `known`: 1 where it is. `to`: what it comes to further off. `each` is told of every cell how many rings out it is. */
function spread(v: Float32Array, known: Uint8Array, w: number, h: number, to?: number[], each?: (i: number, ring: number) => void) {
  let edge: number[] = [], ring = 0;
  const next = (i: number) => { const x = i % w; return [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < w * h ? i + w : -1].filter((j) => j >= 0); };
  for (let i = 0; i < w * h; i++) if (!known[i] && next(i).some((j) => known[j])) edge.push(i);
  while (edge.length) {
    const got = edge.map((i) => { const from = next(i).filter((j) => known[j]); return [0, 1, 2].map((c) => from.reduce((s, j) => s + v[j * 3 + c], 0) / from.length); }), more = new Set<number>();
    ring++;
    edge.forEach((i, k) => { v.set(to ? got[k].map((x, c) => to[c] + (x - to[c]) * FADE) : got[k], i * 3); known[i] = 1; each?.(i, ring); });
    for (const i of edge) for (const j of next(i)) if (!known[j]) more.add(j);
    edge = [...more];
  }
}
/** A number as the graphics card keeps it in 16 bits. Good for what is needed here: from -60000 to 60000, and 0 for what is smaller than a ten-thousandth. */
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export const half = (v: number) => { f32[0] = v; const b = u32[0], e = ((b >> 23) & 255) - 112; return e <= 0 ? 0 : ((b >> 16) & 0x8000) | (Math.min(e, 30) << 10) | ((b >> 13) & 1023); };

/**
 * How each face on the sheet is to be drawn. A face that was painted wears what was painted, at the lightness that all its pictures agree on
 * (lib/level.ts), so that there is no step from one to the next. Past where the last one ends it is the plain room again, joints and shades and all,
 * in the light and the colour that the painted part has next to it, and what no picture shows at all, in those of what is made of the same and looks
 * the same way. The frames of the windows, thinner than a brush, all get one colour, and so do the panes.
 */
function mixed({ faces, fine, painted, plain }: Mix): Mixed {
  const N = SIZE / CELL, base = new Uint16Array(N * N * 4), lift = new Uint16Array(N * N * 4), gain = painted.map(() => new Uint16Array(N * N * 4));
  const ratio = (p: Cells, o: Cells) => p.seen.map((s, k) => { const r = new Float32Array(s.length), t = o.seen[k]; for (let i = 0; i < s.length; i += 4) if (s[i + 3] && t[i + 3]) { for (let c = 0; c < 3; c++) r[i + c] = s[i + c] - t[i + c]; r[i + 3] = s[i + 3]; } return r; });
  const sums = new Map<string, number[]>(), add = (key: string, cells: Float32Array[]) => { const m = sums.get(key) ?? [0, 0, 0, 0]; for (const s of cells) for (let i = 0; i < s.length; i += 4) { for (let c = 0; c < 3; c++) m[c] += s[i + c] * s[i + 3]; m[3] += s[i + 3]; } sums.set(key, m); };
  // a corner of one chair at the edge of a picture is easily painted away, and says nothing of what the other chairs look like
  const shown = faces.map((f) => (stands(f.how) ? Math.max(0, ...painted.map((x) => shownOf(f, fine, x))) : 0)), all = new Map<string, number>();
  faces.forEach((f, i) => all.set(f.stuff, (all.get(f.stuff) ?? 0) + shown[i]));
  const known = faces.map((f) => {
    const w = Math.ceil(f.w / CELL), h = Math.ceil(f.h / CELL), p: Cells = { w, h, seen: firm(f, w, h, painted) }, own = plain.map((x) => coarse(f, w, h, x)), light = ratio(p, { w, h, seen: own });
    const frame = f.how === 'frame' || f.how === 'glass', thin = !frame && (f.small || f.thin < THIN[stands(f.how) ? 'thing' : 'wall']), of = thin ? `${f.stuff} thin` : f.stuff;
    add(`${of} light`, light); add(`${of} solid`, p.seen); add(`${of} ${f.way} solid`, p.seen);
    if (f.how === 'wall' && !thin && f.way === 'side') { add('walls light', light); add('walls solid', p.seen); }
    return { w, h, p, own, field: frame || thin ? null : level({ w, h, seen: p.seen }), only: frame || thin };
  });
  const joints = new Map<string, number[]>(), rough = faces.map((f, n) => {
    if (!known[n].field) return [];
    const to = joints.get(f.stuff) ?? [0, 0, 0, 0, 0]; joints.set(f.stuff, to);
    return painted.map((x, k) => pattern(f, x, plain[k], to, known[n].w, known[n].h));
  });
  /** How much of its grain a picture keeps in a cell: seen from near, a carpet is all speckles, and beside a part that was seen from further off it would look like gravel. */
  const grain = (n: number, k: number, i: number) => { const [, , , all, sum] = joints.get(faces[n].stuff)!, r = rough[n][k], [v, t] = [r[i * 2], r[i * 2 + 1]]; return v > 0 ? Math.min(1, (EVEN * sum * t) / (all * v)) : 1; };
  /** How far the colour covers a face of this stuff where nothing was painted, so that its joints are as faint there as the painter made them. */
  const cover = (stuff: string) => { const [both, ours, step, n] = joints.get(stuff) ?? [0, 0, 0, 0]; return n && ours ? (1 - Math.min(1, Math.max(FAINTEST, both / ours))) * Math.min(1, step / n / JOINT) : 0; };
  const how = faces.map((f, n): How => {
    const { w, h, p, own, field, only } = known[n], wall = f.how === 'wall' && only, mean = (kind: 'light' | 'solid', thin = only) => [wall ? 'walls' : `${f.stuff}${thin ? ' thin' : ''} ${f.way}`, `${f.stuff}${thin ? ' thin' : ''}`, f.stuff, `${f.stuff} thin`].map((k) => sums.get(`${k} ${kind}`)).find((x) => x?.[3])?.map((v, _, a) => v / a[3]).slice(0, 3);
    if (stands(f.how) && all.get(f.stuff)! < ENOUGH && shown[n] < (f.w * f.h) / fine ** 2 / 2) return null;
    let by = mean('light');
    if (!by) return null; // nothing is known of it, nor of anything that is made of the same
    if (f.how === 'frame') by = by.map((v) => Math.min(0.2, v));
    const X = f.x / CELL, Y = f.y / CELL, put = (to: Uint16Array, v: (i: number, c: number) => number, more: (i: number) => number) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = ((Y + y) * N + X + x) * 4, i = y * w + x; for (let c = 0; c < 3; c++) to[o + c] = half(v(i, c)); to[o + 3] = half(more(i)); } };
    const lit = new Float32Array(w * h * 3), here = new Uint8Array(w * h), close = new Float32Array(w * h);
    if (field) {
      const mid = [0, 0, 0, 0]; // of this face, if enough of it was seen
      for (let i = 0; i < w * h; i++) {
        let k = 0; const o = [0, 0, 0];
        own.forEach((s, j) => { const t = s[i * 4 + 3] && p.seen[j][i * 4 + 3]; if (t) { k += t; for (let c = 0; c < 3; c++) o[c] += t * s[i * 4 + c]; } });
        if (k) { here[i] = close[i] = 1; mid[3]++; for (let c = 0; c < 3; c++) mid[c] += lit[i * 3 + c] = field[i * 3 + c] - o[c] / k; }
      }
      if (mid[3] > 0.1 * w * h) by = mid.slice(0, 3).map((v) => v / mid[3]);
      if (mid[3]) spread(lit, here, w, h, by, (i, ring) => { close[i] = Math.exp(-((ring / NEXT) ** 2)); });
    }
    if (!here[0]) for (let i = 0; i < w * h; i++) lit.set(by, i * 3);
    const board = f.how === 'board' && !here.includes(1), over = f.how !== 'glass' && (Math.max(...by) > LIGHT || board), m = over ? mean('solid', only && !board)! : by; // more than twice as light: that takes another colour. And so does the side of a door that no picture shows, and its narrow edge, where the wall beside it got in: a door is one board, and its plain orange, made lighter, would be pink
    put(lift, (i, c) => Math.min(LIGHT, lit[i * 3 + c]), () => 1);
    if (field || over) put(base, (i, c) => Math.min(0, field ? field[i * 3 + c] : m[c]), (i) => (over ? 1 : Math.max(close[i], cover(f.stuff))));
    if (field) p.seen.forEach((s, k) => {
      const g = new Float32Array(w * h * 3), has = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) if (s[i * 4 + 3]) { has[i] = 1; for (let c = 0; c < 3; c++) g[i * 3 + c] = field[i * 3 + c] - s[i * 4 + c]; }
      if (!has.includes(1)) return;
      spread(g, has, w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = ((Y + y) * N + X + x) * 4; for (let c = 0; c < 3; c++) gain[k][o + c] = half(g[(y * w + x) * 3 + c]); gain[k][o + 3] = half(Math.max(0.05, grain(n, k, y * w + x))); }
    });
    return over ? 'solid' : field ? 'both' : 'light';
  });
  return { base, lift, gain, how };
}

export type Work = { trust: { b: Building; level: number; room: Room; px: number; sheets: Seen[] } } | { mix: Mix };
/** One piece of the work, and what of the answer may be handed over instead of being copied. */
export function work(w: Work): { answer: Told[] | Mixed; hand: Transferable[] } {
  if ('mix' in w) { const answer = mixed(w.mix); return { answer, hand: [answer.base.buffer, answer.lift.buffer, ...answer.gain.map((g) => g.buffer)] }; }
  const answer = w.trust.sheets.map((s) => told(w.trust.b, w.trust.level, w.trust.room, w.trust.px, s));
  return { answer, hand: answer.map((a) => a.far.buffer as ArrayBuffer) };
}
