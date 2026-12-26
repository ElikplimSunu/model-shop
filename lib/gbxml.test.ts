// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { area, SAMPLES, wallsOf, type Building } from './building.ts';
import { energyOf, facing, toGbXml, type Surface } from './gbxml.ts';

const load = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Building;
const drawn = load('public/samples/clinic-drawing/building.json');
const [studio, bungalow, house] = SAMPLES;
type P3 = Surface['points'][number];
/** A loop's area as an arrow, and what it adds to the volume of a closed room. */
const face = (p: P3[]) => { const n = facing(p); return { n, v: (n[0] * p[0][0] + n[1] * p[0][1] + n[2] * p[0][2]) / 3 }; };
const ringed: Building = { ...bungalow, levels: [{ ...bungalow.levels[0], openings: [], rooms: [], walls: [[[4, 3], [8, 3], 0.1], [[8, 3], [8, 5], 0.1], [[8, 5], [4, 5], 0.1], [[4, 5], [4, 3], 0.1]] }] };
const deep: Building = { ...house, base: -5.8, levels: [{ ...house.levels[0], name: 'Basement', openings: [] }, ...house.levels] };
const stepped: Building = { ...house, levels: [house.levels[0], { ...house.levels[1], outline: [[0, 0], [6, 0], [6, 9], [0, 9]], walls: [], rooms: [], openings: [] }] }; // the upper floor stands back on one side and hangs over on another

test.each([studio, bungalow, house, load('public/samples/clinic.json'), drawn, ringed, deep, stepped].map((b, i) => [`${i} ${b.name}`, b] as const))('%s: every room is closed, faces outward, and together they are the whole building', (_, b) => {
  const { spaces, surfaces, doubts } = energyOf(b);
  expect(doubts).toEqual([]);
  for (const s of spaces) {
    const own = surfaces.flatMap((f) => f.rooms.map((r, k) => (r === s.id ? face(k ? [...f.points].reverse() : f.points) : null)).filter((x) => x !== null));
    expect(Math.hypot(...[0, 1, 2].map((m) => own.reduce((t, f) => t + f.n[m], 0)))).toBeLessThan(0.01); // closed
    expect(Math.abs(own.reduce((t, f) => t + f.v, 0) - s.area * s.height)).toBeLessThan(0.02); // and turned outward: inside out it would be negative
  }
  b.levels.forEach((lv, i) => expect(spaces.filter((s) => s.level === i).reduce((t, s) => t + s.area, 0)).toBeCloseTo(area(lv.outline), 2));
  // every door and window once, whole, and on its own wall's side of the building
  const want = b.levels.flatMap((lv) => (lv.openings ?? []).map((o) => o.width * o.height * (wallsOf(lv)[o.wall].exterior ? 1 : 1000))).reduce((t, v) => t + v, 0);
  const got = surfaces.flatMap((s) => s.holes.map((h) => Math.hypot(...face(h.points).n) * (s.rooms.length === 1 ? 1 : 1000))).reduce((t, v) => t + v, 0);
  expect(got).toBeCloseTo(want, 1);
  for (const s of surfaces) for (const h of s.holes) expect(face(h.points).n.reduce((t, v, m) => t + v * face(s.points).n[m], 0)).toBeGreaterThan(0);
});

test('a basement has the ground round it, a floor that stands back leaves a roof, one that hangs over meets the air', () => {
  const kinds = (b: Building) => new Set(energyOf(b).surfaces.map((s) => s.type));
  expect([...kinds(deep)]).toEqual(expect.arrayContaining(['UndergroundWall', 'UndergroundSlab', 'InteriorFloor', 'Roof']));
  expect(kinds(deep)).not.toContain('SlabOnGrade');
  const up = energyOf(stepped).surfaces, size = (t: string) => up.filter((s) => s.type === t).reduce((n, s) => n + Math.hypot(...face(s.points).n), 0);
  expect([size('InteriorFloor'), size('ExposedFloor'), size('Roof')].map((v) => +v.toFixed(2))).toEqual([42, 12, 63 - 42 + 54]);
});

test('a wall that ends inside a room is no side of it, and its door is reported', () => {
  const b: Building = { ...studio, levels: [{ ...studio.levels[0], walls: [[[3, 0], [3, 2.5], 0.1]], openings: [{ wall: 4, at: 0.5, width: 0.9, height: 2.1, kind: 'door' }] }] };
  expect(energyOf(b).spaces).toHaveLength(1);
  expect(energyOf(b).doubts).toEqual(['Ground: 1 door or window is left out or cut short, in walls that end inside a room or stand in no room\'s side']);
});

test('the file turns with north and never claims a material', () => {
  const first = (b: Building) => toGbXml(b).match(/<Surface id="surface-1"[^]*?<\/PolyLoop>/)![0].match(/<Coordinate>([^<]*)/g)!.map((c) => Number(c.slice(12)));
  const [x, y, z] = first(studio), [tx, ty, tz] = first({ ...studio, north: 90 }); // north to the right: what was right is now up
  expect([tx, ty, tz]).toEqual([y === 0 ? 0 : -y, x, z]);
  expect(toGbXml({ ...studio, name: 'A & <b>' })).toContain('<Name>A &#38; &#60;b&#62;</Name>');
  expect(toGbXml(studio)).not.toMatch(/U-value|R-value|Layer|Material /);
});
