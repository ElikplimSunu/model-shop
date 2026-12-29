// What is worked out before the painted pictures of a room can go on its walls: how far each point of them is to be trusted, and what every
// point of the unfolded room is to look like. It takes a second or two, so it is done beside the page (app/components/coat.worker.ts), and
// whoever is walking walks on. Drawing and reading back is the graphics card's part (app/components/coat.ts).
import { trustOf } from './blend.ts';
import type { Building } from './building.ts';
import { HALF, roomOnly, type From } from './imagine.ts';
import { level } from './level.ts';
import { HANG, leafy, lightOf, nearTo, OUT, strange, THING, type Shape } from './look.ts';
import type { Room } from './rooms.ts';
import type { Face } from './unfold.ts';

export const ROUND = 0.35; // metres past the faces of the walls that still belong to a room: its window frames, and the sides of its doorways
export const SIZE = 1024; // points across: the sheet that a room is unfolded on
export const STEP = 2; // points of the sheet: how far apart it is looked at where only its light is wanted
const CELL = 8; // points of the sheet: a cell in which the light is one
const ENOUGH = 0.3; // square metres of a stuff that must be seen before what is made of it takes its colour
const STEEP = { wall: 0.06, thing: 0.2 }; // by what share the light may change from one cell to the next: slowly on a wall, faster round the leg of a desk
const THIN = { wall: 0.25, thing: 0.12 }; // metres: what is narrower than that is mostly edge in a picture, so it takes the colour of the rest that is made of the same, or the light of the walls

/** One painted picture: where it was taken from, what our own picture showed there and what was painted over it, both `px` points across. */
export type Seen = { from: From; shape: Shape; own: Uint8ClampedArray; painted: Uint8ClampedArray };
/** Of every point of a picture: how far off it is and how far to be trusted, and whether it is left out of the picture as well. */
export type Told = { far: Float32Array; hide: Uint8Array };
/** How a face is to be drawn: `light` makes the plain room lighter, darker, redder or bluer, by twice what the sheet says; `solid` goes over it; null leaves it plain. */
export type How = 'light' | 'solid' | null;

function told(b: Building, at: number, room: Room, px: number, { from, shape: all, own, painted }: Seen): Told {
  const shape = roomOnly(all, px, b, at, room, from, ROUND), { mask } = strange(shape, lightOf(painted), lightOf(own), px, HALF), trust = trustOf(shape, px, mask), far = new Float32Array(px * px * 2);
  // a plant is drawn as a few green boxes and painted with leaves: those that hang past the boxes are its own, and the wall that is seen between them is not the colour of a leaf
  const leaf = (i: number) => shape[i * 4 + 3] < 0.5 && shape[i * 4 + 2] > 0 && leafy(own, i), plant = nearTo(px, Math.round(HANG * px), leaf);
  for (let i = 0; i < trust.length; i++) if (leaf(i) && !leafy(painted, i)) trust[i] = 0;
  for (let i = 0; i < trust.length; i++) { far[i * 2] = Math.min(shape[i * 4 + 2] || 1000, 1000); far[i * 2 + 1] = trust[i]; }
  return { far, hide: mask.map((m, i) => ((m === THING && !plant[i]) || shape[i * 4 + 3] === OUT ? 1 : 0)) }; // what was put before a window is not shown in the picture either, nor what was painted past the room
}

/** `painted`: what each picture says of every point of the sheet, colour and trust; `plain`: the same of our own pictures, every other point. */
export type Mix = { faces: Face[]; fine: number; painted: Uint8Array[]; plain: Uint8Array[] };
export type Mixed = { rgba: Uint8Array<ArrayBuffer>; how: How[] };

type Cell = { /** Colour and trust, four numbers a cell. */ seen: Float32Array[]; w: number; h: number };
/** Every point of a face that is looked at, for where only the light is wanted: where it is on the face, and in `from`, which may be finer. */
function every(f: Face, from: Uint8Array, see: (x: number, y: number, i: number) => void) {
  const S = Math.sqrt(from.length / 4), k = (S * STEP) / SIZE;
  for (let y = Math.ceil(f.y / STEP); y * STEP < f.y + f.h; y++) for (let x = Math.ceil(f.x / STEP); x * STEP < f.x + f.w; x++) see(x * STEP - f.x, y * STEP - f.y, (y * k * S + x * k) * 4);
}
/** What a face looks like in one picture, put together cell by cell. */
function coarse(f: Face, w: number, h: number, from: Uint8Array): Float32Array {
  const out = new Float32Array(w * h * 4);
  every(f, from, (x, y, i) => {
    const k = from[i + 3], o = (Math.floor(y / CELL) * w + Math.floor(x / CELL)) * 4;
    if (k) { for (let c = 0; c < 3; c++) out[o + c] += k * from[i + c]; out[o + 3] += k; }
  });
  for (let o = 0; o < out.length; o += 4) if (out[o + 3]) for (let c = 0; c < 3; c++) out[o + c] /= out[o + 3];
  return out;
}
/** Square metres of a face that a picture shows, `fine` points to a metre. */
const shownOf = (f: Face, fine: number, from: Uint8Array) => { let n = 0; every(f, from, (x, y, i) => { if (from[i + 3]) n++; }); return n * (STEP / fine) ** 2; };
/** One of the numbers of the cells round a point of the face, in between: `n` numbers a cell. */
const between = (g: Float32Array, n: number, w: number, h: number, x: number, y: number, c: number) => {
  const u = Math.max(0, Math.min(w - 1, x / CELL - 0.5)), v = Math.max(0, Math.min(h - 1, y / CELL - 0.5)), i = Math.min(Math.max(0, w - 2), Math.floor(u)), j = Math.min(Math.max(0, h - 2), Math.floor(v)), [p, q] = [u - i, v - j], a = (j * w + i) * n + c, b = w > 1 ? n : 0, e = h > 1 ? w * n : 0;
  return (g[a] * (1 - p) + g[a + b] * p) * (1 - q) + (g[a + e] * (1 - p) + g[a + e + b] * p) * q;
};

/**
 * The sheet, and how each face on it is to be drawn. A wall keeps its surface and takes the light. A thing takes the colour, and the grain of
 * its wood from the one picture that saw it best. The frames of the windows, thinner than a brush, all get one colour, and so do the panes.
 */
function mixed({ faces, fine, painted, plain }: Mix): Mixed {
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  const logs = ({ seen, w, h }: Cell, over?: Cell) => seen.map((p, k) => { const s = new Float32Array(w * h * 4), o = over?.seen[k]; for (let i = 0; i < s.length; i += 4) if (p[i + 3] && (!o || o[i + 3])) { for (let c = 0; c < 3; c++) s[i + c] = Math.log((p[i + c] + 2) / (o ? o[i + c] + 2 : 257)); s[i + 3] = p[i + 3]; } return s; });
  const sums = new Map<string, number[]>(), add = (key: string, cells: Float32Array[]) => { const m = sums.get(key) ?? [0, 0, 0, 0]; for (const s of cells) for (let i = 0; i < s.length; i += 4) { for (let c = 0; c < 3; c++) m[c] += s[i + c] * s[i + 3]; m[3] += s[i + 3]; } sums.set(key, m); };
  // a corner of one chair at the edge of a picture is easily painted away, and says nothing of what the other chairs look like
  const shown = faces.map((f) => (f.how === 'thing' ? Math.max(...painted.map((x) => shownOf(f, fine, x))) : 0)), all = new Map<string, number>();
  faces.forEach((f, i) => all.set(f.stuff, (all.get(f.stuff) ?? 0) + shown[i]));
  const known = faces.map((f) => {
    const w = Math.ceil(f.w / CELL), h = Math.ceil(f.h / CELL), p: Cell = { w, h, seen: painted.map((x) => coarse(f, w, h, x)) }, o: Cell = { w, h, seen: plain.map((x) => coarse(f, w, h, x)) }, ratio = logs(p, o), own = logs(p);
    const frame = f.how === 'frame' || f.how === 'glass', thin = !frame && f.thin < THIN[f.how === 'thing' ? 'thing' : 'wall'], of = thin ? `${f.stuff} thin` : f.stuff;
    add(`${of} light`, ratio); add(`${of} solid`, own);
    if (f.how === 'wall' && !thin && f.upright) add('walls light', ratio);
    if (frame || (thin && f.how === 'thing')) return { w, h, p, field: null, solid: !frame };
    if (thin) return { w, h, p, field: null, solid: false };
    let solid = f.how === 'thing', field = level({ w, h, seen: solid ? own : ratio }, STEEP[solid ? 'thing' : 'wall']);
    if (field && !solid) { let over = 0; for (const v of field) if (v > 0.68) over++; if (over > field.length * 0.03) { solid = true; field = level({ w, h, seen: own }, STEEP.wall); } } // more than twice as light: that takes another colour
    return { w, h, p, field, solid };
  });
  let r = 7;
  const how = faces.map((f, n): How => {
    const { w, h, p, field, solid } = known[n], kind = solid ? 'solid' : 'light', m = [f.how === 'wall' && f.thin < THIN.wall ? 'walls' : f.stuff, f.stuff, `${f.stuff} thin`].map((k) => sums.get(`${k} ${kind}`)).find((x) => x?.[3]);
    if (!field && !m) return null; // nothing is known of it, nor of anything that is made of the same
    if (f.how === 'thing' && all.get(f.stuff)! < ENOUGH && shown[n] < (f.w * f.h) / fine ** 2 / 2) return null;
    const most = f.how === 'frame' ? 0.2 : 0.69, g = field ?? Float32Array.from({ length: w * h * 3 }, (_, i) => Math.min(most, m![i % 3] / m![3]));
    // its grain: from the picture that saw the most of it
    const saw = p.seen.map((s) => { let all = 0; for (let i = 3; i < s.length; i += 4) all += s[i]; return all; }), best = saw.indexOf(Math.max(...saw)), grain = f.how === 'thing' && field && saw[best] > 0 ? painted[best] : null, low = grain && level({ w, h, seen: [p.seen[best]] });
    for (let y = -1; y <= f.h; y++) for (let x = -1; x <= f.w; x++) {
      const i = ((f.y + y) * SIZE + f.x + x) * 4, k = grain && low ? Math.min(1, grain[i + 3] / 60) : 0, dust = (r = (r * 16807) % 2147483647) / 2147483647; // a little noise, or the steps from one level to the next would show
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.min(255, Math.floor(Math.exp(between(g, 3, w, h, x, y, c)) * (solid ? 257 : 127.5) * (k ? 1 + k * ((grain![i + c] + 2) / (between(low!, 3, w, h, x, y, c) + 2) - 1) : 1) + dust));
      rgba[i + 3] = 255;
    }
    return solid ? 'solid' : 'light';
  });
  return { rgba, how };
}

export type Work = { trust: { b: Building; level: number; room: Room; px: number; sheets: Seen[] } } | { mix: Mix };
/** One piece of the work, and what of the answer may be handed over instead of being copied. */
export function work(w: Work): { answer: Told[] | Mixed; hand: Transferable[] } {
  if ('mix' in w) { const answer = mixed(w.mix); return { answer, hand: [answer.rgba.buffer] }; }
  const answer = w.trust.sheets.map((s) => told(w.trust.b, w.trust.level, w.trust.room, w.trust.px, s));
  return { answer, hand: answer.flatMap((a) => [a.far.buffer as ArrayBuffer, a.hide.buffer as ArrayBuffer]) };
}
