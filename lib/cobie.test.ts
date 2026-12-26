import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { SAMPLES, type Building } from './building';
import { cobie } from './cobie';
import { readCodes, startCodes } from './codes';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building;
const on = new Date('2026-12-26T06:00:00Z');
/** A sheet's rows, each by column name. */
const rows = (b: Building, sheet: string, codes = null as Parameters<typeof cobie>[1]) => { const t = cobie(b, codes, 'who@example.com', on).find((s) => s.name === sheet)!; return t.rows.map((r) => Object.fromEntries(t.head!.map((h, i) => [h, r[i]]))); };

test('the COBie sheets hold every floor, room, door and window once, and point at each other by name', () => {
  const doors = clinic.levels.flatMap((lv) => lv.openings ?? []);
  const floor = rows(clinic, 'Floor'), space = rows(clinic, 'Space'), type = rows(clinic, 'Type'), part = rows(clinic, 'Component');
  expect(floor.map((r) => [r.Name, r.Elevation])).toEqual([['Ground floor', 0], ['First floor', expect.closeTo(clinic.levels[0].height + (clinic.slab ?? 0.2), 3)]]);
  expect(space).toHaveLength(18);
  expect(part).toHaveLength(doors.length);
  for (const list of [floor, space, type, part]) expect(new Set(list.map((r) => String(r.Name).toLowerCase())).size).toBe(list.length); // a name is COBie's key
  for (const r of space) expect(floor.map((f) => f.Name)).toContain(r.FloorName);
  for (const r of part) {
    expect(type.map((t) => t.Name)).toContain(r.TypeName);
    for (const s of String(r.Space).split(',')) expect(space.map((x) => x.Name)).toContain(s); // each door and window of the clinic is on a room
  }
  const inside = part.filter((r) => String(r.Description).includes('between two rooms'));
  expect(inside.length).toBeGreaterThan(8); // inside doors join two rooms
  expect(inside.every((r) => String(r.Name).startsWith('Door') && String(r.Space).split(',').length === 2)).toBe(true);
  for (const t of cobie(clinic, null, '', on)) for (const r of t.rows) { expect(r).toHaveLength(t.head!.length); expect(r).not.toContain(null); } // no column is left empty
  expect(rows(clinic, 'Contact')[0]).toMatchObject({ Email: 'who@example.com', CreatedOn: '2026-12-26T06:00:00' });
});

test('names that repeat or hold a comma are made names COBie can use', () => {
  const two = { ...SAMPLES[2], levels: SAMPLES[2].levels.map((lv) => ({ ...lv, name: 'Floor, east' })) };
  expect(rows(two, 'Floor').map((r) => r.Name)).toEqual(['Floor east', 'Floor east 2']);
  const all = rows(two, 'Space').map((r) => String(r.Name));
  expect(new Set(all).size).toBe(all.length);
  expect(all.some((n) => n.includes(','))).toBe(false);
});

test('the codes a person picked are in the Category column, a room by its own name first', () => {
  const codes = { ...startCodes('uniclass'), room: 'SL_90_20', rooms: { Corridor: 'SL_90_10', Kitchen: 'MINE-1' } };
  const space = rows(clinic, 'Space', codes), of = (n: string) => space.find((r) => r.Description === n)!.Category;
  expect([of('Corridor'), of('Kitchen'), of('Manager')]).toEqual(['SL_90_10 : Circulation spaces', 'MINE-1', 'SL_90_20 : Common spaces']);
  expect(new Set(rows(clinic, 'Type', codes).map((r) => r.Category))).toEqual(new Set(['EF_25_30_25 : Doors', 'EF_25_30_97 : Windows']));
  expect(rows(clinic, 'Space').every((r) => r.Category === 'n/a')).toBe(true);
});

test('codes from storage or a request are kept to what codes are', () => {
  expect(readCodes(null)).toBeNull();
  expect(readCodes({ system: 'constructor' })).toBeNull();
  expect(readCodes({ system: 'uniclass', door: ` A\n${'x'.repeat(99)}`, wall: 1, rooms: { a: 5, b: 'B1' }, extra: 1 })).toEqual({ system: 'uniclass', outside: '', inside: '', door: `A${'x'.repeat(59)}`, window: '', floor: '', roof: '', room: '', rooms: { b: 'B1' } });
});
