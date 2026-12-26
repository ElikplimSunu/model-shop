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

test('a name that looks like a formula stays text', () => {
  const text = new TextDecoder().decode(workbook(tablesOf({ ...SAMPLES[0], levels: [{ ...SAMPLES[0].levels[0], name: '=1+1 <x>' }] })));
  expect(text).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &#60;x&#62;</t>');
  expect(text).not.toContain('<f>1+1');
});
