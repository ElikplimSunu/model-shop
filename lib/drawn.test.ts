// Rooms in words make a building that stands, has the sizes that were asked for, and can be walked through. No browser needed.
import { expect, it } from 'vitest';
import { problems, type Building } from './building';
import { drawn, drawnFor, goingTo, type Asked, type Plan } from './drawn';
import { inventory } from './furnish';
import { wayTo } from './find';
import { roomsOf } from './rooms';
import { placeOf, stands } from './walk';

const R = (name: string, x: number, y: number, width: number, depth: number, windows?: number): Asked => ({ name, x, y, width, depth, ...(windows !== undefined && { windows }) });
const flat: Plan = { name: 'Flat', floors: [{ rooms: [R('Living room', 0, 0, 5, 4), R('Kitchen', 5, 0, 3, 4), R('Hall', 0, 4, 8, 1.5), R('Bedroom', 0, 5.5, 4, 3.5), R('Bathroom', 4, 5.5, 2, 3.5), R('Bedroom', 6, 5.5, 2, 3.5)] }] };
const house: Plan = { name: 'House', roof: 'gable', floors: [
  { rooms: [R('Living room', 0, 0, 5, 7), R('Hall', 5, 0, 2.2, 7), R('Kitchen', 7.2, 0, 4, 4), R('Toilet', 7.2, 4, 1.6, 3), R('Store', 8.8, 4, 2.4, 3)], doors: [{ from: 'Hall', to: 'outside' }, { from: 'Living room', to: 'Hall' }] },
  { rooms: [R('Bedroom 1', 0, 0, 5, 7), R('Landing', 5, 0, 2.2, 7), R('Bedroom 2', 7.2, 0, 4, 4), R('Bathroom', 7.2, 4, 4, 3)] },
] };
const sizes = (b: Building, level = 0) => Object.fromEntries(roomsOf(b, b.levels[level]).map((r) => { const [w, d] = [0, 1].map((k) => { const v = r.outline.map((p) => p[k]); return +(Math.max(...v) - Math.min(...v)).toFixed(2); }); return [r.name, [w, d]]; }));
/** The rooms that nobody can walk to from the first one. */
const cutOff = (b: Building) => { const place = placeOf(b), all = stands(b, place); return all.filter((s) => s !== all[0] && !wayTo(place, all[0], [s])).map((s) => s.room.name); };

it('makes rooms of the sizes that were asked for, with walls between them, a way into each and a window in those that have an outside wall', () => {
  const { b, issues, notes } = drawn(flat);
  expect(issues).toEqual([]);
  expect(problems(b!)).toEqual([]);
  expect(sizes(b!)).toEqual({ 'Living room': [5, 4], Kitchen: [3.12, 4], Hall: [8.24, 1.5], 'Bedroom 1': [4, 3.5], Bathroom: [2, 3.5], 'Bedroom 2': [2, 3.5] }); // three rooms and two walls cannot be as wide as two rooms and one wall: the kitchen takes it
  const open = b!.levels[0].openings!;
  expect(open.filter((o) => o.kind === 'door')).toHaveLength(6);
  expect(open.filter((o) => o.kind === 'window')).toHaveLength(5); // none in the hall
  expect(cutOff(b!)).toEqual([]);
  expect(notes.join(' ')).toMatch(/Front door: assumed in Hall.*Hall to Kitchen.*5 windows assumed.*furniture is a suggestion/);
  expect(inventory(b!).map((t) => t.name)).toEqual(expect.arrayContaining(['Bed', 'Single bed', 'Toilet', 'Worktop', 'Sofa']));
  expect(drawn({ ...flat, empty: true }).b!.levels[0].fixtures).toBeUndefined();
});

it('stands one floor on the other, with stairs between them that can be walked up, under a roof', () => {
  const { b, issues, notes } = drawn(house);
  expect(issues).toEqual([]);
  expect(b!.roof).toMatchObject({ along: 'x', overhang: 0.4 });
  expect(b!.levels[0].outline).toEqual(b!.levels[1].outline);
  expect(b!.levels[0].fixtures!.filter((f) => f.kind === 'stair')).toHaveLength(1);
  expect(cutOff(b!)).toEqual([]);
  expect(notes.join(' ')).not.toMatch(/Front door|No stairs/);
  expect(notes).toContain('Doors assumed: Hall to Kitchen; Hall to Toilet; Kitchen to Store.');
  const small = drawn({ name: 'Narrow', floors: [{ rooms: [R('Room', 0, 0, 4, 4)] }, { rooms: [R('Loft', 0, 0, 4, 4)] }] });
  expect(small.notes.join(' ')).toMatch(/No stairs from Ground floor to Floor 2: give both a room called Stairs/);
});

it('does what was said about doors and windows, and says what could not be done', () => {
  const { b, notes } = drawn({ name: 'Flat', floors: [{ rooms: [R('Living room', 0, 0, 5, 4, 3), R('Kitchen', 5, 0, 3, 4, 0), R('Bath', 5, 4, 3, 2), R('Study', 0, 4, 5, 2, 9)],
    doors: [{ from: 'living', to: 'Kitchen', open: true }, { from: 'outside', to: 'Living room' }, { from: 'Living room', to: 'Bath' }, { from: 'Study', to: 'Cellar' }] }] });
  const lv = b!.levels[0], ways = lv.openings!.filter((o) => o.kind === 'door');
  expect(ways.filter((o) => !o.door)).toEqual([expect.objectContaining({ width: 3, height: 2.4 })]);
  expect(ways.filter((o) => o.width === 1)).toHaveLength(1);
  expect(cutOff(b!)).toEqual([]);
  expect(notes).toContain('No door between Living room and Bath: they share no wall.');
  expect(notes).toContain('No door between Study and Cellar: there is no room called Cellar.');
  expect(notes.join(' ')).toMatch(/Study has room for \d of its 9 windows/);
  expect(notes.join(' ')).not.toMatch(/Front door/);
});

it('takes sizes that are a wall off, and refuses rooms that cannot be', () => {
  expect(sizes(drawn({ name: 'Two', floors: [{ rooms: [R('One', 0, 0, 4, 3), R('Two', 4.15, 0.1, 3, 3)] }] }).b!)).toEqual({ One: [4, 3], Two: [3.15, 3] }); // someone who left room for the wall
  const why = (...rooms: Asked[]) => { const r = drawn({ name: 'No', floors: [{ rooms }] }); expect(r.b).toBeUndefined(); return r.issues.join(' '); };
  expect(why(R('Hall', 0, 0, 4, 3), R('Office', 3, 1, 4, 4))).toBe('Ground floor: Office and Hall are in the same place, by 1 m along x and 2 m along y.');
  expect(why(R('Hall', 0, 0, 4, 3), R('Office', 6, 0, 4, 3))).toBe('Ground floor: Office touches no other room. Hall is nearest, 2 m away along x. Rooms side by side share an edge.');
  expect(why(R('Hall', 0, 0, 4, 3), R('Office', 4, 3, 4, 3))).toMatch(/Office touches no other room. Hall is nearest, but only at a corner/);
  expect(why(R('A', 0, 0, 9, 3), R('B', 0, 6, 9, 3), R('C', 0, 3, 3, 3), R('D', 6, 3, 3, 3))).toMatch(/nothing is said about 9 square metres in the middle, at x 3, y 3/);
  expect(why(R('A', 0, 0, 0.2, 3))).toMatch(/width and a depth of 0.8 m or more/);
  expect(why()).toMatch(/at least one room/);
  expect(drawn({ name: 'x', floors: [{ rooms: [{ name: 'Living room', x: 0, y: 0, width: 4, depth: 4 }, { name: 'Closet', x: 4, y: 0, width: 2, depth: 0.9 }] }] }).issues).toEqual(['Ground floor: no way into Closet. A room needs 1.06 m of wall with a room that one can get to, for a door.']);
});

it('turns a pitched roof round a corner, and leaves it flat where none fits', () => {
  const L: Plan = { name: 'L', roof: 'gable', floors: [{ rooms: [R('Living', 0, 0, 12, 5), R('Bedroom', 0, 5, 5, 5)] }] };
  expect(drawn(L).b!.roof).toMatchObject({ wings: true });
  expect(drawn({ ...L, roof: 'hip' }).b!.roof).toMatchObject({ hip: true });
  expect(drawn({ ...L, roof: 'flat' }).b!.roof).toBeUndefined();
});

it('makes a building that can be walked through out of any rooms that fit together', () => {
  let seed = 7;
  const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647, names = ['Hall', 'Office', 'Bedroom', 'Kitchen', 'Bathroom', 'Store', 'Living room', 'Meeting room', 'Studio'];
  for (let n = 0; n < 25; n++) {
    const rooms: Asked[] = [], split = (x: number, y: number, w: number, d: number) => { // one rectangle, cut until the rooms are small enough
      const wide = w > d, long = wide ? w : d;
      if (long < 5 || w * d < 14 + dice() * 20) { rooms.push(R(names[Math.floor(dice() * names.length)], +x.toFixed(2), +y.toFixed(2), +w.toFixed(2), +d.toFixed(2))); return; }
      const at = long * (0.35 + 0.3 * dice());
      if (wide) { split(x, y, at, d); split(x + at, y, w - at, d); } else { split(x, y, w, at); split(x, y + at, w, d - at); }
    };
    split(0, 0, 8 + dice() * 10, 6 + dice() * 8);
    const { b, issues } = drawn({ name: `Plan ${n}`, roof: 'hip', floors: [{ rooms }] }), said = JSON.stringify(rooms);
    expect(issues, said).toEqual([]);
    expect(roomsOf(b!, b!.levels[0]), said).toHaveLength(rooms.length);
    expect(cutOff(b!), said).toEqual([]);
  }
});

it('knows which room somebody wanted to be taken to', () => {
  const b = drawn({ name: 'Flat', floors: [{ rooms: [{ name: 'Kitchen', width: 3, depth: 4 }, { name: 'Living room', width: 5, depth: 4 }] }] }).b!;
  for (const asked of ['Draw a flat, and take me to the kitchen.', 'A flat. Show me the way to the kitchen and then stop', 'Draw it, then lead us into the Kitchen!']) expect(goingTo(asked, b), asked).toBe('Kitchen');
  for (const asked of [undefined, 'Draw a flat with a kitchen open to the living room.', 'Draw a flat and take me to the moon.']) expect(goingTo(asked, b), asked).toBeUndefined();
});

it('misses a garage that was asked for once, and not the office that the building is', () => {
  const of = (asked: string, ...names: string[]) => drawn({ asked, name: 'Home', floors: [{ rooms: names.map((name) => ({ name, width: 4, depth: 4 })) }] }).issues;
  expect(of('A bungalow with a large living room with a kitchen, and a garage.', 'Living room', 'Kitchen')).toEqual(['They asked for a garage, and there is none. Send all of it again, each room an entry of its own.']);
  for (const [asked, ...names] of [['A bungalow with a large living room with a kitchen, and a garage.', 'Kitchen and living room', 'Garage'], ['An office for six people with a kitchen', 'Desks', 'Kitchen'], ['A flat without a kitchen or a bathroom, with a bedroom', 'Bedroom', 'Living room']]) expect(of(asked, ...names), asked).toEqual([]);
});

it('counts the floors that were asked for, and a flat has one', () => {
  const rooms = (...names: string[]) => ({ rooms: names.map((name) => ({ name, width: 4, depth: 4 })) }), of = (asked: string, n: number) => drawn({ asked, name: 'Home', floors: Array.from({ length: n }, () => rooms('Living room', 'Bedroom')) }).issues;
  expect(of('Draw a flat with a bedroom.', 4)).toEqual(['They asked for one floor, and there are 4. Send all of it again with every room on that one.']);
  expect(of('A two-storey house', 1)).toEqual(['They asked for 2 floors, and there is 1. Send all of it again with that many.']);
  for (const [asked, n] of [['A flat', 1], ['A house with a flat roof', 2], ['A flat on two floors', 2], ['A house', 2], ['A bungalow with a loft room', 2], ['A three-story office', 3]] as const) expect(of(asked, n), asked).toEqual([]);
});

it('puts right what was asked for when the same mistake comes a second time', () => { // what a small model sent over and over, word for word
  const R = (name: string, width: number, depth: number, x?: number, y?: number) => ({ name, width, depth, x, y }), names = (p: ReturnType<typeof drawnFor>) => p.plan.floors.map((f) => f.rooms.map((r) => r.name).join(', '));
  const house = { asked: 'A bungalow with three bedrooms, a large living room with a kitchen, and a garage.', name: 'Bungalow', floors: [{ rooms: [R('Living room', 6, 5), R('Kitchen', 4, 3), R('Bedroom 1', 4, 4), R('Bedroom 2', 4, 4)] }] };
  expect(drawnFor(house).b).toBeUndefined();
  const mended = drawnFor(house, true);
  expect(names(mended)).toEqual(['Living room, Kitchen, Bedroom 1, Bedroom 2, Bathroom, Bedroom 3, Garage']);
  expect(mended.notes[0]).toBe('Asked for, and missing from the plan, so added at a usual size: Bedroom 3 3.5 by 3.5 m; Garage 3 by 6 m.');
  expect(mended.notes[1]).toBe('Missing from the plan, and a home has one, so added at a usual size: Bathroom 2.2 by 2.2 m.');
  const flat = drawnFor({ asked: 'Draw a flat with a bedroom and a kitchen open to the living room', name: 'Flat', floors: [{ rooms: [R('Living room', 5, 4), R('Kitchen', 3, 3), R('Bedroom', 3, 3)] }, { rooms: [R('Hall', 3, 3), R('Staircase', 1, 1, 5, 2)] }, { rooms: [R('Kitchen', 3, 3)] }] }); // at once: there is nothing to ask back
  expect([names(flat), flat.notes[0]]).toEqual([['Living room, Kitchen, Bedroom, Hall, Bathroom'], 'All rooms are on one floor, as asked.']);
  expect(flat.plan.floors[0].doors).toEqual([{ from: 'Kitchen', to: 'Living room', open: true }]); // and the link to it has the opening too
  expect(names(drawnFor({ asked: 'A two-storey house with a bedroom', name: 'House', floors: [{ rooms: [R('Living room', 5, 4), R('Kitchen', 3, 4), R('Bedroom', 4, 4)] }] }, true))).toEqual(['Living room, Kitchen', 'Bedroom, Bathroom']);
  const heap = { name: 'Heap', floors: [{ rooms: [R('One', 4, 4, 0, 0), R('Two', 4, 4, 1, 1)] }] };
  expect(drawnFor(heap).issues[0]).toMatch(/are in the same place/);
  expect(drawnFor(heap, true).notes[0]).toMatch(/did not fit together, so all were laid out/);
  expect(drawnFor({ name: 'Slit', floors: [{ rooms: [R('One', 4, 4), R('Two', 4, 0.5)] }] }, true).notes[0]).toBe('Too narrow to go into, so made 1 m wide: Two.');
  expect(drawnFor({ name: 'None', floors: [] }, true).issues).toEqual(['Every floor needs at least one room.']);
});

it('takes a sofa for what it is', () => {
  const R = (name: string, width: number, depth: number) => ({ name, width, depth }), { b, notes, plan } = drawnFor({ asked: 'A studio flat for a student', name: 'Studio', floors: [{ rooms: [R('Living room', 6, 4), R('Desk', 1, 0.6)] }, { rooms: [R('Sofa', 2, 0.8)] }, { rooms: [R('Bed', 1, 0.8)] }] });
  expect([plan.floors.length, b!.levels[0].rooms!.map((r) => r.name).sort(), notes[0]]).toEqual([1, ['Bathroom', 'Kitchen', 'Living room'], 'Left out, because that is no room: Desk, Sofa, Bed.']);
  // and the model that sent a window and shelves among the rooms of a student's flat
  const student = drawnFor({ asked: 'A studio flat for a student', name: 'Studio', floors: [{ rooms: [{ name: 'Bedroom', width: 6, depth: 4 }, { name: 'Shelves', width: 1.2, depth: 0.6, x: 6, y: 3 }, { name: 'Window', width: 0.9, depth: 0.6, x: 6, y: 1 }] }, { rooms: [{ name: 'Kitchenette', width: 3, depth: 2, x: 3, y: 0 }] }] });
  expect([student.issues, student.b!.levels.map((l) => l.rooms!.map((r) => r.name).sort()), student.notes[0]]).toEqual([[], [['Bathroom', 'Bedroom', 'Kitchenette']], 'Left out, because that is no room: Shelves, Window.']);
});

it('takes a hall with stairs for no floor, and leaves out a cellar that nobody asked for', () => { // a small model's guest house
  const R = (name: string, width: number, depth: number) => ({ name, width, depth }), floors = [{ rooms: [R('Double room 101', 4.5, 3.5), R('Shower room 101', 3, 2.5), R('Double room 102', 4.5, 3.5), R('Breakfast room', 5, 4)] }, { rooms: [R('Hall', 6, 4), R('Staircase', 2, 1.5)] }, { rooms: [R('Basement', 6, 4)] }];
  const { b, issues, notes } = drawnFor({ asked: 'A small guest house with two double rooms', name: 'Guest house', floors });
  expect([issues, b!.levels.length, notes[0]]).toEqual([[], 1, 'Left out, because nobody asked for it: Basement.']);
  expect(drawnFor({ asked: 'A guest house with a cellar', name: 'Guest house', floors }).b!.levels).toHaveLength(2);
  expect(drawnFor({ name: 'Hall', floors: [{ rooms: [R('Hall', 6, 4)] }] }).b!.levels[0].rooms!.map((r) => r.name)).toEqual(['Hall']);
});

it('puts a kitchen and a bathroom into a home when nobody spoke of them, and into nothing else', () => {
  const R = (name: string, width = 4, depth = 4) => ({ name, width, depth }), rooms = (asked: string, ...floors: { name: string; width: number; depth: number; x?: number; y?: number }[][]) => drawnFor({ asked, name: 'It', floors: floors.map((rooms) => ({ rooms })) }).plan.floors.map((f) => f.rooms.map((r) => r.name));
  expect(rooms('A house with a bedroom upstairs', [R('Living room')], [R('Bedroom')])).toEqual([['Living room', 'Kitchen'], ['Bedroom', 'Bathroom']]);
  expect(rooms('A one-bedroom flat', [R('Living and kitchen'), R('Bedroom'), R('Shower room', 2, 2)])).toEqual([['Living and kitchen', 'Bedroom', 'Shower room']]);
  expect(rooms('A flat without a kitchen', [R('Living room'), R('Bedroom')])).toEqual([['Living room', 'Bedroom', 'Bathroom']]);
  for (const other of ['An office with a flat roof', 'A guest house with a bedroom', 'Only the bedroom of my house', 'A warehouse']) expect(rooms(other, [R('Office'), R('Bedroom')])).toEqual([['Office', 'Bedroom']]);
  expect(rooms('My flat', [{ ...R('Living room'), x: 0, y: 0 }, { ...R('Bedroom'), x: 4, y: 0 }])).toEqual([['Living room', 'Bedroom']]); // each in its place: as it was sent
  expect(drawnFor({ asked: 'A flat', name: 'It', floors: [{ rooms: [R('Bedroom')] }] }).notes[0]).toBe('Missing from the plan, and a home has one, so added at a usual size: Kitchen 3 by 3.5 m; Bathroom 2.2 by 2.2 m.');
});
