// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { SAMPLES, type Building } from './building.ts';
import { tablesOf } from './quantities.ts';
import { workbook } from './xlsx.ts';

const demo = JSON.parse(readFileSync('public/samples/clinic-drawing/building.json', 'utf8')) as Building;
const totals = (b: Building, name: string) => { const t = tablesOf(b).find((x) => x.name === name)!; return Object.fromEntries(t.total!.flatMap((c, i) => (c && typeof c === 'object' ? [[t.head![i], c.sum]] : []))); };

test('the studio, worked out by hand', () => { // 6 by 4 m to the middle of 0.2 m walls, 2.7 m high
  const doors = 0.9 * 2.1, windows = SAMPLES[0].levels[0].openings!.filter((o) => o.kind === 'window').reduce((s, o) => s + o.width * o.height, 0);
  expect(totals(SAMPLES[0], 'Floors')).toEqual({ 'Area, m²': 24, 'Room area, m²': +(5.8 * 3.8).toFixed(3), Rooms: 1 });
  expect(totals(SAMPLES[0], 'Rooms')).toEqual({ 'Area, m²': 22.04, 'Volume, m³': +(22.04 * 2.7).toFixed(3) });
  expect(totals(SAMPLES[0], 'Wall types')).toEqual({ Walls: 4, 'Length, m': 20, 'Full area, m²': 54, 'Net area, m²': +(54 - doors - windows).toFixed(3), 'Volume, m³': expect.closeTo((54 - doors - windows) * 0.2, 2) });
  expect(totals(SAMPLES[0], 'Doors')).toEqual({ 'Area, m²': +doors.toFixed(3) });
});

test('the demo building, against numbers from its drawing generator', () => { // tools/draw_building.py: 18 by 12 m less a 6 by 4 m corner, 0.25 m outside walls, 3 m high, two floors
  expect(totals(demo, 'Floors')).toEqual({ 'Area, m²': (18 * 12 - 6 * 4) * 2, 'Room area, m²': expect.closeTo(355.8, 0), Rooms: 18 });
  const outside = tablesOf(demo).find((t) => t.name === 'Wall types')!.rows.filter((r) => r[0] === 'Outside');
  expect(outside).toEqual([['Outside', 250, 12, 120, 360, expect.any(Number), expect.any(Number)]]);
  expect(totals(demo, 'Walls')).toMatchObject(Object.fromEntries(Object.entries(totals(demo, 'Wall types')).filter(([k]) => k !== 'Walls').map(([k, v]) => [k, expect.closeTo(v as number, 1)])));
  for (const name of ['Rooms', 'Walls', 'Doors', 'Windows']) for (const r of tablesOf(demo).find((t) => t.name === name)!.rows) {
    expect([1, 2]).toContain(r.at(-4)); // every row names its page, its sheet and its place on the paper
    expect(r.at(-3)).toMatch(/^A-10[12]$/);
    expect(r.at(-2)).toBeGreaterThan(0); expect(r.at(-1)).toBeGreaterThan(0);
  }
});

test('surfaces: every room once for each side, what is assumed counted apart from what was chosen', () => {
  const of = (b: Building, name: string) => tablesOf(b).find((t) => t.name === name)!.rows as (string | number | null)[][], b: Building = { ...demo, finishes: { work: { floor: 'oak' } } };
  expect(of(demo, 'Surfaces by room')).toHaveLength(18 * 3);
  expect(totals(demo, 'Surfaces by room')['Area, m²']).toBeCloseTo(totals(demo, 'Surfaces')['Area, m²'] as number, 1);
  const floor = (x: Building) => of(x, 'Surfaces').filter((r) => r[0] === 'Floor').reduce<[number, number]>((s, r) => [s[0] + Number(r[3]), s[1] + Number(r[4])], [0, 0]);
  expect(floor(b)[0]).toBeCloseTo(floor(demo)[0], 2); // the same floor, whatever lies on it, and none of the chosen part is assumed
  const oak = of(b, 'Surfaces').find((r) => r[1] === 'Oak boards')!.map(Number);
  expect(oak[4]).toBe(0); expect(floor(demo)[1] - floor(b)[1]).toBeCloseTo(oak[3], 2);
  expect(of(b, 'Surfaces by room').filter((r) => r[3] === 'Oak boards').every((r) => r[4] === null)).toBe(true);
});

test('furniture: every piece once, in the room it stands in, a model under its own name', () => {
  const rows = (b: Building) => tablesOf(b).find((t) => t.name === 'Furniture')?.rows, clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building;
  const loose = clinic.levels.flatMap((lv) => lv.fixtures!.filter((f) => f.kind !== 'stair' && f.kind !== 'landing'));
  expect(totals(clinic, 'Furniture')).toEqual({ Count: loose.length });
  const office = rows(clinic)!.filter((r) => r[1] === '201 Open office');
  expect(office.find((r) => r[2] === 'Desk')).toEqual(['First floor', '201 Open office', 'Desk', expect.any(Number), expect.any(Number), 750, loose.filter((f) => f.kind === 'desk' && clinic.levels[1].fixtures!.includes(f) && f.at[0] < 6 && f.at[1] < 7).length]);
  const own: Building = { ...SAMPLES[0], levels: [{ ...SAMPLES[0].levels[0], fixtures: [{ kind: 'model', name: 'Kiln', file: '0'.repeat(64), h: 1.234, size: [1, 0.5], at: [3, 2] }] }] };
  expect(rows(own)).toEqual([[own.levels[0].name, expect.any(String), 'Kiln', 1000, 500, 1234, 1]]);
  expect(rows({ ...own, levels: [{ ...own.levels[0], fixtures: undefined }] })).toBeUndefined();
});

test('a name that looks like a formula stays text', () => {
  const text = new TextDecoder().decode(workbook(tablesOf({ ...SAMPLES[0], levels: [{ ...SAMPLES[0].levels[0], name: '=1+1 <x>' }] })));
  expect(text).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &#60;x&#62;</t>');
  expect(text).not.toContain('<f>1+1');
});
