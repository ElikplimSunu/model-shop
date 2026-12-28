// pnpm exec vitest run lib/surfaces.test.ts
// What the demo clinic's rooms are taken for, what is chosen for them, and whether the walls of a room are measured round their doors and windows.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { problems, SAMPLES, type Building } from './building';
import { roomsOf } from './rooms';
import { choose, chosen, coverings, finishOf, FINISHES, nameFor, setFinish, sortOf, stripsOf, SIDES } from './surfaces';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building;
const room = (b: Building, name: string, level = 0) => roomsOf(b, b.levels[level]).find((r) => r.name === name)!;
const has = (b: Building, name: string, level = 0) => finishOf(b, b.levels[level], room(b, name, level));

test('rooms are sorted by what they are called', () => {
  const sort = (name: string | null) => sortOf({ name }).kind;
  for (const [kind, names] of Object.entries({
    wet: ['WC', 'W.C.', 'Bathroom', 'Accessible toilet', 'Ladies Toilets', 'EN-SUITE', 'Shower'], back: ['Store', 'Office store', 'Plant room', 'Server room', 'Garage'], stairs: ['Stair', 'Staircase', 'Lift lobby'], kitchen: ['Kitchen', 'Tea point'],
    care: ['Consulting 1', 'Exam 3', 'Treatment room'], home: ['Bedroom 1', 'Living room', 'Master Bedroom', 'Dining room'], work: ['Open office', 'Meeting', 'Conference room', 'Classroom'], way: ['Corridor', 'Hall', 'Waiting room', 'Reception'],
    rest: ['Chapel', 'Workmanlike', '214', null],
  })) for (const n of names) expect(sort(n), String(n)).toBe(kind);
});

test('what nobody chose is assumed, and says so; about a room of no known kind nothing is', () => {
  expect(nameFor('floor', has(clinic, 'WC').floor)).toBe('Tiles, light (assumed)');
  expect(finishOf(clinic, clinic.levels[0], { ...room(clinic, 'WC'), name: null })).toEqual({ floor: { is: null, by: 'assumed' }, wall: { is: null, by: 'assumed' }, ceiling: { is: null, by: 'assumed' } });
  expect(finishOf({ ...clinic, colors: { inside: '#fff' } }, clinic.levels[0], room(clinic, 'Corridor')).wall.is).toBeNull(); // the drawing names it
  for (const side of SIDES) for (const c of coverings(clinic)) if (c.side === side && c.look.is) expect(FINISHES[side][c.look.is]).toBeDefined();
});

test('a choice for one room, for all of its kind, and back', () => {
  const one = setFinish(clinic, 0, room(clinic, 'Consulting 1'), 'floor', 'oak');
  expect(clinic.levels[0].finishes).toBeUndefined(); // the building that was given is left as it was
  expect(has(one, 'Consulting 1').floor).toEqual({ is: 'oak', by: 'room' });
  expect(has(one, 'Consulting 2').floor).toEqual({ is: 'vinyl', by: 'assumed' });
  expect(problems(one)).toEqual([]);
  const all = setFinish(one, 0, room(one, 'Consulting 2'), 'floor', 'terrazzo', true);
  expect(all.finishes).toEqual({ care: { floor: 'terrazzo' } });
  for (const n of ['Consulting 1', 'Consulting 2']) expect(has(all, n).floor).toEqual({ is: 'terrazzo', by: 'kind' }); // all means all: the one with its own too
  expect(all.levels[0].finishes).toBeUndefined();
  const mixed = setFinish(setFinish(all, 0, room(all, 'Consulting 1'), 'wall', 'green'), 0, room(all, 'Consulting 1'), 'floor', 'oak');
  expect(mixed.levels[0].finishes).toEqual([{ at: room(clinic, 'Consulting 1').at, wall: 'green', floor: 'oak' }]);
  const back = setFinish(setFinish(setFinish(mixed, 0, room(all, 'Consulting 1'), 'wall', null), 0, room(all, 'Consulting 1'), 'floor', null), 0, room(all, 'Consulting 1'), 'floor', null, true);
  expect(back).toEqual(clinic);
});

test('a choice in words: by number, by name, for all of a kind; what is unclear changes nothing', () => {
  const ask = (a: object) => choose(clinic, { side: 'floor', surface: 'oak', room: '', ...a });
  const one = ask({ room: '201' });
  expect(one).toMatchObject({ rooms: ['201 Open office'], now: 'Oak boards' });
  expect(chosen(one.b!, one.b!.levels[1], room(one.b!, 'Open office', 1))).toEqual({ floor: 'Oak boards' }); // and nothing that is only assumed
  expect(chosen(clinic, clinic.levels[1], room(clinic, 'Open office', 1))).toEqual({});
  expect(ask({ room: 'open OFFICE ' }).b).toEqual(one.b);
  expect(ask({ room: 'WC' })).toEqual({ rooms: [], reason: expect.stringMatching(/^\d rooms fit "WC": G08 WC; /) });
  const all = ask({ room: 'WC', all: true });
  expect(all.rooms.length).toBeGreaterThan(2);
  expect(all.b!.finishes).toEqual({ wet: { floor: 'oak' } });
  expect(choose(all.b!, { room: 'G08', side: 'floor', surface: 'usual', all: true })).toMatchObject({ b: clinic, now: 'Tiles, light (assumed)' });
  for (const wrong of [{ room: 'Cellar' }, { room: '' }, { room: '201', surface: 'brick' }, { room: '201', surface: 'toString' }, { room: '201', side: 'door' }]) expect(ask(wrong)).toEqual({ rooms: [], reason: expect.any(String) });
});

test('a choice stays with its room when a wall is put right', () => {
  const chosen = setFinish(clinic, 0, room(clinic, 'Consulting 1'), 'floor', 'oak'), b = structuredClone(chosen);
  b.levels[0].walls = b.levels[0].walls!.map((w, i) => (i === 0 ? [[w[0][0] + 0.1, w[0][1]], [w[1][0] + 0.1, w[1][1]], ...w.slice(2)] as typeof w : w));
  expect(has(b, 'Consulting 1').floor.is).toBe('oak');
});

test('the walls of every room are its edge times its height, less its doors and windows', () => {
  for (const b of [clinic, ...SAMPLES]) for (const lv of b.levels) {
    let wall = 0, full = 0;
    for (const r of roomsOf(b, lv)) {
      const strips = stripsOf(b, lv, r), edge = [r.outline, ...r.holes].reduce((s, h) => s + h.reduce((t, p, i) => t + Math.hypot(h[(i + 1) % h.length][0] - p[0], h[(i + 1) % h.length][1] - p[1]), 0), 0);
      const got = strips.reduce((s, x) => s + Math.hypot(x.to[0] - x.from[0], x.to[1] - x.from[1]) * (x.top - x.low), 0);
      expect(got).toBeGreaterThan(edge * lv.height * 0.4);
      for (const x of strips) { expect(x.low).toBeGreaterThanOrEqual(0); expect(x.top).toBeLessThanOrEqual(lv.height + 1e-9); expect(x.top).toBeGreaterThan(x.low); }
      wall += got; full += edge * lv.height;
    }
    // every opening is seen from the rooms on its sides: once in an outside wall, twice in an inside one
    const holes = (lv.openings ?? []).reduce((s, o) => s + o.width * o.height * (o.wall < lv.outline.length ? 1 : 2), 0);
    expect(full - wall, `${b.name}, ${lv.name}`).toBeCloseTo(holes, 1);
  }
});

test('what is written wrong is said in plain words', () => {
  expect(problems({ ...clinic, finishes: { chapel: { floor: 'oak' } } })[0]).toContain('no kind of room called chapel');
  expect(problems({ ...clinic, finishes: { wet: { floor: 'gold' } } })[0]).toContain('knows no floor called "gold"');
  expect(problems({ ...clinic, levels: [{ ...clinic.levels[0], finishes: [{ at: [1, 1], wall: 'oak' }] }, clinic.levels[1]] })[0]).toContain('knows no wall called "oak"');
  expect(problems({ ...clinic, levels: [{ ...clinic.levels[0], finishes: [{ floor: 'oak' } as never] }, clinic.levels[1]] })[0]).toContain('at must be a point');
});
