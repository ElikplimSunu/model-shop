import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { expect, test } from 'vitest';
import { GOOD } from './look';
import { stampOf } from './imagine';
import { placeOf, stands } from './walk';

// The rooms of the demo clinic that come painted: each must still be a room of the clinic as it is, or it is never shown.
const DIR = 'public/samples/clinic-look', { rooms } = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as { rooms: { stamp: string; room: string; sheets: { picture: string; kept: number; from: { at: number[] } }[] }[] };
test('every painted room that comes with the app belongs to the clinic, passed the check, and has its pictures', () => {
  const b = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')), all = stands(b, placeOf(b)), stamps = new Map(all.map((s) => [stampOf(b, s.level, s.room), `${s.room.number} ${s.room.name}`]));
  expect(rooms).toHaveLength(all.length);
  for (const r of rooms) { expect(stamps.get(r.stamp), r.room).toBe(r.room); expect(r.sheets.length).toBeGreaterThan(0); for (const s of r.sheets) { expect(s.kept).toBeGreaterThanOrEqual(GOOD); expect(existsSync(`${DIR}/${s.picture}`), s.picture).toBe(true); } }
  const files = readdirSync(DIR);
  expect(files.length).toBe(1 + rooms.reduce((n, r) => n + r.sheets.length, 0));
  expect(files.reduce((n, f) => n + statSync(`${DIR}/${f}`).size, 0)).toBeLessThan(8e6);
});
