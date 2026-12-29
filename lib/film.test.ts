// Writes down walks through the demo clinic, and looks at every picture of them.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Building } from './building';
import { clock, RATE, shotsOf, twoOf, type Shot } from './film';
import { free, placeOf, roomAt, stands } from './walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building, place = placeOf(clinic), all = stands(clinic, place), ground = all.filter((s) => s.level === 0);
const stops = (some: typeof all) => some.map((s) => ({ views: [s], round: true }));
const turned = (a: Shot, z: Shot) => Math.abs(Math.atan2(Math.sin(z.look - a.look), Math.cos(z.look - a.look)));

test('a film of a floor goes through every room of it, on foot, through no wall, and never fast', () => {
  const film = shotsOf(place, ground[0], stops(ground), true), seen = new Set(film.map((s) => roomAt(all, s)));
  for (const s of ground) expect(seen.has(s)).toBe(true);
  for (let i = 1; i < film.length; i++) {
    const [a, z] = [film[i - 1], film[i]];
    expect(Math.hypot(z.at[0] - a.at[0], z.at[1] - a.at[1]) * RATE).toBeLessThan(1.3);
    expect(turned(a, z) * RATE).toBeLessThan(1.15);
    expect(free(place, z)).toBe(true);
  }
  expect(film.length / RATE).toBeGreaterThan(60); expect(film.length / RATE).toBeLessThan(240);
});
test('up the stairs too, and one arrives where one was sent, looking the way one was told to', () => {
  const [from, to] = [ground[0], all.find((s) => s.room.name === 'Meeting room')!], film = shotsOf(place, from, [{ views: [to], round: false }]), end = film.at(-1)!;
  expect(end.feet).toBeCloseTo(to.feet, 3); expect(Math.hypot(end.at[0] - to.at[0], end.at[1] - to.at[1])).toBeLessThan(0.02); expect(turned(end, to as unknown as Shot)).toBeLessThan(0.05);
  for (let i = 1; i < film.length; i++) expect(Math.abs(film[i].feet - film[i - 1].feet)).toBeLessThan(0.1);
});
test('who asked for less motion gets a film without any: views, one after another', () => {
  const film = shotsOf(place, ground[0], stops(ground.slice(0, 2)), true, true), moves = film.filter((s, i) => i && (s.look !== film[i - 1].look || s.at !== film[i - 1].at));
  expect(moves.length).toBe(7); // two rooms, four ways to look in each
});
test('of many places in a room, two that look opposite ways', () => {
  const at = (look: number) => ({ at: [0, 0] as [number, number], feet: 0, look });
  expect(twoOf([at(0), at(1), at(3), at(5)]).map((v) => v.look)).toEqual([0, 3]); expect(twoOf([at(2)])).toHaveLength(1);
  expect(clock(95.4)).toBe('1:35');
});
