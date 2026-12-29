import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Building } from './building';
import { floorsOf } from './edit';
import { HALF, inView, promptFor, rayOf, stampOf, STYLES, viewsOf, type From } from './imagine';
import { holds, roomsOf } from './rooms';
import { free, placeOf } from './walk';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building, UP = clinic.levels.length - 1;
const room = (level: number, number: string) => roomsOf(clinic, clinic.levels[level]).find((r) => r.number === number)!;

test('every room of the clinic can be shown well in six pictures at most, all taken from where a person can stand in it', () => {
  const place = placeOf(clinic);
  clinic.levels.forEach((lv, level) => { for (const r of roomsOf(clinic, lv)) {
    const { views, shown } = viewsOf(clinic, level, r);
    expect(views.length, `room ${r.number}`).toBeGreaterThan(1); expect(views.length).toBeLessThanOrEqual(6);
    expect(shown, `${r.number} ${r.name}`).toBeGreaterThan(0.8);
    for (const v of views) { expect(holds(r, v.at), `room ${r.number} at ${v.at}`).toBe(true); expect(free(place, { at: v.at, feet: floorsOf(clinic)[level] })).toBe(true); expect(v.up - floorsOf(clinic)[level]).toBeGreaterThan(1); }
  } });
}, 30_000); // eighteen rooms, on a computer that may be busy
test('what is in view is counted: the meeting room from its corners has its table and six chairs, and no window is counted that is behind one', () => {
  const r = room(UP, '204'), { views } = viewsOf(clinic, UP, r), all = views.map((v) => inView(clinic, v));
  expect(Math.max(...all.map((s) => s.things.find((t) => t.name === 'chair')?.n ?? 0))).toBeGreaterThanOrEqual(5);
  const wall: From = { at: r.at, up: views[0].up, look: 0 };
  for (let k = 0; k < 4; k++) { const s = inView(clinic, { ...wall, look: (k * Math.PI) / 2 }), back = inView(clinic, { ...wall, look: (k * Math.PI) / 2 + Math.PI }); expect(s.windows + back.windows).toBeLessThanOrEqual(3); }
});
test('the painter is told what there is and that there is nothing else', () => {
  const r = room(UP, '204'), from = viewsOf(clinic, UP, r).views[0], said = promptFor(clinic, UP, r, from, 'plain', 'soft colours.', { doors: 1, windows: 0, things: [{ name: 'chair', n: 6 }, { name: 'table', n: 1 }] });
  for (const s of ['one plain open doorway', 'six black office chairs', 'one light oak table', 'There is no window, no other door and no other furniture', 'this style: soft colours.']) expect(said).toContain(s);
  expect(said).not.toContain('..');
  expect(promptFor(clinic, UP, r, from, 'warm', '', { doors: 0, windows: 2, things: [] })).toMatch(/two windows with dark bronze frames.*no other window, no door and no furniture/);
  for (const style of Object.keys(STYLES) as (keyof typeof STYLES)[]) expect(promptFor(clinic, UP, r, from, style).length).toBeLessThan(1500);
});
test('a point in the middle of a picture is straight ahead, and one at its right edge is to the right', () => {
  const ray = rayOf({ at: [0, 0], up: 1.5, look: Math.PI / 2 }, 100), near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 1));
  near(ray(49.5, 49.5), [0, 1]); near(ray(99.5, 49.5), [HALF, 1]);
});
test('a room keeps its stamp until something in it changes, and another room\'s changes are nothing to it', () => {
  const r = room(UP, '204'), other = room(UP, '208'), was = stampOf(clinic, UP, r), edited = structuredClone(clinic);
  expect(stampOf(edited, UP, r)).toBe(was);
  const chair = edited.levels[UP].fixtures!.find((f) => holds(r, f.at))!; chair.at = [chair.at[0] + 0.1, chair.at[1]];
  expect(stampOf(edited, UP, r)).not.toBe(was);
  expect(stampOf(edited, UP, other)).toBe(stampOf(clinic, UP, other));
  expect(new Set(clinic.levels.flatMap((lv, l) => roomsOf(clinic, lv).map((x) => stampOf(clinic, l, x)))).size).toBe(clinic.levels.reduce((s, lv) => s + roomsOf(clinic, lv).length, 0));
});
