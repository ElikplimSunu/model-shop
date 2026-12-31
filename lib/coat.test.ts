import { expect, test } from 'vitest';
import { CELL, half, SIZE, STEP, work, type Mixed, type Told } from './coat';
import type { Building } from './building';
import { viewsOf } from './imagine';
import { roomsOf } from './rooms';
import { LEAF } from './look';
import type { Face } from './unfold';

/** A sheet as it is read back, where these faces are of one colour. The rest of it no picture shows. */
const sheet = (size: number, all: [Face, [number, number, number]][]) => { const out = new Uint8Array(size * size * 4), k = size / SIZE; for (const [f, c] of all) for (let y = Math.ceil(f.y * k); y < (f.y + f.h) * k; y++) for (let x = Math.ceil(f.x * k); x < (f.x + f.w) * k; x++) out.set([...c, 255], (y * size + x) * 4); return out; };
const face = (x: number, how: string, stuff: string, more: Partial<Face> = {}): Face => ({ x, y: 8, w: 96, h: 96, how, stuff, thin: 1, way: 'side', ...more });
/** What a cell of the sheet says, in colours from 0 to 255. */
const cellOf = (from: Uint16Array, f: Face, u = 0.5) => { const N = SIZE / CELL, i = ((f.y / CELL + 12) * N + f.x / CELL + Math.floor((f.w / CELL) * u)) * 4, real = (h: number) => (h & 0x8000 ? -1 : 1) * (h & 0x7fff ? 2 ** (((h >> 10) & 31) - 15) * (1 + (h & 1023) / 1024) : 0); return [0, 1, 2].map((c) => Math.exp(real(from[i + c])) * 257 - 2); };
const near = (a: number[], b: number[], by = 3) => b.forEach((v, i) => expect(Math.abs(a[i] - v)).toBeLessThan(by));

test('what was painted is worn as it was painted, what is made of the same takes its colour, and what nothing is known of stays plain', () => {
  const wall = face(8, 'wall', 'paint'), desk = face(120, 'thing', 'wood'), other = face(240, 'thing', 'wood'), unknown = face(360, 'thing', 'steel'), leg = face(480, 'thing', 'wood', { w: 4, h: 4, small: true });
  const { base, lift, how } = work({ mix: { faces: [wall, desk, other, unknown, leg], fine: 100, painted: [sheet(SIZE, [[wall, [150, 120, 100]], [desk, [120, 80, 40]]])], plain: [sheet(SIZE / STEP, [[wall, [200, 200, 200]], [desk, [90, 90, 90]]])] } }).answer as Mixed;
  expect(how).toEqual(['both', 'both', 'light', null, 'light']);
  near(cellOf(base, wall), [150, 120, 100]); near(cellOf(base, desk), [120, 80, 40]);
  const wood = [122 / 92, 82 / 92, 42 / 92].map((v) => v * 257 - 2); // so much times the plain wood
  near(cellOf(lift, desk), wood); near(cellOf(lift, other), wood); // of the same wood, with its own shade
  near(cellOf(lift, { ...leg, y: leg.y - 48 }), wood);
});
test('the side of a door that no picture shows has the colour of the doors that were painted', () => {
  const door = face(8, 'board', 'oak'), other = face(120, 'board', 'oak'), cabinet = face(240, 'thing', 'oak');
  const { base, how } = work({ mix: { faces: [door, other, cabinet], fine: 100, painted: [sheet(SIZE, [[door, [200, 165, 115]]])], plain: [sheet(SIZE / STEP, [[door, [150, 110, 70]]])] } }).answer as Mixed;
  expect(how).toEqual(['both', 'solid', 'light']); // a cabinet keeps its shades
  near(cellOf(base, other), [200, 165, 115]);
});
test('the narrow edge of a door has the colour of the door, not that of the wall which a picture shows right beside it', () => {
  const door = face(8, 'board', 'oak'), edge = { ...face(120, 'board', 'oak', { w: 16 }), thin: 0.035 };
  const { base, how } = work({ mix: { faces: [door, edge], fine: 100, painted: [sheet(SIZE, [[door, [200, 165, 115]], [edge, [235, 232, 228]]])], plain: [sheet(SIZE / STEP, [[door, [150, 110, 70]], [edge, [150, 110, 70]]])] } }).answer as Mixed;
  expect(how).toEqual(['both', 'solid']);
  near(cellOf(base, edge), [200, 165, 115]);
});
test('past what was painted the plain room goes on, in the same light, and a patch of sun does not', () => {
  const wall = face(8, 'wall', 'paint', { w: 384 }), part = (a: number, z: number, c: number): [Face, [number, number, number]] => [{ ...wall, x: wall.x + a, w: z - a }, [c, c, c]], N = SIZE / CELL;
  const { base, lift, how } = work({ mix: { faces: [wall], fine: 100, painted: [sheet(SIZE, [part(0, 80, 150), part(80, 96, 240)])], plain: [sheet(SIZE / STEP, [part(0, 384, 200)])] } }).answer as Mixed, covers = (u: number) => base[((wall.y / CELL + 12) * N + wall.x / CELL + Math.floor((wall.w / CELL) * u)) * 4 + 3] / half(1), light = (u: number) => (cellOf(lift, wall, u)[0] + 2) / 257;
  expect(how).toEqual(['both']);
  expect(covers(0.1)).toBe(1); expect(covers(0.27)).toBeGreaterThan(0.5); expect(covers(0.5)).toBeLessThan(0.1); // half floats of 0 to 1 rise with what they stand for
  expect(light(0.1)).toBeCloseTo(152 / 202, 1); expect(light(0.27)).toBeGreaterThan(1); expect(light(0.9)).toBeLessThan(0.9);
});
test('two pictures of one wall, one darker than the other, are brought to one lightness, and a third part that none shows carries on from there', () => {
  const wall = face(8, 'wall', 'paint', { w: 192 }), part = (a: number, z: number, c: number): [Face, [number, number, number]] => [{ ...wall, x: wall.x + a, w: z - a }, [c, c, c]];
  const { base, gain } = work({ mix: { faces: [wall], fine: 100, painted: [sheet(SIZE, [part(0, 96, 200)]), sheet(SIZE, [part(64, 160, 150)])], plain: [sheet(SIZE / STEP, [part(0, 192, 180)]), sheet(SIZE / STEP, [part(0, 192, 180)])] } }).answer as Mixed, times = (k: number, u: number) => (cellOf(gain[k], wall, u)[0] + 2) / 257;
  const at = [0.1, 0.4, 0.7, 0.95].map((u) => cellOf(base, wall, u)[0]);
  expect(Math.max(...at) - Math.min(...at)).toBeLessThan(6);
  for (const u of [0.35, 0.45]) expect(Math.abs(200 * times(0, u) - 150 * times(1, u))).toBeLessThan(6); // where both show it, both say the same
});

test('where nothing was painted, the joints of the plain room are as faint as the painter made them', () => {
  const wall = face(8, 'wall', 'tile', { w: 384 }), N = SIZE / CELL;
  const tiles = (size: number, w: number, dark: number) => { const out = sheet(size, [[{ ...wall, w }, [200, 200, 200]]]), step = SIZE / size; for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (out[(y * size + x) * 4 + 3] && (y * step) % 16 < 2) out.set([dark, dark, dark], (y * size + x) * 4); return out; };
  const covers = (dark: number) => { const { base } = work({ mix: { faces: [wall], fine: 100, painted: [tiles(SIZE, 96, dark)], plain: [tiles(SIZE / STEP, 384, 100)] } }).answer as Mixed, h = base[((wall.y / CELL + 12) * N + wall.x / CELL + 80) * 4 + 3]; return h && 2 ** ((h >> 10) - 15) * (1 + (h & 1023) / 1024); };
  expect(covers(100)).toBeLessThan(0.05); // painted as dark as they are: nothing is laid over them
  expect(covers(141)).toBeGreaterThan(0.4); expect(covers(141)).toBeLessThan(0.6); // half as dark
  expect(covers(200)).toBeCloseTo(0.65, 1); // none at all: a little of them stays, or a floor would be a sheet of colour
});

test('a carpet that one picture saw from near is no coarser there than where the others saw it', () => {
  const floor = face(8, 'wall', 'carpet', { w: 384, way: 'up' }), N = SIZE / CELL, keeps = (g: Uint16Array, u: number) => { const h = g[((floor.y / CELL + 12) * N + floor.x / CELL + u) * 4 + 3]; return 2 ** ((h >> 10) - 15) * (1 + (h & 1023) / 1024); };
  const carpet = (w: number, by: number) => { const out = sheet(SIZE, [[{ ...floor, w }, [120, 120, 120]]]); for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (out[(y * SIZE + x) * 4 + 3] && (x * 7 + y * 13) % 11 < 5) out.set([120 + by, 120 + by, 120 + by], (y * SIZE + x) * 4); return out; }, own = sheet(SIZE / STEP, [[floor, [120, 120, 120]]]);
  const { gain } = work({ mix: { faces: [floor], fine: 100, painted: [carpet(80, 80), carpet(384, 10)], plain: [own, own] } }).answer as Mixed;
  expect(keeps(gain[0], 8)).toBeLessThan(0.5); expect(keeps(gain[1], 60)).toBe(1);
});

test('what lies past the room says nothing, and what is in it is trusted in its middle and not at its edge', () => {
  const b: Building = { name: 'two rooms', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.7, outline: [[0, 0], [8, 0], [8, 4], [0, 4]], walls: [[[4, 0], [4, 4]]], rooms: [{ name: 'A', at: [2, 2] }, { name: 'B', at: [6, 2] }] }] }, px = 64;
  const room = roomsOf(b, b.levels[0]).find((r) => r.name === 'A')!, from = { ...viewsOf(b, 0, room).views[0], at: [2, 2] as [number, number], look: 0, tilt: 0 };
  // a flat wall 5 metres ahead: a metre past the room's own
  const shape = new Float32Array(px * px * 4), grey = new Uint8ClampedArray(px * px * 4).fill(128).map((v, i) => (i % 4 === 3 ? 255 : v));
  for (let i = 0; i < px * px; i++) shape.set([0, 0, 5, 1], i * 4);
  const see = (far: number) => { for (let i = 0; i < px * px; i++) shape[i * 4 + 2] = far; return (work({ trust: { b, level: 0, room, px, sheets: [{ from, shape: shape.slice(), own: grey, painted: grey }] } }).answer as Told[])[0]; }, middle = (px / 2) * px + px / 2;
  const past = see(5), own = see(1.9);
  expect(past.far[middle * 2]).toBe(0);
  expect(own.far[middle * 2]).toBeCloseTo(1.9, 5); expect(own.far[middle * 2 + 1]).toBeGreaterThan(0.5); expect(own.far[1]).toBe(0);
  // and where the painter did not keep to the building, the picture was made transparent
  const holed = grey.slice(); for (let y = 0; y < px; y++) for (let x = 0; x < px / 2; x++) holed.set([0, 0, 0, 0], (y * px + x) * 4);
  const [{ far }] = work({ trust: { b, level: 0, room, px, sheets: [{ from, shape: shape.slice(), own: grey, painted: holed }] } }).answer as Told[], at = (x: number) => (px / 2) * px + x;
  expect(far[at(10) * 2]).toBe(0); expect(far[at(10) * 2 + 1]).toBe(0); expect(far[at(33) * 2 + 1]).toBeLessThan(far[at(42) * 2 + 1]); expect(far[at(42) * 2 + 1]).toBeGreaterThan(0.5);
  expect(far[at(34) * 2]).toBe(0); expect(far[at(36) * 2]).toBeGreaterThan(0); // nor is what lies right beside such a hole believed
});

test('nothing of a handle that was painted on a door is laid on it, since the door has its own', () => {
  const b: Building = { name: 'a room', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.7, outline: [[0, 0], [4, 0], [4, 4], [0, 4]], walls: [], rooms: [{ name: 'A', at: [2, 2] }] }] }, px = 64, room = roomsOf(b, b.levels[0])[0];
  const from = { ...viewsOf(b, 0, room).views[0], at: [2, 2] as [number, number], look: 0, tilt: 0 }, shape = new Float32Array(px * px * 4), wood = new Uint8ClampedArray(px * px * 4), at = (x: number) => (px / 2) * px + x;
  for (let i = 0; i < px * px; i++) { shape.set([0, 0, 1.5, LEAF], i * 4); wood.set([190, 150, 105, 255], i * 4); }
  const painted = wood.slice(); for (const y of [32, 33]) for (let x = 30; x < 34; x++) painted.set([150, 150, 152, 255], (y * px + x) * 4);
  const [{ far }] = work({ trust: { b, level: 0, room, px, sheets: [{ from, shape, own: wood, painted }] } }).answer as Told[];
  expect(far[at(31) * 2]).toBe(0); expect(far[at(28) * 2]).toBe(0); expect(far[at(20) * 2]).toBeCloseTo(1.5, 5);
});

test('a dark edge beside what was left out of a picture does not colour the wall that other pictures show', () => {
  const wall = face(8, 'wall', 'paint', { w: 192 }), part = (a: number, z: number, c: number): [Face, [number, number, number]] => [{ ...wall, x: wall.x + a, w: z - a }, [c, c, c]];
  const edge = sheet(SIZE, [part(0, 192, 40)]); for (let i = 3; i < edge.length; i += 4) edge[i] = edge[i] && 1; // seen, and hardly to be trusted anywhere
  const { base, lift } = work({ mix: { faces: [wall], fine: 100, painted: [edge, sheet(SIZE, [part(0, 96, 200)])], plain: [sheet(SIZE / STEP, [part(0, 192, 180)]), sheet(SIZE / STEP, [part(0, 192, 180)])] } }).answer as Mixed;
  near(cellOf(base, wall, 0.25), [200, 200, 200]); near(cellOf(lift, wall, 0.95), [1, 1, 1].map(() => (202 / 182) * 257 - 2), 12);
});

test('the leaves that were painted past the boxes of a plant are looked at, a thing that nobody drew is not, and the wall between the leaves does not colour the plant', () => {
  const b: Building = { name: 'one room', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.7, outline: [[0, 0], [4, 0], [4, 4], [0, 4]], walls: [], rooms: [{ name: 'A', at: [2, 2] }] }] }, px = 128;
  const room = roomsOf(b, b.levels[0])[0], from = { ...viewsOf(b, 0, room).views[0], at: [2, 2] as [number, number], look: 0, tilt: 0 };
  const shape = new Float32Array(px * px * 4), own = new Uint8ClampedArray(px * px * 4), painted = new Uint8ClampedArray(px * px * 4), at = (x: number, y: number) => y * px + x;
  const fill = (to: Float32Array | Uint8ClampedArray, [x0, x1, y0, y1]: number[], v: number[]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) to.set(v, at(x, y) * 4); };
  fill(shape, [0, px, 0, px], [0, 0, 1.9, 1]); fill(own, [0, px, 0, px], [225, 223, 216, 255]); fill(painted, [0, px, 0, px], [235, 233, 228, 255]);
  fill(shape, [54, 78, 50, 80], [0, 0, 1.3, 0]); fill(own, [54, 78, 50, 80], [77, 122, 69, 255]); // the box
  fill(painted, [45, 78, 41, 80], [14, 38, 12, 255]); fill(painted, [68, 74, 60, 70], [235, 233, 228, 255]); // the leaves, and a gap in them
  fill(painted, [10, 26, 50, 80], [20, 20, 24, 255]); // a black chair that nobody drew
  const [{ far }] = work({ trust: { b, level: 0, room, px, sheets: [{ from, shape, own, painted }] } }).answer as Told[], says = (x: number, y: number) => far[at(x, y) * 2] > 0, trust = (x: number, y: number) => far[at(x, y) * 2 + 1];
  expect(says(49, 60)).toBe(true); expect(trust(49, 60)).toBe(0); // it is no invention, and does not darken the wall behind it
  expect(says(18, 65)).toBe(false);
  expect(trust(61, 65)).toBeGreaterThan(0); expect(trust(71, 65)).toBe(0);
});
