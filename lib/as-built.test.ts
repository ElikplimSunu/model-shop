import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { asBuilt, readPoints, takeOver, type AsBuilt } from './as-built';
import { SAMPLES, wallsOf, type Building } from './building';
import { addWall, moveWall, remove } from './edit';
import { pretendCloud } from './pretend-cloud';

const load = (f: string) => JSON.parse(readFileSync(`public/samples/${f}/building.json`, 'utf8')) as Building;
const drawn = load('clinic-drawing'), built = load('clinic-drawing-2'); // in the second, one wall on each floor stands elsewhere
const said = (r: AsBuilt) => r.found.map((f) => f.text), few = { rays: 12_000 };
const push = (b: Building, i: number, x: number, y: number) => { const w = wallsOf(b.levels[0])[i]; return moveWall(b, { level: 0, kind: 'wall', i }, [w.from[0] + x, w.from[1] + y], [w.to[0] + x, w.to[1] + y]); };

test('a scan of the clinic with two walls moved: those two, on the floors they are on, and nothing else', () => {
  const lies = { ...few, turn: 2.2, by: [40, -13] as [number, number], noise: 0.012 }; // a scanner starts counting anywhere, facing any way
  const ground = asBuilt(drawn, 0, pretendCloud(built, 0, lies)), first = asBuilt(drawn, 1, pretendCloud(built, 1, { ...lies, yUp: true }));
  expect(said(ground)).toEqual(['Inside wall stands 0.60 m to the left from where it was drawn']);
  expect(said(first)).toEqual(['Inside wall stands 0.60 m up from where it was drawn']);
  expect(said(asBuilt(takeOver(drawn, ground.found[0]), 0, pretendCloud(built, 0, lies)))).toEqual([]); // taken into the model, it no longer differs
}, 60_000);

test('built as drawn: no wall is called out', () => {
  for (const level of [0, 1]) { const r = asBuilt(drawn, level, pretendCloud(drawn, level)); expect(said(r)).toEqual([]); expect(r.checked).toBe(r.seen); }
}, 60_000);

test('a few centimetres, a wall that is missing and one that nobody drew', () => {
  const b = SAMPLES[1], wall = wallsOf(b.levels[0]).findIndex((w) => !w.exterior);
  for (const [cm, n] of [[3, 0], [6, 1], [12, 1]]) {
    const r = asBuilt(b, 0, pretendCloud(push(b, wall, cm / 100, 0), 0, few));
    expect(said(r)).toEqual(n ? [`Inside wall stands 0.${String(cm).padStart(2, '0')} m to the right from where it was drawn`] : []);
  }
  const gone = asBuilt(b, 0, pretendCloud(remove(b, { level: 0, kind: 'wall', i: wall + 1 }), 0, few));
  expect(said(gone)).toEqual(['Inside wall is not there, 6.00 m long: the scan saw floor in its place']);
  expect(wallsOf(takeOver(b, gone.found[0]).levels[0])).toHaveLength(wallsOf(b.levels[0]).length - 1);
  const extra = asBuilt(b, 0, pretendCloud(addWall(b, 0, [2, 0], [2, 8], 0.12), 0, few));
  expect(extra.found.map((f) => f.what)).toEqual(['added']);
  expect(extra.found[0].now!.t).toBeCloseTo(0.12, 1);
  expect(extra.found[0].now!.from[0]).toBeCloseTo(2, 1);
}, 60_000);

test('a scan of a few rooms of a long floor finds its own place there, and only what is drawn round it is compared', () => {
  const ends = [0, 4.1, 9.3, 12.8, 18.9, 23.2, 28.4, 31.7, 38.3, 42.1, 47.2, 50.9, 55.6, 60], names = ends.slice(1).map((_, i) => `Room ${i + 1}`);
  const long: Building = { name: 'Long', wallThickness: 0.3, levels: [{ name: 'Ground', height: 3, outline: [[0, 0], [60, 0], [60, 8], [0, 8]], walls: [[[0, 5], [60, 5], 0.15], ...ends.slice(1, -1).map((x): [[number, number], [number, number], number] => [[x, 0], [x, 5], 0.1])], rooms: names.map((name, i) => ({ name, at: [(ends[i] + ends[i + 1]) / 2, 2] })) }] };
  const wall = wallsOf(long.levels[0]).findIndex((w) => w.from[0] === 42.1), r = asBuilt(long, 0, pretendCloud(push(long, wall, 0.3, 0), 0, { ...few, from: ['Room 8', 'Room 9', 'Room 10'], turn: 1, by: [7, -80] }));
  expect(said(r)).toEqual(['Inside wall stands 0.30 m to the right from where it was drawn']);
  expect(r.seen).toBeLessThan(10);
  expect(r.notes.join()).toMatch(/of a part of this floor. The \d+ walls beyond it were not compared/);
  const x = r.dots.map((p) => p[0]); expect(Math.min(...x)).toBeCloseTo(31.75, 1); expect(Math.max(...x)).toBeCloseTo(47.15, 1);
}, 60_000);

test('a wall seen from one side only: where the floor was seen says which face it is', () => {
  const wall = wallsOf(drawn.levels[0]).findIndex((w) => !w.exterior && Math.abs(w.from[1] - 4.4) < 0.01), from = ['Waiting room', 'Corridor'];
  for (const [by, words] of [[0.11, '0.11 m up'], [-0.11, '0.11 m down']] as const) expect(said(asBuilt(drawn, 0, pretendCloud(push(drawn, wall, 0, by), 0, { rays: 200_000, from })))).toEqual([`Inside wall stands ${words} from where it was drawn`]);
}, 60_000);

test('a scan of something else is refused, not forced to fit', () => {
  expect(() => asBuilt(drawn, 0, pretendCloud(SAMPLES[1], 0, { ...few, by: [3, 3] }))).toThrow(/does not fit this floor/);
}, 60_000);

test('the files scanners and phones write', () => {
  const p = pretendCloud(SAMPLES[0], 0, { rays: 3000 }), n = p.length / 3, at = (i: number) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
  const enc = (s: string) => new TextEncoder().encode(s), buffer = (...parts: Uint8Array[]) => { const all = new Uint8Array(parts.reduce((s, x) => s + x.length, 0)); parts.reduce((s, x) => { all.set(x, s); return s + x.length; }, 0); return all.buffer; };
  const lines = Array.from({ length: n }, (_, i) => at(i).join(' ')).join('\n');
  expect(readPoints(buffer(enc(lines)))).toEqual(p);
  expect(readPoints(buffer(enc(`X,Y,Z\n${lines.replaceAll(' ', ',')}`)))).toEqual(p);
  expect(readPoints(buffer(enc(`${n}\n${lines.replaceAll('\n', ' 12 255 0 0\n')}`)))).toEqual(p);
  expect(readPoints(buffer(enc(`ply\nformat ascii 1.0\ncomment made up\nelement vertex ${n}\nproperty float x\nproperty float y\nproperty float z\nend_header\n${lines}\n`)))).toEqual(p);
  for (const [kind, little] of [['binary_little_endian', true], ['binary_big_endian', false]] as const) {
    const body = new DataView(new ArrayBuffer(n * 25));
    for (let i = 0; i < n; i++) { body.setUint8(i * 25, 200); at(i).forEach((v, k) => body.setFloat64(i * 25 + 1 + 8 * k, v, little)); }
    const head = enc(`ply\nformat ${kind} 1.0\nelement vertex ${n}\nproperty uchar red\nproperty double x\nproperty double y\nproperty double z\nelement face 0\nproperty list uchar int vertex_indices\nend_header\n`);
    expect(readPoints(buffer(head, new Uint8Array(body.buffer)))).toEqual(p);
    expect(() => readPoints(buffer(head, new Uint8Array(body.buffer, 0, 1000)))).toThrow(/ends before its last point/);
  }
  expect(() => readPoints(buffer(enc('ASTM-E57\0\0')))).toThrow(/cannot be opened here/);
  expect(() => readPoints(buffer(enc('1 2 3\n4 5 6\n')))).toThrow(/too few points/);
});
