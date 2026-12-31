import { expect, test } from 'vitest';
import { partsOf, tallOf, type Fixture } from './building';
import { CATALOG } from './furnish';
import { doorOf, shapeOf } from './shapes';

const all = CATALOG.map(({ kind, size }): Fixture => ({ kind, size, at: [0, 0] })), of = (f: Fixture) => shapeOf(f)!.flatMap((s) => s.position), side = (p: number[], c: number) => p.filter((_, i) => i % 3 === c);
test('everything one can put into a room has a shape of its own', () => { for (const f of all) expect(shapeOf(f), f.kind).not.toBeNull(); });
test.each(all.map((f) => [f.kind, f] as const))('a %s fills the place that it is counted with, and no more', (kind, f) => {
  const p = of(f), [w, d] = f.size, x = side(p, 0), y = side(p, 1), z = side(p, 2), tap = /sink|basin/.test(kind) ? 0.23 : 0;
  expect(p.every(Number.isFinite)).toBe(true);
  for (const [v, half] of [[x, w / 2], [z, d / 2]] as const) { expect(Math.max(...v.map(Math.abs))).toBeLessThan(half + 0.001); expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(half * 2 * 0.93); }
  expect(Math.min(...y)).toBeGreaterThan(-0.001); expect(Math.min(...y)).toBeLessThan(0.01);
  expect(Math.max(...y)).toBeLessThan(tallOf(f) + tap + 0.001); expect(Math.max(...y)).toBeGreaterThan(tallOf(f) - 0.04);
  expect(new Set(shapeOf(f)!.map((s) => s.mat)).size).toBeGreaterThan(/shelves|fridge/.test(kind) ? 0 : 1);
});
test('its surfaces look outwards, and are round where they are round', () => {
  for (const f of all) for (const s of shapeOf(f)!) for (let i = 0; i < s.index.length; i += 3) {
    const three = s.index.slice(i, i + 3), [a, b, c] = three.map((k) => s.position.slice(k * 3, k * 3 + 3)), n = [0, 1, 2].map((k) => (b[(k + 1) % 3] - a[(k + 1) % 3]) * (c[(k + 2) % 3] - a[(k + 2) % 3]) - (b[(k + 2) % 3] - a[(k + 2) % 3]) * (c[(k + 1) % 3] - a[(k + 1) % 3])), L = Math.hypot(...n);
    for (const k of three) { const m = s.normal.slice(k * 3, k * 3 + 3); expect(Math.hypot(...m)).toBeCloseTo(1, 3); expect((m[0] * n[0] + m[1] * n[1] + m[2] * n[2]) / L).toBeGreaterThan(0.5); }
  }
});
test('the back of a chair is where its box says, a thing on a desk stands on the desk, and no two sides of one body share a number', () => {
  const chair: Fixture = { kind: 'chair', size: [0.5, 0.5], at: [0, 0] }, p = of(chair), high = p.flatMap((v, i) => (i % 3 === 1 && v > 0.7 ? [p[i + 1]] : []));
  expect(Math.max(...high)).toBeLessThan(0); expect(partsOf(chair).at(-1)![2]).toBeGreaterThan(0); // the back of the plan is away from who looks at the front
  const plant: Fixture = { kind: 'planter', size: [0.3, 0.3], at: [0, 0], up: 0.75 }; expect(Math.min(...side(of(plant), 1))).toBeCloseTo(0.75, 3);
  for (const s of shapeOf({ kind: 'sofa', size: [2, 0.9], at: [0, 0] })!) { const ways = new Map<number, string>(); for (let i = 0; i < s.side.length; i += 4) if (s.side[i + 3] > 0) { const way = s.side.slice(i, i + 3).join(); expect(ways.get(s.side[i + 3]) ?? way).toBe(way); ways.set(s.side[i + 3], way); } }
});
test('a corner that several triangles share is there once, so that a room full of chairs is quick to draw', () => {
  for (const f of all) for (const s of shapeOf(f)!) { expect(Math.max(...s.index)).toBe(s.position.length / 3 - 1); expect([s.normal.length, s.side.length * 0.75]).toEqual([s.position.length, s.position.length]); }
  const chair = shapeOf(all.find((f) => f.kind === 'chair')!)!; expect(chair.reduce((n, s) => n + s.position.length / 3, 0)).toBeLessThan(0.5 * chair.reduce((n, s) => n + s.index.length, 0));
});
test('what is only a box stays one, and a door has a handle on both sides', () => {
  for (const kind of ['stair', 'landing', 'model', 'constructor']) expect(shapeOf({ kind, size: [1, 1], at: [0, 0] })).toBeNull();
  const steel = doorOf(0.9, 2.1, 0.04).find((s) => s.mat === 'steel')!, z = side(steel.position, 2); expect(Math.min(...z)).toBeCloseTo(-0.079, 2); expect(Math.max(...z)).toBeCloseTo(0.079, 2);
});
