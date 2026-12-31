// Several painted pictures become one coat of paint: how far each point of a picture is to be trusted, and how light and warm each came out, so
// that all of them can be given the same daylight. Plain arithmetic, tried in lib/blend.test.ts; app/components/coat.ts puts the paint on.
import { HALF } from './imagine.ts';
import { apart, nearTo, type Shape } from './look.ts';

const SAME = 0.15; // metres: two points of furniture no further apart than that are of one thing
const SOFT = 0.14, EDGE = 0.004, ROUND = 0.02; // of the width: over how much a picture fades out towards the edge of what it shows; what lies so close to an edge that the brush may have slipped; and so close to a chair or an open door that a painter who drew it a little wider is on the wall behind
const BEFORE = 0.12; // metres: what stands that much nearer hides what is behind it
const WOOD = 1.6; // times that far round a doorway a painter's wooden frame reaches, with the edge of the open leaf that stands in it
/**
 * How far each point of a picture is to be trusted, 0 to 1: fully in the middle of a face, less and less towards where the picture stops showing
 * it, so that the next picture takes over without a seam, and not at all where something was made up. Less than nothing, -1, where the outline of a
 * chair or of an open door may have been drawn on the wall behind it, or a wooden frame round a doorway: better no colour for that wall than the colour of the wood.
 */
export function trustOf(shape: Shape, px: number, strange: Uint8Array): Float32Array {
  const far = (i: number) => shape[i * 4 + 2], part = (i: number) => shape[i * 4 + 3], out = new Float32Array(px * px), reach = Math.round(ROUND * px);
  const step = (i: number, j: number) => apart(shape, i, j, px, HALF) && !(part(i) < 0.5 && part(j) < 0.5 && far(i) > 0 && far(j) > 0 && Math.abs(far(i) - far(j)) < SAME); // the seam of a cushion, or one leaf before the next, is no edge that paint could slip over
  const odd = nearTo(px, Math.round(EDGE * 2 * px), (i) => strange[i] > 0), hidden = behind(shape, px, reach, step);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const i = y * px + x;
    out[i] = hidden[i] || x === 0 || y === 0 || x === px - 1 || y === px - 1 || odd[i] || !far(i) || (x < px - 1 && step(i, i + 1)) || (y < px - 1 && step(i, i + px)) || step(i, i - 1) || step(i, i - px) ? 0 : 1e6;
  }
  const go = (i: number, j: number, d: number) => { if (out[j] + d < out[i]) out[i] = out[j] + d; }; // how far to the nearest such place, there and back
  for (let y = 1; y < px; y++) for (let x = 1; x < px - 1; x++) { const i = y * px + x; go(i, i - 1, 1); go(i, i - px, 1); go(i, i - px - 1, 1.41); go(i, i - px + 1, 1.41); }
  for (let y = px - 2; y >= 0; y--) for (let x = px - 2; x > 0; x--) { const i = y * px + x; go(i, i + 1, 1); go(i, i + px, 1); go(i, i + px + 1, 1.41); go(i, i + px - 1, 1.41); }
  for (let i = 0; i < out.length; i++) out[i] = hidden[i] ? -1 : out[i] <= EDGE * px ? 0 : Math.min(1, out[i] / (SOFT * px));
  return out;
}

/** What lies behind the outline of something that stands before it, a chair or the leaf of an open door, and the wall round a doorway or a window, where a painter likes to add a wooden frame: no further from it than `reach` points. */
function behind(shape: Shape, px: number, reach: number, step: (i: number, j: number) => boolean): Uint8Array {
  const out = new Uint8Array(px * px), far = (i: number) => shape[i * 4 + 2], part = (i: number) => shape[i * 4 + 3];
  const each = (i: number, reach: number, say: (j: number) => void) => { const X = i % px, Y = (i - X) / px; reach = Math.round(reach); for (let y = Math.max(0, Y - reach); y <= Math.min(px - 1, Y + reach); y++) for (let x = Math.max(0, X - reach); x <= Math.min(px - 1, X + reach); x++) if ((x - X) ** 2 + (y - Y) ** 2 <= reach * reach) say(y * px + x); };
  const at = (i: number, by: number[]) => { // `i` is the first point behind such an outline, and `front` how far off it is that stands before it
    const front = Math.min(...by.filter((j) => far(j) > 0 && far(j) < far(i) - BEFORE && step(i, j)).map(far));
    if (front === Infinity) return;
    each(i, reach, (j) => { if (far(j) > front + BEFORE) out[j] = 1; });
  };
  /** Whether a wall ends at `i`, going by `d` points at a time, at a hole in it: past the side of the hole, if that is to be seen, is a window, another room or the sky, which is 0 metres off. */
  const hole = (i: number, d: number) => {
    if (!step(i, i + d)) return false;
    for (let n = 1, k = i + d; n <= reach && k >= 0 && k < px * px; n++, k += d) { if (part(k) > 1 || !far(k)) return true; if (part(k) < 1 || k % px === 0 || k % px === px - 1) return false; }
    return false;
  };
  const around = (i: number) => { // the wall round a hole that begins at `i`
    if (part(i) !== 1 || Math.abs(shape[i * 4 + 1]) > 0.3 || ![-1, 1, -px, px].some((d) => hole(i, d))) return;
    each(i, reach * WOOD, (j) => { if (part(j) === 1 && Math.abs(shape[j * 4] - shape[i * 4]) < 0.05 && Math.abs(shape[j * 4 + 1] - shape[i * 4 + 1]) < 0.05) out[j] = 1; });
  };
  for (let y = 1; y < px - 1; y++) for (let x = 1; x < px - 1; x++) { const i = y * px + x; if (far(i)) { at(i, [i - 1, i + 1, i - px, i + px]); around(i); } }
  return out;
}

/** Red, green and blue, as the logarithm of how many times lighter the walls came out than they are plain. */
export type Tone = [red: number, green: number, blue: number];
const FEW = 0.02, LIGHTER = 0.45, WARMER = 0.12; // of a picture that has to be wall to go by it; and how far a picture is made lighter or darker, and warmer or cooler, at most
/** How light and how warm a painted picture came out, by its walls: a painter gives each picture its own daylight. `wall`: the colour they have in it, 0 to 1. `plain` is our own picture without any paint. Null where there is too little wall. */
export function toneOf(shape: Shape, painted: Uint8ClampedArray | Uint8Array, plain: Uint8ClampedArray | Uint8Array): { tone: Tone; wall: Tone } | null {
  const by: [number[], number[], number[]] = [[], [], []], is: [number[], number[], number[]] = [[], [], []], n = shape.length / 4, middle = (all: number[][]) => all.map((a) => a.sort((x, y) => x - y)[a.length >> 1]) as Tone; // a shadow, or a wall that was painted in another colour, does not count
  for (let i = 0; i < n; i += 5) if (shape[i * 4 + 3] === 1 && Math.abs(shape[i * 4 + 1]) < 0.3) for (let c = 0; c < 3; c++) { by[c].push(Math.log((painted[i * 4 + c] + 2) / (plain[i * 4 + c] + 2))); is[c].push(painted[i * 4 + c] / 255); }
  return by[0].length * 5 < n * FEW ? null : { tone: middle(by), wall: middle(is) };
}
/** Changes a picture in place so that its walls come out in the tone that is wanted, or as near to it as can be without spoiling it, and gives back the tone they have then. White stays white: a bright window is not burnt out, nor turned grey. */
export function retone(rgba: Uint8ClampedArray, { tone: is, wall }: { tone: Tone; wall: Tone }, want: Tone): Tone {
  const mid = (t: Tone) => (t[0] + t[1] + t[2]) / 3, near = (v: number, most: number) => Math.max(-most, Math.min(most, v)), light = near(mid(want) - mid(is), LIGHTER), by = is.map((v, c) => light + near(want[c] - mid(want) - (v - mid(is)), WARMER)), curve = new Uint8ClampedArray(256 * 3);
  const got = wall.map((w, c) => { // x * k / (1 + x^3 (k - 1)): k times as light in the dark, and the same where it is white; with the k that puts the wall where it belongs
    const x = Math.max(0.02, Math.min(0.97, w)), to = Math.min(0.98, x * Math.exp(by[c])), k = Math.max(0.5, Math.min(1.5, (to * (1 - x ** 3)) / (x - to * x ** 3))), f = (v: number) => (v * k) / (1 + v ** 3 * (k - 1));
    for (let i = 0; i < 256; i++) curve[i * 3 + c] = f(i / 255) * 255;
    return is[c] + Math.log(f(x) / x);
  }) as Tone;
  for (let i = 0; i < rgba.length; i += 4) for (let c = 0; c < 3; c++) rgba[i + c] = curve[rgba[i + c] * 3 + c];
  return got;
}
