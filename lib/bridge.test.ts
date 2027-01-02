// @vitest-environment node
// What another website's assistant gets for a few rooms. No browser needed.
import { expect, it } from 'vitest';
import { registerActions } from '../public/bridge/bridge-actions.js';
import { draw } from './bridge';
import { fromLink } from './link';

const home = 'https://shop.example/model-shop/', cabin = { name: 'Cabin', floors: [{ rooms: [{ name: 'Living room', width: 5, depth: 4 }, { name: 'Bedroom', width: 3.5, depth: 4 }, { name: 'Bathroom', width: 2, depth: 4 }] }] };

it('measures the building, says what was assumed, and gives a link that opens the same one', async () => {
  const said = draw(cabin, home);
  if (!said.ok) throw new Error(said.reason);
  expect(said).toMatchObject({ ok: true, name: 'Cabin', outside_m: { width: 11.24, depth: 4.5 }, link: `${home}#draw=Cabin/Living+room,5,4;Bedroom,3.5,4;Bathroom,2,4`, rooms_to_check: [] });
  expect(said.floors[0].rooms.map((r) => [r.name, r.area_m2])).toEqual(expect.arrayContaining([['Bathroom', 8], ['Bedroom', 14], ['Living room', 20]]));
  expect(said.assumed.join(' ')).toMatch(/Front door: assumed in Living room/);
  const { b } = (await fromLink(said.link.slice(home.length)))!;
  expect(draw(cabin, home)).toEqual(said); // the same rooms make the same building, every time
  expect(b!.name).toBe('Cabin');
});

it('says what is wrong with rooms that make no building', () => {
  expect(draw({ name: 'x', floors: [{ rooms: [{ name: 'A', x: 0, y: 0, width: 4, depth: 4 }, { name: 'B', x: 2, y: 2, width: 4, depth: 4 }] }] }, home)).toEqual({ ok: false, reason: expect.stringMatching(/A.*B|B.*A/) });
});

it('shares that one action, which changes nothing', () => {
  const all: { name: string; effect: string; availability: string }[] = [];
  registerActions({ register: (a: (typeof all)[0]) => all.push(a) });
  expect(all.map(({ name, effect, availability }) => [name, effect, availability])).toEqual([['draw_rooms', 'read', 'bridge']]);
});
