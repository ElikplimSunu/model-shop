// pnpm exec vitest run lib/furnish.test.ts
// Things put into the demo clinic and the sample houses, by hand and by themselves: never in a wall, a door, a window or each other, and never lost.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { problems, SAMPLES, type Building, type Fixture, type Point } from './building';
import { floorsOf } from './edit';
import { add, boxesOf, CATALOG, change, furnish, lookedAt, loose, placeFor, roomOf, settle, stands, takeOut, thingAt, turnFor, worldFor } from './furnish';
import { thingName } from './find';
import { holds, roomsOf } from './rooms';
import { free, placeOf } from './walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building;
const room = (b: Building, name: string, level = 0) => roomsOf(b, b.levels[level]).find((r) => r.name === name)!;
const desk: Fixture = { kind: 'desk', at: [0, 0], size: [1.6, 0.8] };

test('what the page offers can be built', () => {
  for (const c of CATALOG) expect(thingName({ ...c, name: undefined, at: [0, 0] })).toBe(c.name); // it is called the same everywhere
  for (const { kind, size } of CATALOG) {
    const b = add(SAMPLES[0], 0, { kind, size, at: [3, 2] });
    expect(problems(b), kind).toEqual([]);
    expect(boxesOf(b.levels[0].fixtures!.at(-1)!, 0).length, kind).toBeGreaterThan(0);
  }
  expect(problems(add(SAMPLES[0], 0, { kind: 'model', size: [1, 1], at: [3, 2] }))).toEqual([expect.stringMatching(/a model needs a name, its height h/)]);
  for (const [wrong, why] of [[{ kind: 'toString' }, /unknown kind "toString"/], [{ kind: 'desk', name: 5 }, /its name must be in quotes/]] as const) expect(problems(add(SAMPLES[0], 0, { size: [1, 1], at: [3, 2], ...wrong } as Fixture))).toEqual([expect.stringMatching(why)]);
  expect(loose({ kind: 'stair', at: [0, 0], size: [1, 3] })).toBe(false);
});

test('a thing pushed into a wall stands with its back right against it', () => { // the studio: 6 by 4 m to the middle of walls of 0.2 m, so its inside runs from 0.1 to 5.9 and from 0.1 to 3.9
  const studio: Building = { ...SAMPLES[0], levels: [{ ...SAMPLES[0].levels[0], fixtures: undefined, openings: [] }] }, place = placeOf(studio), only = roomsOf(studio, studio.levels[0])[0];
  const put = (at: Point, rot = 0) => settle(place, only, { ...desk, at, rot }, 0)!;
  expect(put([3, 2]).at).toEqual([3, 2]); // where there is room it stays where it is wanted
  expect(put([3, 3.8]).at[0]).toBeCloseTo(3, 2); expect(put([3, 3.8]).at[1]).toBeCloseTo(3.5, 2);
  expect(put([5.85, 3.85]).at[0]).toBeCloseTo(5.1, 2); expect(put([5.85, 3.85]).at[1]).toBeCloseTo(3.5, 2); // into the corner
  expect(put([3, 3.8], 90).at[1]).toBeCloseTo(3.1, 2); // end on
  expect(put([-3, 2])).toBeNull(); // out of the house
  for (let i = 0; i < 60; i++) { const f = put([0.3 + i * 0.09, 3.7 + (i % 7) * 0.013], i * 7), kept = add(studio, 0, f).levels[0].fixtures!.at(-1)!; expect(stands(place, kept, 0), JSON.stringify(kept)).toBe(true); } // as written down, too
  expect(turnFor(only, [3, 3.7], [3, 1], 0.8)).toBeCloseTo(0, 5); // its back to the wall behind it, its front into the room
  expect((turnFor(only, [0.4, 2], [3, 1], 0.8) + 360) % 360).toBeCloseTo(90, 5);
  expect((turnFor(only, [3, 2], [3, 3.5], 0.8) + 360) % 360).toBeCloseTo(180, 5); // in the middle: facing who puts it there
});

test('two things are never in each other, but a chair goes under a desk', () => {
  const studio: Building = { ...SAMPLES[0], levels: [{ ...SAMPLES[0].levels[0], openings: [], fixtures: [{ ...desk, at: [3, 2] }] }] }, place = placeOf(studio), only = roomsOf(studio, studio.levels[0])[0];
  const second = settle(place, only, { ...desk, at: [3.2, 2.1] }, 0)!;
  expect(stands(place, second, 0)).toBe(true);
  expect(Math.max(Math.abs(second.at[0] - 3) - 1.6, Math.abs(second.at[1] - 2) - 0.8)).toBeGreaterThan(-0.002);
  expect(Math.hypot(second.at[0] - 3.2, second.at[1] - 2.1)).toBeLessThan(0.8);
  const chair: Fixture = { kind: 'chair', size: [0.5, 0.5], at: [3, 1.5], rot: 180 }; // it faces the desk, its back 0.2 m clear of the top
  expect(stands(place, chair, 0)).toBe(true);
  const sat = placeOf(add(studio, 0, chair)); // and a person walks round both
  expect(free(sat, { at: [3, 1.5], feet: 0 })).toBe(false); expect(free(sat, { at: [3, 2], feet: 0 })).toBe(false); expect(free(sat, { at: [3, 0.8], feet: 0 })).toBe(true);
  expect(stands(place, { ...chair, at: [3, 1.9] }, 0)).toBe(false); // its back would be in the top
});

test('everything finds a place by itself in the rooms it belongs in, and people can still walk in', () => {
  const homes = [[clinic, 'Open office', 1, ['Desk', 'Chair', 'Cabinet', 'Shelves', 'Plant']], [clinic, 'Waiting room', 0, ['Sofa', 'Armchair', 'Table', 'Plant']]] as const;
  for (const [b0, name, level, things] of homes) {
    let b: Building = { ...b0, levels: b0.levels.map((lv, l) => (l === level ? { ...lv, fixtures: undefined } : lv)) };
    const floor = floorsOf(b)[level], own = room(b, name, level);
    for (const t of [...things, ...things]) {
      const c = CATALOG.find((x) => x.name === t)!, place = placeOf(b), f = placeFor(b, place, level, own, { kind: c.kind, size: c.size, at: own.at })!;
      expect(f, `${t} in ${name}`).not.toBeNull();
      expect(holds(own, f.at) && stands(place, f, floor), t).toBe(true);
      b = add(b, level, f);
    }
    expect(b.levels[level].fixtures).toHaveLength(things.length * 2);
    const place = placeOf(b);
    for (const o of b.levels[level].openings!.filter((x) => x.kind === 'door')) { // both sides of each of its doors can still be stood on
      const w = [...b.levels[level].outline.map((p, i, all) => [p, all[(i + 1) % all.length]] as [Point, Point]), ...(b.levels[level].walls ?? []).map((x) => [x[0], x[1]] as [Point, Point])][o.wall], L = Math.hypot(w[1][0] - w[0][0], w[1][1] - w[0][1]), u: Point = [(w[1][0] - w[0][0]) / L, (w[1][1] - w[0][1]) / L], m = o.at + o.width / 2;
      for (const k of [0.6, -0.6]) { const p: Point = [w[0][0] + u[0] * m - u[1] * k, w[0][1] + u[1] * m + u[0] * k]; if (holds(own, p)) expect(free(place, { at: p, feet: floor })).toBe(true); }
    }
  }
  const wc = room(clinic, 'WC');
  expect(placeFor(clinic, placeOf(clinic), 0, wc, { kind: 'bed', size: [1.6, 2.05], at: wc.at })).toBeNull(); // no bed goes in there
});

test('looking about: where a thing would go, and which one is meant', () => {
  const level = 1, floor = floorsOf(clinic)[level], own = room(clinic, 'Open office', level), place = worldFor(clinic), up = floor + 1.6;
  const at = own.at, down: [number, number, number] = [Math.SQRT1_2, 0, -Math.SQRT1_2];
  const p = lookedAt({ ...place, boxes: [] }, at, up, down, floor);
  expect(p[0] - at[0]).toBeCloseTo(1.6, 1); expect(p[1]).toBeCloseTo(at[1], 6);
  const far = lookedAt(place, at, up, [1, 0, 0], floor); // level: before the wall it meets
  expect(roomOf(clinic, level, far)?.name).toBe('Open office');
  const i = clinic.levels[level].fixtures!.findIndex((f) => f.kind === 'desk'), f = clinic.levels[level].fixtures![i], over: Point = [f.at[0] + 0.01, f.at[1]];
  expect(thingAt(clinic, place, over, up, [0, 0, -1])).toEqual({ level, i });
  expect(thingAt(clinic, place, at, up, [0, 0, 1])).toBeNull(); // the ceiling
});

test('moved, turned and taken out, the rest stays', () => {
  const n = clinic.levels[1].fixtures!.length, i = 3, f = clinic.levels[1].fixtures![i], moved = change(clinic, { level: 1, i }, { ...f, at: [1.23456, 2], rot: -90 });
  expect(moved.levels[1].fixtures![i]).toEqual({ ...f, at: [1.235, 2], rot: 270 });
  expect(moved.levels[1].fixtures!.filter((_, k) => k !== i)).toEqual(clinic.levels[1].fixtures!.filter((_, k) => k !== i));
  expect(takeOut(clinic, { level: 1, i }).levels[1].fixtures).toHaveLength(n - 1);
  expect(takeOut(add(SAMPLES[0].levels[0].fixtures ? { ...SAMPLES[0], levels: [{ ...SAMPLES[0].levels[0], fixtures: undefined }] } : SAMPLES[0], 0, desk), { level: 0, i: 0 }).levels[0]).not.toHaveProperty('fixtures');
});

test('in words: how many, of what, in which room; only as many as there is room for, and nothing when it is unclear', () => {
  const bare: Building = { ...clinic, levels: clinic.levels.map((lv, l) => (l === 1 ? { ...lv, fixtures: (lv.fixtures ?? []).filter((f) => !loose(f)) } : lv)) };
  const four = furnish(bare, { room: '201', thing: 'desk', count: 4 }), own = room(clinic, 'Open office', 1), things = (b: Building) => (b.levels[1].fixtures ?? []).filter((f) => loose(f) && holds(own, f.at));
  expect(four).toMatchObject({ room: '201 Open office', thing: 'Desk', done: 4, now: 4 });
  const sat = furnish(four.b!, { room: 'open office', thing: 'Chair', count: 4 }); // each to a desk of its own, facing it
  for (const c of things(sat.b!).filter((f) => f.kind === 'chair')) { const d = things(sat.b!).filter((f) => f.kind === 'desk').sort((p, q) => Math.hypot(p.at[0] - c.at[0], p.at[1] - c.at[1]) - Math.hypot(q.at[0] - c.at[0], q.at[1] - c.at[1]))[0]; expect(Math.hypot(d.at[0] - c.at[0], d.at[1] - c.at[1])).toBeCloseTo(0.55, 2); expect(Math.abs((c.rot ?? 0) - (d.rot ?? 0))).toBeCloseTo(180, 3); }
  const full = things(sat.b!), place = placeOf({ ...sat.b!, levels: sat.b!.levels.map((lv, l) => (l === 1 ? { ...lv, fixtures: lv.fixtures!.filter((f) => !loose(f)) } : lv)) });
  full.forEach((f, i) => expect(stands(place, f, floorsOf(clinic)[1], full.filter((_, k) => k !== i).flatMap((o) => boxesOf(o, floorsOf(clinic)[1])))).toBe(true));
  const many = furnish(bare, { room: '201', thing: 'Desk', count: 50 });
  expect(many.done).toBeGreaterThan(5); expect(many.done).toBeLessThan(50); expect(many.now).toBe(many.done);
  expect(furnish(sat.b!, { room: '201', thing: 'desk', count: 3, out: true })).toMatchObject({ done: 3, now: 1 });
  expect(furnish(sat.b!, { room: '201', thing: 'desk', count: 50, out: true })).toMatchObject({ done: 4, now: 0 });
  for (const [ask, why] of [[{ room: '201', thing: 'piano' }, /no "piano" to add. It can be Desk/], [{ room: '999', thing: 'desk' }, /no room called "999"/], [{ room: 'wc', thing: 'sink' }, /4 rooms fit "wc": G08 WC; G09 WC; 208 WC; 209 WC. Name one/], [{ room: '201', thing: 'sofa', out: true }, /no sofa in 201 Open office/], [{ room: '208', thing: 'bed' }, /no place left for a bed/], [{ room: '201', thing: 'desk', count: 0 }, /whole number/]] as const) {
    const no = furnish(bare, ask); expect(no.reason, JSON.stringify(ask)).toMatch(why); expect(no.b).toBeUndefined();
  }
});
