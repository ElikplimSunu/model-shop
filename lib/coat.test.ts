import { expect, test } from 'vitest';
import { SIZE, STEP, work, type Mixed, type Told } from './coat';
import type { Building } from './building';
import { viewsOf } from './imagine';
import { roomsOf } from './rooms';
import type { Face } from './unfold';

/** A sheet as it is read back, where these faces are of one colour. The rest of it no picture shows. */
const sheet = (size: number, all: [Face, [number, number, number]][]) => { const out = new Uint8Array(size * size * 4), k = size / SIZE; for (const [f, c] of all) for (let y = Math.ceil(f.y * k); y < (f.y + f.h) * k; y++) for (let x = Math.ceil(f.x * k); x < (f.x + f.w) * k; x++) out.set([...c, 255], (y * size + x) * 4); return out; };
const face = (x: number, how: string, stuff: string, more: Partial<Face> = {}): Face => ({ x, y: 8, w: 96, h: 96, how, stuff, thin: 1, upright: true, ...more });

test('a wall takes the light of its picture, a thing its colour, and what no picture shows stays plain', () => {
  const wall = face(8, 'wall', 'paint'), desk = face(120, 'thing', 'wood'), other = face(240, 'thing', 'wood'), unknown = face(360, 'thing', 'steel');
  const { rgba, how } = work({ mix: { faces: [wall, desk, other, unknown], fine: 100, painted: [sheet(SIZE, [[wall, [150, 120, 100]], [desk, [120, 80, 40]]])], plain: [sheet(SIZE / STEP, [[wall, [200, 200, 200]], [desk, [90, 90, 90]]])] } }).answer as Mixed;
  expect(how).toEqual(['light', 'solid', 'solid', null]);
  const at = (f: Face) => [...rgba.subarray(((f.y + 48) * SIZE + f.x + 48) * 4).subarray(0, 4)], near = (a: number[], b: number[]) => b.forEach((v, i) => expect(Math.abs(a[i] - v)).toBeLessThan(3));
  near(at(wall), [127.5 * (152 / 202), 127.5 * (122 / 202), 127.5 * (102 / 202)]); // twice this times the plain wall is what was painted
  near(at(desk), [120, 80, 40]);
  near(at(other), [120, 80, 40]); // of the same wood
  expect(at(unknown)).toEqual([0, 0, 0, 0]);
});

test('what lies past the room is left out of the picture, and what is in it is trusted in its middle and not at its edge', () => {
  const b: Building = { name: 'two rooms', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.7, outline: [[0, 0], [8, 0], [8, 4], [0, 4]], walls: [[[4, 0], [4, 4]]], rooms: [{ name: 'A', at: [2, 2] }, { name: 'B', at: [6, 2] }] }] }, px = 64;
  const room = roomsOf(b, b.levels[0]).find((r) => r.name === 'A')!, from = { ...viewsOf(b, 0, room).views[0], at: [2, 2] as [number, number], look: 0, tilt: 0 };
  // a flat wall 5 metres ahead: a metre past the room's own
  const shape = new Float32Array(px * px * 4), grey = new Uint8ClampedArray(px * px * 4).fill(128);
  for (let i = 0; i < px * px; i++) shape.set([0, 0, 5, 1], i * 4);
  const see = (far: number) => { for (let i = 0; i < px * px; i++) shape[i * 4 + 2] = far; return (work({ trust: { b, level: 0, room, px, sheets: [{ from, shape: shape.slice(), own: grey, painted: grey }] } }).answer as Told[])[0]; }, middle = (px / 2) * px + px / 2;
  const past = see(5), own = see(1.9);
  expect(past.hide[middle]).toBe(1);
  expect(own.hide[middle]).toBe(0); expect(own.far[middle * 2]).toBeCloseTo(1.9, 5); expect(own.far[middle * 2 + 1]).toBeGreaterThan(0.5); expect(own.far[1]).toBe(0);
});

test('the leaves that were painted past the boxes of a plant are shown, a thing that nobody drew is not, and the wall between the leaves does not colour the plant', () => {
  const b: Building = { name: 'one room', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.7, outline: [[0, 0], [4, 0], [4, 4], [0, 4]], walls: [], rooms: [{ name: 'A', at: [2, 2] }] }] }, px = 128;
  const room = roomsOf(b, b.levels[0])[0], from = { ...viewsOf(b, 0, room).views[0], at: [2, 2] as [number, number], look: 0, tilt: 0 };
  const shape = new Float32Array(px * px * 4), own = new Uint8ClampedArray(px * px * 4), painted = new Uint8ClampedArray(px * px * 4), at = (x: number, y: number) => y * px + x;
  const fill = (to: Float32Array | Uint8ClampedArray, [x0, x1, y0, y1]: number[], v: number[]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) to.set(v, at(x, y) * 4); };
  fill(shape, [0, px, 0, px], [0, 0, 1.9, 1]); fill(own, [0, px, 0, px], [225, 223, 216, 255]); fill(painted, [0, px, 0, px], [235, 233, 228, 255]);
  fill(shape, [54, 78, 50, 80], [0, 0, 1.3, 0]); fill(own, [54, 78, 50, 80], [77, 122, 69, 255]); // the box
  fill(painted, [45, 78, 41, 80], [14, 38, 12, 255]); fill(painted, [68, 74, 60, 70], [235, 233, 228, 255]); // the leaves, and a gap in them
  fill(painted, [10, 26, 50, 80], [20, 20, 24, 255]); // a black chair that nobody drew
  const [{ far, hide }] = work({ trust: { b, level: 0, room, px, sheets: [{ from, shape, own, painted }] } }).answer as Told[], trust = (x: number, y: number) => far[at(x, y) * 2 + 1];
  expect(hide[at(49, 60)]).toBe(0); expect(trust(49, 60)).toBe(0); // it is seen, and does not darken the wall behind it
  expect(hide[at(18, 65)]).toBe(1);
  expect(trust(61, 65)).toBeGreaterThan(0); expect(trust(71, 65)).toBe(0);
});
