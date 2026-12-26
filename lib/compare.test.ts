import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { SAMPLES, type Building, type Point } from './building';
import { changeTable, compare } from './compare';

const load = (f: string) => JSON.parse(readFileSync(`public/samples/${f}/building.json`, 'utf8')) as Building;
const [first, second] = [load('clinic-drawing'), load('clinic-drawing-2')];
const said = (a: Building, b: Building) => compare(a, b).changes.map((c) => `${b.levels[c.level].name}: ${c.text}`);
const copy = (b: Building) => structuredClone(b);

test('two walls moved and a door taken out of the drawing: those three, and nothing else', () => {
  expect(said(first, second)).toEqual([
    'GROUND FLOOR PLAN: Inside wall moved 0.60 m to the left', 'GROUND FLOOR PLAN: Door D2 removed, 1.00 m wide', 'FIRST FLOOR PLAN: Inside wall moved 0.60 m up, with door D4',
  ]);
  expect(said(second, first)).toHaveLength(3);
  expect(compare(first, first)).toEqual({ changes: [], notes: [] });
  const [sheet] = changeTable(second, compare(first, second), 'the first issue');
  expect(sheet.rows[0].slice(0, 6)).toEqual(['GROUND FLOOR PLAN', 'Moved', 'Wall', 'Inside wall moved 0.60 m to the left', 1, 'A-101']);
  expect(sheet.rows.every((r) => (r[6] as number) > 0 && (r[7] as number) > 0)).toBe(true);
});

test('the grid letters line two issues up, wherever each one starts counting', () => {
  const by = ([x, y]: Point): Point => [x + 7.2, y - 3.1], b = copy(first);
  b.grids = b.grids!.map((g) => (g.x !== undefined ? { ...g, x: g.x + 7.2 } : { ...g, y: g.y! - 3.1 }));
  for (const lv of b.levels) { lv.outline = lv.outline.map(by); lv.walls = lv.walls!.map(([a, z, ...rest]) => [by(a), by(z), ...rest]); }
  expect(compare(first, b)).toEqual({ changes: [], notes: [] });
  const bare = { ...copy(first), grids: [] };
  expect(compare(bare, first).notes[0]).toMatch(/no grid letters/);
});

test('sizes, thickness, height, new walls and floors are told in words', () => {
  const b = copy(SAMPLES[1]), lv = b.levels[0];
  lv.height = 3.3;
  lv.walls![1][2] = 0.15; // it was the building's own 0.23
  lv.walls!.push([[0, 5], [6, 5]]);
  lv.openings!.push({ wall: 6, at: 1, width: 0.9, height: 2.1, kind: 'door' });
  const window = lv.openings!.find((o) => o.kind === 'window')!;
  window.width += 0.4;
  b.levels.push({ ...copy(SAMPLES[1]).levels[0], name: 'First' });
  expect(said(SAMPLES[1], b)).toEqual([
    'Ground: Floor to ceiling: 3.00 m, now 3.30 m', 'Ground: Inside wall: 230 mm thick, now 150 mm', 'Ground: Inside wall added, 6.00 m long, with door',
    'Ground: Window: 1.50 m wide, now 1.90 m', 'First: This floor is new',
  ]);
  expect(said(b, SAMPLES[1])).toContain('Ground: First is gone');
});

test('a wall cut in two by the reader is still the same wall, and its direction does not matter', () => {
  const b = copy(first), [a, z, ...rest] = b.levels[0].walls![1], mid: Point = [(a[0] + z[0]) / 2, a[1]], n = b.levels[0].outline.length + 1;
  b.levels[0].openings = b.levels[0].openings!.map((o) => (o.wall !== n ? o : { ...o, at: 0, wall: n })); // set again below from the points
  const old = first.levels[0].openings!;
  b.levels[0].walls![1] = [mid, a, ...rest]; // turned round
  b.levels[0].walls!.push([mid, z, ...rest]);
  const half = Math.abs(mid[0] - a[0]), last = b.levels[0].outline.length + b.levels[0].walls!.length - 1;
  b.levels[0].openings = old.map((o) => (o.wall !== n ? o : o.at > half ? { ...o, wall: last, at: o.at - half } : { ...o, at: half - o.at - o.width }));
  expect(said(first, b)).toEqual([]);
});
