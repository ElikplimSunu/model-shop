import { expect, test } from 'vitest';
import { retone, toneOf, trustOf, type Tone } from './blend';
import { HALF, type From } from './imagine';
import { OUT } from './look';

type P3 = [number, number, number];
/** Where a point of the room is in a picture (0 to 1 across and down) and how far along the look. */
const seenAt = ({ at, up, look }: From, [x, y, z]: P3): P3 => { const [dx, dy, c, s] = [x - at[0], y - at[1], Math.cos(look), Math.sin(look)], far = dx * c + dy * s; return [((dx * s - dy * c) / far / HALF + 1) / 2, (1 - (z - up) / far / HALF) / 2, far]; };
/** What point of the room a picture shows there. */
const pointAt = ({ at, up, look }: From, u: number, v: number, far: number): P3 => { const [c, s, a, h] = [Math.cos(look), Math.sin(look), (u * 2 - 1) * HALF * far, (1 - v * 2) * HALF * far]; return [at[0] + c * far + s * a, at[1] + s * far - c * a, up + h]; };

// A bare room of 5 by 4 m and 2.6 m high with a box in the middle, looked at from a corner.
const PX = 128, ROOM = [5, 4, 2.6], BOX = [[2.2, 2.8], [1.7, 2.3], [0, 1]];
const EYE: From = { at: [0.4, 0.4], up: 1.4, look: Math.PI / 4 };
function take(from: From, box = 0) {
  const shape = new Float32Array(PX * PX * 4), eye = [...from.at, from.up], [c, s] = [Math.cos(from.look), Math.sin(from.look)];
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
    const p = pointAt(from, (x + 0.5) / PX, (y + 0.5) / PX, 1), d = p.map((v, i) => v - eye[i]);
    let [t, axis, own] = [Infinity, 0, 1];
    d.forEach((v, i) => { const q = ((v > 0 ? ROOM[i] : 0) - eye[i]) / v; if (q > 0 && q < t) [t, axis] = [q, i]; });
    let [near, far, side] = [0, Infinity, 0];
    d.forEach((v, i) => { const [a, b] = [(BOX[i][0] - eye[i]) / v, (BOX[i][1] - eye[i]) / v].sort((m, n) => m - n); if (a > near) [near, side] = [a, i]; far = Math.min(far, b); });
    if (near < far && near < t) [t, axis, own] = [near, side, box];
    const n = [0, 0, 0], i = (y * PX + x) * 4; n[axis] = d[axis] > 0 ? -1 : 1;
    shape.set([n[0] * s - n[1] * c, n[2], t, own], i);
  }
  return { shape, trust: trustOf(shape, PX, new Uint8Array(PX * PX)) };
}

test('a picture is trusted in the middle of a wall, not at an edge, and says nothing right behind a piece of furniture or an open door', () => {
  const { shape, trust } = take(EYE), at = (p: P3) => { const [u, v] = seenAt(EYE, p), i = Math.floor(v * PX) * PX + Math.floor(u * PX); return { t: trust[i], own: shape[i * 4 + 3], far: shape[i * 4 + 2] }; };
  expect(at([5, 1.6, 1.6]).t).toBeGreaterThan(0.5);
  expect(at([4.99, 3.99, 1.4]).t).toBe(0); // the corner opposite
  const i = Array.from({ length: PX }, (_, x) => Math.floor(PX * 0.65) * PX + x).find((k) => shape[(k + 1) * 4 + 3] === 0 && shape[k * 4 + 3] === 1)!; // the last point of the wall before the box begins
  expect([trust[i], trust[i - 1]]).toEqual([-1, -1]); // it says nothing at all
  for (const k of [i + 1, i + 2, i + 3]) expect(trust[k]).toBeGreaterThanOrEqual(0); // the box keeps what was painted on it
  const leaf = take(EYE, 1).trust; expect([leaf[i], leaf[i - 1]]).toEqual([-1, -1]); // and so it is behind what belongs to the building: the open leaf of a door
});
test('round a doorway, where a painter likes to add a wooden frame, a picture says nothing of the wall', () => {
  const { shape } = take(EYE), wall = (i: number) => shape[i * 4 + 3] === 1 && Math.abs(shape[i * 4 + 1]) < 0.1, at = (p: P3) => { const [u, v] = seenAt(EYE, p); return Math.floor(v * PX) * PX + Math.floor(u * PX); };
  for (let i = 0; i < PX * PX; i++) { const p = pointAt(EYE, (i % PX + 0.5) / PX, (Math.floor(i / PX) + 0.5) / PX, shape[i * 4 + 2]); if (wall(i) && p[0] > 4.99 && p[1] > 1.6 && p[1] < 2.5 && p[2] < 2.1) { shape[i * 4 + 2] += 2; shape[i * 4 + 3] = OUT; } }
  const trust = trustOf(shape, PX, new Uint8Array(PX * PX));
  expect(trust[at([5, 1.55, 1.6])]).toBe(-1); expect(trust[at([5, 2, 2.15])]).toBe(-1);
  expect(trust[at([5, 1, 1.6])]).toBeGreaterThan(0); expect(trust[at([5, 3.2, 1.6])]).toBeGreaterThan(0);
});
test('what was made up is not trusted, nor what is right beside it', () => {
  const { shape } = take(EYE), odd = new Uint8Array(PX * PX), k = 40 * PX + 30; odd[k] = 1;
  const t = trustOf(shape, PX, odd); expect([t[k], t[k + 1]]).toEqual([0, 0]);
});
test('a dark blue picture and a light yellow one of the same room end in the same daylight, and a bare floor says nothing about it', () => {
  const { shape } = take(EYE), plain = new Uint8ClampedArray(PX * PX * 4).fill(200), want: Tone = [-0.06, -0.06, -0.06];
  for (const [light, by] of [[-0.35, [-0.05, 0, 0.06]], [0.1, [0.06, 0.02, -0.08]]] as [number, Tone][]) {
    const painted = plain.map((v, i) => (i % 4 < 3 ? (v + 2) * Math.exp(light + by[i % 4]) - 2 : 255)), is = toneOf(shape, painted, plain)!;
    is.tone.forEach((v, c) => expect(v).toBeCloseTo(light + by[c], 1));
    retone(painted, is, want);
    toneOf(shape, painted, plain)!.tone.forEach((v, c) => expect(Math.abs(v - want[c])).toBeLessThan(0.03));
  }
  const floor = shape.slice(); for (let i = 0; i < floor.length; i += 4) floor[i + 1] = 1;
  expect(toneOf(floor, plain, plain)).toBeNull();
});
test('made lighter or darker, black stays black and white stays white', () => {
  for (const light of [-0.3, 0.2]) { const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 180, 180, 180, 255, 240, 240, 240, 255]); retone(rgba, { tone: [light, light, light], wall: [0.7, 0.7, 0.7] }, [0, 0, 0]); expect([rgba[0], rgba[4]]).toEqual([0, 255]); expect(rgba[12]).toBeLessThan(255); expect(rgba[12]).toBeGreaterThan(rgba[8]); expect(Math.sign(rgba[8] - 180)).toBe(-Math.sign(light)); }
});
test('a wall that was asked for in red is not washed white', () => {
  const rgba = new Uint8ClampedArray([200, 90, 80, 255]), left = retone(rgba, { tone: [0, -0.8, -0.9], wall: [0.78, 0.35, 0.31] }, [-0.06, -0.06, -0.06]);
  expect(rgba[0]).toBeGreaterThan(rgba[1] * 1.5); expect(left[0] - left[1]).toBeGreaterThan(0.5);
});
