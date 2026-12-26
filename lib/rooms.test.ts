// pnpm exec vitest run lib/rooms.test.ts
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { problems, SAMPLES, type Building, type Level } from './building';
import { roomsOf } from './rooms';

const load = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Building;
const clinic = load('public/samples/clinic.json');

// Worked out by hand from the wall positions: clear width times clear depth, each wall taking half its thickness from either side.
const CORE = {
  Corridor: 11.8 * 1.5, // x 6.075 to 17.875, y 4.45 to 5.95
  Stair: 2.825 * 5.825, // x 6.075 to 8.9, y 6.05 to 11.875
  L: 2.825 * 1.825 + 2.775 * 4, // the room in the corner of the L: x 9.1 to 11.925 up to y 7.875, then to 11.875 up to y 11.875
  WC1: 2.875 * 1.825, // x 12.075 to 14.95, y 6.05 to 7.875
  WC2: 2.825 * 1.825, // x 15.05 to 17.875
};
const GROUND = { 'G01 Waiting room': 5.8 * 11.75, 'G02 Consulting 1': 3.875 * 4.225, 'G03 Consulting 2': 3.9 * 4.225, 'G04 Consulting 3': 3.825 * 4.225,
  'G05 Corridor': CORE.Corridor, 'G06 Stair': CORE.Stair, 'G07 Staff room': CORE.L, 'G08 WC': CORE.WC1, 'G09 WC': CORE.WC2 };
const FIRST = { '201 Open office': 5.8 * 6.825, '202 Manager': 5.875 * 4.225, '203 Records': 5.825 * 4.225, '204 Meeting room': 5.8 * 4.825,
  '205 Corridor': CORE.Corridor, '206 Stair': CORE.Stair, '207 Kitchen': CORE.L, '208 WC': CORE.WC1, '209 WC': CORE.WC2 };

const listed = (b: Building, lv: Level) => roomsOf(b, lv).map((r) => [`${r.number} ${r.name}`, r.area] as const);

test('every room of the demo clinic has its name, its number and its exact area', () => {
  [GROUND, FIRST].forEach((want, i) => {
    const got = listed(clinic, clinic.levels[i]);
    expect(got.map(([n]) => n)).toEqual(Object.keys(want));
    got.forEach(([n, m2]) => expect(m2, n).toBeCloseTo(want[n as keyof typeof want], 5));
  });
});

test('the same rooms come back from the drawing of the clinic, read with no AI', () => {
  const read = load('public/samples/clinic-drawing/building.json');
  [GROUND, FIRST].forEach((want, i) => {
    const got = listed(read, read.levels[i]);
    expect(got.map(([n]) => n)).toEqual(Object.keys(want));
    got.forEach(([n, m2]) => expect(Math.abs(m2 / want[n as keyof typeof want] - 1), n).toBeLessThan(0.01));
  });
});

test('missing walls, missing labels and rooms inside rooms are told as they are', () => {
  const [ground] = clinic.levels;
  const open = { ...ground, walls: ground.walls!.filter((_, i) => i !== 6), openings: [] }; // the wall between Consulting 1 and 2 is not there
  expect(listed(clinic, open).find(([n]) => n.includes('Consulting 1'))).toEqual(['G02 + G03 Consulting 1 + Consulting 2', expect.closeTo(7.875 * 4.225, 5)]);
  expect(roomsOf(clinic, { ...ground, rooms: undefined }).map((r) => r.name)).toEqual(Array(9).fill(null));

  const box: Level = { name: 'Box', height: 3, outline: [[0, 0], [10, 0], [10, 10], [0, 10]], walls: [[[4, 4], [6, 4], 0.2], [[6, 4], [6, 6], 0.2], [[6, 6], [4, 6], 0.2], [[4, 6], [4, 4], 0.2]],
    rooms: [{ name: 'Lift', at: [5, 5] }, { name: 'Hall', at: [1, 1] }] };
  const [hall, lift] = roomsOf({ name: 'Box', wallThickness: 0.2, levels: [box] }, box);
  expect(hall).toMatchObject({ name: 'Hall', area: expect.closeTo(9.8 * 9.8 - 2.2 * 2.2, 5), holes: [expect.anything()] });
  expect(lift).toMatchObject({ name: 'Lift', area: expect.closeTo(1.8 * 1.8, 5), holes: [] });

  const far = { ...box, outline: box.outline.map(([x, y]) => [x * 1e300, y * 1e300] as [number, number]) }; // typed by mistake: no rooms, no crash
  expect(roomsOf({ name: 'Far', wallThickness: 0.2, levels: [far] }, far)).toEqual([]);
});

test('room labels are checked like every other number', () => {
  const withLabel = (r: unknown) => problems({ ...SAMPLES[0], levels: [{ ...SAMPLES[0].levels[0], rooms: r }] } as Building);
  expect(withLabel([{ name: 'Studio', number: '1', at: [3, 2] }])).toEqual([]);
  for (const bad of [[{ name: 'Studio' }], [{ name: 5, at: [3, 2] }], [{ name: 'Studio', number: 1, at: [3, 2] }], [{ name: '', at: [3, 2] }], [null], 'Studio'])
    expect(withLabel(bad), JSON.stringify(bad)).toHaveLength(1);
});
