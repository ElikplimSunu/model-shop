// Rooms that only have a name and a size find their places. No browser needed.
import { expect, it } from 'vitest';
import { problems } from './building';
import { drawn, type Plan } from './drawn';
import { wayTo } from './find';
import { roomsOf } from './rooms';
import { placeOf, stands } from './walk';

type Rooms = Plan['floors'][number]['rooms'];
const R = (name: string, width: number, depth: number) => ({ name, width, depth });
const make = (...floors: Plan['floors']) => drawn({ name: 'Plan', floors });
const areas = (r: ReturnType<typeof drawn>, level = 0) => Object.fromEntries(roomsOf(r.b!, r.b!.levels[level]).map((x) => [x.name, +x.area.toFixed(1)]));
const reached = (r: ReturnType<typeof drawn>) => { const place = placeOf(r.b!), all = stands(r.b!, place); return all.every((s) => s === all[0] || wayTo(place, all[0], [s])); };

it('lays a flat out on both sides of a hall, which it adds, with rooms that open into each other side by side', () => {
  const r = make({ rooms: [R('Living room', 5, 4), R('Bedroom 1', 4, 3.5), R('Kitchen', 3, 4), R('Bathroom', 2, 2), R('Bedroom 2', 3, 3.5)], doors: [{ from: 'Kitchen', to: 'Living room', open: true }] });
  expect(r.issues).toEqual([]);
  expect(areas(r)).toMatchObject({ 'Living room': 20, 'Bedroom 1': 14, 'Bedroom 2': 10.5 });
  expect(r.notes[0]).toBe('Added to lead to the other rooms: a hall.');
  expect(r.notes.join(' ')).toMatch(/have other sizes: .*Bathroom/); // 2 by 2 m is no room in a row 3.5 m deep
  expect(r.notes.join(' ')).not.toMatch(/No door|No way/);
  expect(r.b!.levels[0].openings!.filter((o) => o.kind === 'door' && !o.door)).toHaveLength(1);
  expect(reached(r)).toBe(true);
});

it('needs no hall for a room or three, and keeps to the places that were given', () => {
  const r = make({ rooms: [R('Bedroom', 3, 4), R('Bathroom', 2, 4), R('Living room', 5, 4)] });
  expect(areas(r)).toEqual({ Bedroom: 12, 'Living room': 20, Bathroom: 8 });
  expect(roomsOf(r.b!, r.b!.levels[0]).sort((p, q) => p.at[0] - q.at[0])[1].name).toBe('Living room'); // between the other two
  expect(make({ rooms: [{ ...R('One', 3, 4), x: 0, y: 0 }, R('Two', 2, 4)] })).toMatchObject({ issues: [], notes: expect.arrayContaining(['Only some of the rooms came with a place. So all were laid out on both sides of a hall.']) });
});

it('counts the rooms that were asked for, and says which are missing', () => {
  const rooms = [R('Bedroom', 4, 4), R('Kitchen', 3, 3), R('Living room', 5, 4), R('Shower', 2, 2)], ask = (asked: string, more: Rooms = []) => drawn({ asked, name: 'Flat', floors: [{ rooms: [...rooms, ...more] }] }).issues;
  expect(ask('A flat with two bedrooms, a kitchen and 1 bathroom')).toEqual(['They asked for two bedrooms, and there is 1. Send all of it again, each room an entry of its own.']);
  expect(ask('A flat with two bedrooms, a kitchen and 1 bathroom', [R('Main bedroom', 4, 4)])).toEqual([]);
  expect(ask('A small office for six people, with 3 meeting rooms')).toEqual(['They asked for 3 meeting rooms, and there is none. Send all of it again, each room an entry of its own.']);
  expect(ask('Make the two-storey house a one bedroom flat with four desks')).toEqual([]);
});

it('lays a house out again when its upper floor would hang in the air', () => { // what a small model sent, word for word
  const at = (name: string, width: number, depth: number, x: number, y: number) => ({ name, width, depth, x, y });
  const down = [at('Living room', 5.5, 5.5, 0, 0), at('Kitchen', 4, 3, 5.5, 0), at('Toilet', 2.5, 2, 5.5, 3)], up = [at('Bedroom 1', 4, 4, 0, 6), at('Bedroom 2', 4, 4, 4, 6), at('Bedroom 3', 4, 4, 8, 6), at('Bathroom', 3.5, 3.5, 4, 10)];
  const { b, issues, notes } = drawn({ name: 'House', floors: [{ rooms: down }, { rooms: up }] });
  expect(issues).toEqual([]);
  expect(notes.join(' ')).toMatch(/Floor 2 was put beside the floor under it, not on it/);
  expect(b!.levels.map((lv) => lv.rooms!.map((r) => r.name).filter((n) => /hall|landing/i.test(n)))).toEqual([['Hall'], ['Landing']]);
  expect(b!.levels[0].fixtures!.filter((f) => f.kind === 'stair')).toHaveLength(1);
  expect(drawn({ name: 'House', floors: [{ rooms: down }, { rooms: [at('Bedroom', 5.5, 4, 0, 0)] }] }).notes.join(' ')).not.toMatch(/beside/);
});

it('opens the kitchen to the living room when that was said, sent along or not', () => {
  const rooms = [R('Bedroom', 4, 4), R('Kitchen', 3, 4), R('Bathroom', 2, 2), R('Living room', 5, 4)], wide = (asked?: string, doors?: Plan['floors'][0]['doors']) => drawn({ asked, name: 'Flat', floors: [{ rooms, doors }] }).b!.levels[0].openings!.filter((o) => o.kind === 'door' && o.width > 1.5).length;
  expect(wide()).toBe(0);
  for (const asked of ['a kitchen open to the living room', 'The kitchen opens into the living room', 'A living room that is open to a kitchen']) expect(wide(asked), asked).toBe(1);
  expect(wide('a kitchen open to the living room', [{ from: 'living room', to: 'Kitchen', open: true }])).toBe(1);
  expect(wide('a kitchen open to the garden, and open to ideas')).toBe(0);
});

it('puts one floor on the other, with the stairs in the hall', () => {
  const r = drawn({ name: 'House', roof: 'gable', floors: [
    { rooms: [R('Living room', 5, 5), R('Kitchen', 4, 4), R('Toilet', 1.5, 2), R('Study', 3, 3), R('Stairs', 1, 3)] },
    { rooms: [R('Main bedroom', 4.5, 4), R('Bedroom', 3.5, 3.5), R('Bedroom', 3, 3.5), R('Bathroom', 2.5, 2.5), R('Stairs', 1, 3)] },
  ] });
  expect(r.issues).toEqual([]);
  expect(r.b!.levels[0].fixtures!.filter((f) => f.kind === 'stair')).toHaveLength(1);
  expect(Object.keys(areas(r, 1)).sort()).toEqual(['Bathroom', 'Bedroom 1', 'Bedroom 2', 'Landing', 'Main bedroom']);
  expect(r.notes.join(' ')).not.toMatch(/No stairs|No way/);
  expect(r.b!.roof).toBeDefined();
  expect(reached(r)).toBe(true);
});

it('finds a place for any rooms that somebody may name', () => {
  let seed = 11;
  const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647, names = ['Office', 'Bedroom', 'Kitchen', 'Bathroom', 'Store', 'Living room', 'Meeting room', 'Studio', 'Dining room', 'Toilet', 'Reception'];
  for (let n = 0; n < 24; n++) {
    const some = (): Rooms => Array.from({ length: 1 + Math.floor(dice() * 11) }, () => R(names[Math.floor(dice() * names.length)], +(1.5 + dice() * 5).toFixed(1), +(1.5 + dice() * 4).toFixed(1)));
    const floors = n % 3 ? [{ rooms: some() }] : [{ rooms: some() }, { rooms: some() }], r = drawn({ name: `Plan ${n}`, floors }), said = JSON.stringify(floors);
    expect(r.issues, said).toEqual([]);
    expect(problems(r.b!), said).toEqual([]);
    expect(r.notes.join(' '), said).not.toMatch(/No way into/);
    floors.forEach(({ rooms }, k) => { const got = roomsOf(r.b!, r.b!.levels[k]), want = rooms.reduce((s, x) => s + x.width * x.depth, 0), has = got.filter((x) => x.name !== 'Hall' && x.name !== 'Landing').reduce((s, x) => s + x.area, 0);
      expect(got.length, said).toBeGreaterThanOrEqual(rooms.length);
      expect(has / want, said).toBeGreaterThan(0.9); });
    if (!r.notes.some((x) => x.startsWith('No stairs'))) expect(reached(r), said).toBe(true);
  }
}, 30_000);
