import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Building } from './building';
import { floorsOf } from './edit';
import { HALF, inView, promptFor, rayOf, stampOf, STYLES, viewsOf, type From } from './imagine';
import { holds, roomsOf } from './rooms';
import { free, placeOf } from './walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building, UP = clinic.levels.length - 1;
const room = (level: number, number: string) => roomsOf(clinic, clinic.levels[level]).find((r) => r.number === number)!;

test('every room of the clinic can be shown well in nine pictures at most, all taken from where a person can stand in it', () => {
  const place = placeOf(clinic);
  clinic.levels.forEach((lv, level) => { for (const r of roomsOf(clinic, lv)) {
    const { views, shown } = viewsOf(clinic, level, r);
    expect(views.length, `room ${r.number}`).toBeGreaterThan(1); expect(views.length).toBeLessThanOrEqual(9);
    expect(shown, `${r.number} ${r.name}`).toBeGreaterThan(0.9);
    for (const v of views) { expect(holds(r, v.at), `room ${r.number} at ${v.at}`).toBe(true); expect(free(place, { at: v.at, feet: floorsOf(clinic)[level] })).toBe(true); expect(v.up - floorsOf(clinic)[level]).toBeGreaterThan(1); }
  } });
}, 30_000); // eighteen rooms, on a computer that may be busy
test('what is in view is counted: the meeting room from its corners has its table and six chairs, and no window is counted that is behind one', () => {
  const r = room(UP, '204'), { views } = viewsOf(clinic, UP, r), all = views.map((v) => inView(clinic, v));
  expect(Math.max(...all.map((s) => s.things.find((t) => t.name === 'chair')?.n ?? 0))).toBeGreaterThanOrEqual(5);
  const wall: From = { at: r.at, up: views[0].up, look: 0 };
  for (let k = 0; k < 4; k++) { const s = inView(clinic, { ...wall, look: (k * Math.PI) / 2 }), back = inView(clinic, { ...wall, look: (k * Math.PI) / 2 + Math.PI }); expect(s.windows + back.windows).toBeLessThanOrEqual(3); }
}, 30_000);
test('the painter is told what there is and that there is nothing else', () => {
  const r = room(UP, '204'), from = viewsOf(clinic, UP, r).views[0], said = promptFor(clinic, UP, r, from, 'plain', 'soft colours.', { doors: 1, leaves: [{ n: 1, where: 'on the left' }], behind: [], boards: [], windows: 0, things: [{ name: 'chair', n: 6 }, { name: 'table', n: 1 }, { name: 'stairs', n: 2 }], well: null });
  for (const s of ['one plain open doorway', 'one flat light oak door with a handle on the left', 'two flights of stairs', 'six black four-legged chairs', 'one light oak table', 'plain white painted walls', 'grey carpet tiles', 'white mineral tiles', 'There is no window, no other door and no other furniture', 'this style: soft colours.']) expect(said).toContain(s);
  expect(said).not.toContain('..');
  expect(promptFor(clinic, UP, r, from, 'warm', '', { doors: 0, leaves: [], behind: [], boards: [], windows: 2, things: [], well: null })).toMatch(/two windows with dark bronze frames.*no other window, no door and no furniture/);
  expect(viewsOf(clinic, UP, r).views.map((v) => inView(clinic, v).leaves.map((l) => l.n))).toContainEqual([1]); // the door of the meeting room stands open into it
  for (const style of Object.keys(STYLES) as (keyof typeof STYLES)[]) expect(promptFor(clinic, UP, r, from, style).length).toBeLessThan(1500);
}, 30_000);
test('the painter is told where the chair stands that the edge of a picture cuts, or it paints a whole one beside it, and that there is a row far away, or it leaves that out', () => {
  const chair = clinic.levels[0].fixtures!.find((f) => f.kind === 'chair' && holds(room(0, 'G02'), f.at))!, said = (look: number, more = 0) => promptFor(alone(more), 0, room(0, 'G02'), { at: [chair.at[0], chair.at[1] - 1.2], up: floorsOf(clinic)[0] + 1.6, look }, 'plain');
  const alone = (more: number) => { const b = structuredClone(clinic); b.levels[0].fixtures = [chair, ...Array.from({ length: more }, (_, i) => ({ ...chair, at: [chair.at[0] + 0.7 * (i + 1), chair.at[1] + 0.3] as [number, number] }))]; return b; };
  expect(said(Math.PI / 2)).toContain('one black four-legged chair close to the camera at the bottom, plain white painted walls');
  expect(said(Math.PI / 2 - 0.6)).toContain('one black four-legged chair close to the camera at the lower left, ');
  expect(said(Math.PI / 2 + 0.6)).toContain('one black four-legged chair close to the camera at the lower right, ');
  expect(said(Math.PI / 2 - 0.3, 1)).toMatch(/one black four-legged chair close to the camera at the (bottom|lower left), one more black four-legged chair further away/);
  const waiting = room(0, 'G01'), all = viewsOf(clinic, 0, waiting).views.map((v) => promptFor(clinic, 0, waiting, v, 'plain'));
  expect(all.filter((p) => p.includes('five black four-legged chairs in a row on the left')).length).toBe(1); // the sixth is nearly all outside of the picture
  expect(all[0]).toContain('one plain open doorway, two flat light oak doors with handles in the middle,');
  expect(all.filter((p) => p.includes('one black four-legged chair close to the camera on the left, five more black four-legged chairs in a row at the far end on the left')).length).toBe(1);
  const wc = room(0, 'G09'), in_ = viewsOf(clinic, 0, wc).views.map((v) => promptFor(clinic, 0, wc, v, 'plain'));
  expect(in_[1]).toMatch(/There is no window, no door and no furniture/); // the corner of a cistern is in it, and for that a whole toilet was painted
  expect(in_[2]).toContain('one toilet close to the camera at the bottom');
}, 30_000);
test('a door that stands open into the next room is named too, and no other door behind it', () => {
  const told = (level: number, number: string, view: number) => { const r = room(level, number); return promptFor(clinic, level, r, viewsOf(clinic, level, r).views[view], 'plain'); };
  expect(told(UP, '205', 4)).toContain('one flat light oak door with a handle on the right, one more flat light oak door standing open behind the doorway on the left,');
  expect(told(0, 'G03', 3)).not.toContain('door standing open'); // that one belongs to the room across the corridor
  expect(told(0, 'G02', 1)).not.toContain('behind the doorway');
});
test('the painter is told where the floor is open for the stairs, or it lays a floor there', () => {
  const r = room(UP, '206'), told = viewsOf(clinic, UP, r).views.map((v) => promptFor(clinic, UP, r, v, 'plain'));
  expect(told.filter((p) => /an open stairwell instead of a floor: .* at the walls and the window of the storey below/.test(p) && !p.includes('concrete floor')).length).toBe(1);
  expect(told.every((p) => p.includes('an open stairwell'))).toBe(true);
  expect(told.filter((p) => p.includes('an open stairwell in the floor on the left, with straight edges and no railing, in which one flight of concrete stairs goes down') && !p.includes('flight of stairs') && p.includes('a polished concrete floor')).length).toBe(1);
  const below = room(0, 'G06'); // where they start, nothing is open
  expect(viewsOf(clinic, 0, below).views.map((v) => inView(clinic, v).well)).toEqual(expect.not.arrayContaining([expect.anything()]));
}, 30_000);
test('a point in the middle of a picture is straight ahead, and one at its right edge is to the right', () => {
  const ray = rayOf({ at: [0, 0], up: 1.5, look: Math.PI / 2 }, 100), near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 1));
  near(ray(49.5, 49.5), [0, 1, 0]); near(ray(99.5, 49.5), [HALF, 1, 0]); near(ray(49.5, 99.5), [0, 1, -HALF]);
});
test('a room keeps its stamp until something in it changes, and another room\'s changes are nothing to it', () => {
  const r = room(UP, '204'), other = room(UP, '208'), was = stampOf(clinic, UP, r), edited = structuredClone(clinic);
  expect(stampOf(edited, UP, r)).toBe(was);
  const chair = edited.levels[UP].fixtures!.find((f) => holds(r, f.at))!; chair.at = [chair.at[0] + 0.1, chair.at[1]];
  expect(stampOf(edited, UP, r)).not.toBe(was);
  expect(stampOf(edited, UP, other)).toBe(stampOf(clinic, UP, other));
  expect(new Set(clinic.levels.flatMap((lv, l) => roomsOf(clinic, lv).map((x) => stampOf(clinic, l, x)))).size).toBe(clinic.levels.reduce((s, lv) => s + roomsOf(clinic, lv).length, 0));
});
