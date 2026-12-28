import { expect, test } from 'vitest';
import { asBuilt, readCloud } from './as-built';
import { extents, type Building } from './building';
import { beside, pointsOn, solidOf, startIn, together, upright } from './capture';
import { pretendCloud } from './pretend-cloud';
import { placeOf, walk } from './walk';
import clinic from '../public/samples/clinic-drawing/building.json';

const b = clinic as unknown as Building, e = extents(b), cloud = pretendCloud(b, 0, { turn: 0.4, by: [20, -7] });
const bytes = (head: string, body: ArrayBuffer) => { const h = new TextEncoder().encode(head), all = new Uint8Array(h.length + body.byteLength); all.set(h); all.set(new Uint8Array(body), h.length); return all.buffer; };

test('a capture is stood upright at its own size, whichever way its file points up', () => {
  const plain = pretendCloud(b, 0), is = upright(plain);
  expect(Math.abs(is.size[0] - e.width)).toBeLessThan(0.6); expect(Math.abs(is.size[1] - e.depth)).toBeLessThan(0.6); // from inside, so to the inner faces
  const phone = Float64Array.from(plain), mm = plain.map((v) => v * 1000);
  for (let i = 0; i < phone.length; i += 3) [phone[i + 1], phone[i + 2]] = [plain[i + 2], -plain[i + 1]]; // y up, as a phone writes it
  for (const other of [upright(phone), upright(mm)]) other.size.forEach((v, k) => expect(v).toBeCloseTo(is.size[k], 6));
  // what is done to the points can be done to the mesh they came from
  const s = upright(phone), m = s.own;
  const here = (i: number) => [0, 1, 2].map((k) => m[4 * k] * phone[i] + m[4 * k + 1] * phone[i + 1] + m[4 * k + 2] * phone[i + 2] + m[4 * k + 3]);
  let n = 0; for (let i = 0; i < 3000; i += 3) { const p = here(i); if (p.some((v, k) => Math.abs(v - s.points[n + k]) > 1e-6)) continue; n += 3; } // those seen through a window were left out, the others stand in the same order
  expect(n).toBeGreaterThan(2000);
  expect(upright(cloud).size[0]).toBeCloseTo(is.size[0], 0); // turned in its file, it is measured along its own walls all the same
}, 30_000);

test('laid on the plan it covers the building, and one can walk in it but not through its walls', () => {
  const s = upright(cloud), { fit } = asBuilt(b, 0, s.points);
  const lie = { x: fit.x, y: fit.y, up: 0, turn: fit.turn }, solid = solidOf(s, lie), place = together(null, solid), start = startIn(solid, lie, place)!;
  expect(start.feet).toBeCloseTo(0, 1);
  const room = placeOf(b); // the same walk in the model: the captured walls stop a person where the drawn ones do
  for (const a of [0, 1, 3]) { // the fourth way leads out of a door
    const by: [number, number] = [Math.cos((a * Math.PI) / 2) * 30, Math.sin((a * Math.PI) / 2) * 30], [there, drawn] = [walk(place, start, by), walk(room, { ...start, feet: walk(room, { at: start.at, feet: 0 }, [0, 0]).feet }, by)];
    expect(Math.hypot(there.at[0] - drawn.at[0], there.at[1] - drawn.at[1])).toBeLessThan(0.3);
  }
});

test('captures stand beside the building and beside each other, and a taped length sets the size', () => {
  const s = upright(cloud), one = beside(s, e.maxX, 0, 0), two = beside(s, one.x + s.size[0] / 2, 0, 0, 2);
  expect(one.x - s.size[0] / 2).toBeCloseTo(e.maxX + 3, 6);
  expect(two.x - s.size[0]).toBeCloseTo(one.x + s.size[0] / 2 + 3, 6);
  const solid = [...solidOf(s, one), ...solidOf(s, two, 2)], xs = solid.map((q) => q.c[0]);
  xs.sort((a, z) => a - z);
  expect(xs[xs.length >> 1]).toBeGreaterThan(e.maxX + 3);
  expect(together(placeOf(b), solid).reach).toBeGreaterThan(s.size[0]);
});

test('colours are read as they are written: whole numbers, parts of one, or a splat', () => {
  const n = 2500, head = (props: string[]) => `ply\nformat binary_little_endian 1.0\nelement vertex ${n}\n${props.map((p) => `property ${p}\n`).join('')}end_header\n`;
  const body = (long: number, put: (v: DataView, i: number) => void) => { const v = new DataView(new ArrayBuffer(n * long)); for (let i = 0; i < n; i++) { v.setFloat32(i * long, i, true); put(v, i * long); } return v.buffer; };
  const xyz = ['float x', 'float y', 'float z'];
  const files = [
    bytes(head([...xyz, 'uchar red', 'uchar green', 'uchar blue']), body(15, (v, o) => [200, 100, 0].forEach((q, k) => v.setUint8(o + 12 + k, q)))),
    bytes(head([...xyz, 'float red', 'float green', 'float blue']), body(24, (v, o) => [200, 100, 0].forEach((q, k) => v.setFloat32(o + 12 + 4 * k, q / 255, true)))),
    bytes(head([...xyz, 'float f_dc_0', 'float f_dc_1', 'float f_dc_2']), body(24, (v, o) => [200, 100, 0].forEach((q, k) => v.setFloat32(o + 12 + 4 * k, (q / 255 - 0.5) / 0.28209479, true)))),
    new TextEncoder().encode(Array.from({ length: n }, (_, i) => `${i} 0 0 12 200 100 0`).join('\n')).buffer,
  ];
  for (const f of files) { const { points, colors } = readCloud(f as ArrayBuffer); expect(points.length).toBe(3 * n); expect([...colors!.slice(-3)]).toEqual([200, 100, 0]); }
  expect(readCloud(bytes(head(xyz), body(12, () => {}))).colors).toBeNull();
});

test('a surface is turned into points that lie on it, evenly', () => {
  const p = pointsOn([0, 0, 0, 4, 0, 0, 4, 3, 0, 0, 3, 0], [0, 1, 2, 0, 2, 3]), n = p.length / 3;
  expect(n).toBeGreaterThan(4700); expect(n).toBeLessThan(4900); // 12 square metres, one for every 25 square centimetres
  let left = 0, low = 0; for (let i = 0; i < p.length; i += 3) { left += +(p[i] < 2); low += +(p[i + 1] < 1.5); expect(p[i + 2]).toBe(0); }
  expect(left / n).toBeCloseTo(0.5, 1); expect(low / n).toBeCloseTo(0.5, 1);
});

test('a building captured from a drone, on a plate under its ground: one starts outside, on the grass, facing it, and walks up to its wall', () => {
  const p: number[] = [], face = (n: number, at: (a: number, b: number) => number[]) => { for (let a = 0; a < n; a++) for (let c = 0; c < n; c++) p.push(...at((a + 0.5) / n, (c + 0.5) / n)); };
  const grass = (x: number, y: number) => 0.9 + 0.005 * x + 0.004 * y; // a slight slope
  face(300, (a, c) => [30 * a - 15, 30 * c - 15, 0]); // the plate
  face(300, (a, c) => { const [x, y] = [30 * a - 15, 30 * c - 15]; return [x, y, Math.abs(x) < 5 && Math.abs(y) < 4 ? 5 : grass(x, y)]; }); // grass, and a flat roof, with nothing under it: a drone sees no floor
  for (const [x0, y0, x1, y1] of [[-5, -4, 5, -4], [5, -4, 5, 4], [5, 4, -5, 4], [-5, 4, -5, -4]]) face(120, (a, c) => [x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, 0.9 + 4.1 * c]);
  const s = upright(Float64Array.from(p)), lie = beside(s, 10, 0, 0), solid = solidOf(s, lie), place = together(null, solid), start = startIn(solid, lie, place)!;
  expect(s.high).toBeGreaterThan(2.5); // from the grass, not from the plate
  const off = [start.at[0] - lie.x, start.at[1] - lie.y];
  expect(Math.abs(off[0]) > 5 || Math.abs(off[1]) > 4).toBe(true);
  expect(Math.abs(start.feet - (lie.up + grass(off[0], off[1]) - 0.9))).toBeLessThan(0.15);
  const to = walk(place, start, [30 * Math.cos(start.look), 30 * Math.sin(start.look)]).at, gap = Math.max(Math.abs(to[0] - lie.x) - 5, Math.abs(to[1] - lie.y) - 4);
  expect(gap).toBeGreaterThan(0); expect(gap).toBeLessThan(0.6); // stopped by the wall
});
