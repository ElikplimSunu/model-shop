// pnpm exec vitest run lib/walk.test.ts
// Walks the demo clinic: every room on both floors is reached from the waiting room, by the doors and the stairs, and no wall is crossed.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { pointOn, SAMPLES, wallsOf, type Building, type Point } from './building';
import { around, floorAt, follow, free, nextOf, openPieces, placeOf, roomAt, roomBy, stands, walk, wells, type Place, type Spot, type Stand } from './walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building;
const name = (s: ReturnType<typeof roomAt>) => (s ? `${s.level} ${s.room.name}` : 'outside');

/** Every place that can be walked to from here, on a grid, each with the step that led there. */
function reach(place: Place, from: Spot, step = 0.25, within = 12) {
  const key = (s: Spot) => `${Math.round(s.at[0] / step)},${Math.round(s.at[1] / step)},${Math.round(s.feet / 0.6)}`, seen = new Map([[key(from), from]]), next = [from];
  while (next.length) {
    const s = next.pop()!;
    for (const d of [[step, 0], [-step, 0], [0, step], [0, -step]] as Point[]) {
      const t = walk(place, s, d);
      if (seen.has(key(t)) || Math.hypot(t.at[0] - place.middle[0], t.at[1] - place.middle[1]) > within) continue;
      seen.set(key(t), t); next.push(t);
    }
  }
  return [...seen.values()];
}

test('every room of the clinic is walked to from the waiting room, up the stairs too, and never through a wall', () => {
  const place = placeOf(clinic), all = stands(clinic, place);
  expect(all.length).toBe(18);
  const start = all.find((s) => s.room.name === 'Waiting room')!, been = reach(place, start);
  expect(new Set(been.map((s) => name(roomAt(all, s))))).toEqual(new Set([...all.map(name), 'outside']));
  expect(Math.max(...been.map((s) => s.feet))).toBeCloseTo(3.2, 6);
  for (const s of been) expect(free(place, s)).toBe(true);
}, 60_000);

test('with the doors walled up there is no way out, so the walls do stop a walk', () => {
  const shut = { ...clinic, levels: clinic.levels.map((lv) => ({ ...lv, openings: lv.openings!.filter((o) => o.kind !== 'door') })) };
  const place = placeOf(shut), all = stands(shut, place), start = all.find((s) => s.room.name === 'Waiting room')!;
  expect(new Set(reach(place, start).map((s) => name(roomAt(all, s))))).toEqual(new Set(['0 Waiting room']));
}, 60_000);

test('a wall met straight on stops a person half their width away; met at an angle, they go along it', () => {
  const place = placeOf(SAMPLES[0]), from = { at: [3, 2] as Point, feet: 0 };
  const north = walk(place, from, [0, 9]);
  expect(north.at[0]).toBeCloseTo(3, 6); expect(north.at[1]).toBeCloseTo(4 - 0.1 - 0.2, 3);
  const along = walk(place, from, [1.5, 9]);
  expect(along.at[1]).toBeCloseTo(3.7, 3); expect(along.at[0]).toBeGreaterThan(4);
  expect(walk(place, from, [90, 0]).at[0]).toBeCloseTo(5.7, 3); // one long stride does not jump it
});

test('nobody steps off an upper floor, into a stairwell from its side, or away for good', () => {
  const place = placeOf(clinic), all = stands(clinic, place), open = all.find((s) => s.level === 1 && s.room.name === 'Corridor')!;
  for (const s of reach(place, open).filter((s) => s.feet > 3)) for (const d of [[2, 0], [-2, 0], [0, 2], [0, -2]] as Point[]) {
    const t = walk(place, s, d), steps = t.feet - 3.2;
    expect(steps).toBeGreaterThan(-1.7); // only down the flight, never the whole storey at once
    if (steps < -0.01) expect(wells(clinic, 1).some((w) => { const xs = w.map((p) => p[0]), ys = w.map((p) => p[1]); return t.at[0] >= Math.min(...xs) - 0.11 && t.at[0] <= Math.max(...xs) + 0.11 && t.at[1] >= Math.min(...ys) - 0.11 && t.at[1] <= Math.max(...ys) + 0.11; })).toBe(true);
  }
  const out = walk(placeOf(SAMPLES[0]), { at: [1.45, -2], feet: -0.2 }, [0, -500]);
  expect(out.at[1]).toBeGreaterThan(-35);
}, 60_000);

test('floors are open over the stairs, and only there', () => {
  const slabs = (b: Building) => openPieces(b).filter((p) => p.kind === 'slab');
  expect(slabs(SAMPLES[2]).every((p) => !p.holes?.length)).toBe(SAMPLES[2].levels.every((l) => !l.fixtures?.some((f) => f.kind === 'stair')));
  const place = placeOf(clinic);
  expect(floorAt(place, [6.9, 8.9], 3.2)).toBeLessThan(1.7); // over the lower flight one sees down to it
  expect(floorAt(place, [3, 3], 3.2)).toBe(3.2);
  expect(wells(clinic, 0)).toEqual([]);
  expect(wallsOf(clinic.levels[0]).length).toBeGreaterThan(4);
});

test('real steps with a headset on: they count where one can stand, a wall is not walked through but the view goes dark, and one may lean over a desk', () => {
  const place = placeOf(clinic), all = stands(clinic, place), from = all.find((s) => s.room.name === 'Waiting room')!, wall = wallsOf(clinic.levels[0])[0];
  const step = follow(place, from, [from.at[0] + 0.3, from.at[1]], 1.6);
  expect(step).toEqual({ spot: { at: [from.at[0] + 0.3, from.at[1]], feet: from.feet }, blind: false });
  // straight at the outside wall in small steps, through it, and back again
  const [ax, ay] = wall.from, [bx, by] = wall.to, u: Point = [(bx - ax) / wall.length, (by - ay) / wall.length], n: Point = [-u[1], u[0]], s = (from.at[0] - ax) * u[0] + (from.at[1] - ay) * u[1], d = (from.at[0] - ax) * n[0] + (from.at[1] - ay) * n[1];
  let spot: Spot = from, dark = 0;
  const at = (k: number): Point => [ax + u[0] * s + n[0] * d * k, ay + u[1] * s + n[1] * d * k];
  for (let k = 1; k > -0.5; k -= 0.02) { const now = follow(place, spot, at(k), 1.6); spot = now.spot; if (now.blind) dark++; expect(free(place, spot)).toBe(true); expect(Math.sign((spot.at[0] - ax) * n[0] + (spot.at[1] - ay) * n[1]), 'never on the other side of the wall').toBe(Math.sign(d)); }
  expect(dark).toBeGreaterThan(5);
  const back = follow(place, spot, at(0.5), 1.6);
  expect(back.blind).toBe(false);
  expect(Math.hypot(back.spot.at[0] - at(0.5)[0], back.spot.at[1] - at(0.5)[1])).toBeLessThan(0.01);
  // a head over a desk is in nothing, though the person cannot stand there
  const desk = clinic.levels[0].fixtures!.find((f) => f.kind === 'desk')!, by1 = all.filter((r) => r.level === 0).sort((p, q) => Math.hypot(p.at[0] - desk.at[0], p.at[1] - desk.at[1]) - Math.hypot(q.at[0] - desk.at[0], q.at[1] - desk.at[1]))[0];
  const over = follow(place, by1, desk.at, 1.6);
  expect(over.blind).toBe(false);
  expect(free(place, over.spot)).toBe(true);
});

test('on the stairs the rooms of the next floor are seen too, and elsewhere they are got ready after those of this floor', () => {
  const b = clinic, all = stands(b, placeOf(b)), at = (name: string, level = 0) => all.find((s) => s.level === level && s.room.name?.includes(name))!, floors = (s: Stand) => [...new Set(around(b, all, s).flatMap((x) => (x.seen ? [x.s.level] : [])))].sort();
  expect(floors(at('Stair'))).toEqual([0, 1]); expect(floors(at('Stair', 1))).toEqual([0, 1]);
  expect(floors(at('Waiting'))).toEqual([0]); expect(floors(at('Meeting', 1))).toEqual([1]);
  for (const s of all) {
    const near = around(b, all, s);
    expect(near[0].s).toBe(s);
    expect(new Set(near.map((x) => x.s)).size).toBe(all.length);
    expect(near.map((x) => x.seen).lastIndexOf(true)).toBe(near.filter((x) => x.seen).length - 1);
  }
});

test('in a doorway one is in no room, and yet beside one of the two that it joins', () => {
  const all = stands(clinic, placeOf(clinic));
  for (const s of all) expect(roomBy(all, s)).toBe(s);
  let doors = 0;
  clinic.levels.forEach((lv, level) => {
    const walls = wallsOf(lv), feet = level * 3.2;
    for (const o of (lv.openings ?? []).filter((o) => o.kind === 'door')) {
      const beyond = (d: number) => pointOn(walls[o.wall], o.at + o.width / 2, d), at = beyond(0), beside = [-0.5, 0.5].map((d) => roomAt(all, { at: beyond(d), feet }));
      expect(roomAt(all, { at, feet })).toBe(null);
      expect(beside.filter(Boolean)).toContain(roomBy(all, { at, feet }));
      doors++;
    }
  });
  expect(doors).toBe(18);
  expect(name(roomBy(all, { at: [-1, 6], feet: 0 }))).toBe('0 Waiting room'); // in front of the building, at its door
});

test('rooms are got ready as long as there is memory, and those furthest away make place for nearer ones', () => {
  const run = (near: string[], had: Map<string, number>, most: number, size = 10) => { const did: string[] = []; for (let k = 0; k < 50; k++) { const { next, off } = nextOf(near, (r) => (had.has(r) ? { bytes: had.get(r)!, done: true } : undefined), most); for (const r of off) { had.delete(r); did.push(`-${r}`); } if (!next) return did; had.set(next, size); did.push(next); } throw new Error('it never ends'); };
  const had = new Map<string, number>();
  expect(run(['a', 'b', 'c', 'd'], had, 100)).toEqual(['a', 'b', 'c', 'd']); // enough for all
  expect(run(['a', 'b', 'c', 'd'], new Map(), 15)).toEqual(['a', 'b']); // the next one is begun as long as there is some left
  expect(run(['d', 'c', 'b', 'a'], new Map([['a', 10], ['b', 10]]), 15)).toEqual(['-a', 'd', '-b', 'c']); // one went to the other end
  expect(run(['a', 'b'], new Map([['b', 99]]), 15)).toEqual(['-b', 'a', 'b']); // the room one is in always has it
  const old = new Map([['a', { bytes: 10, done: false }], ['b', { bytes: 10, done: true }]]);
  expect(nextOf(['a', 'b'], (r) => old.get(r), 100)).toEqual({ next: 'a', off: [] }); // painted anew
  expect(nextOf(['a'], (r) => old.get(r), 5)).toEqual({ next: 'a', off: [] });
});
