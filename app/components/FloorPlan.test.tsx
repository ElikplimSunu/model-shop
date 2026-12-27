import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, test } from 'vitest';
import { area, runOf, SAMPLES, wallsOf, type Building, type Point } from '@/lib/building';
import { planOf } from '@/lib/plan';
import { roomsOf } from '@/lib/rooms';
import FloorPlan, { type Picked } from './FloorPlan';
import FloorRooms from './FloorRooms';

const clinic = JSON.parse(readFileSync('public/samples/clinic.json', 'utf8')) as Building;
const ALL = [...SAMPLES, clinic];
window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;

test('the walls on the plan are the walls in the numbers, cut exactly at their openings', () => {
  for (const b of ALL) for (const lv of b.levels) {
    const plan = planOf(b, lv), walls = wallsOf(lv), holes = lv.openings ?? [];
    expect(plan.doors.length + plan.windows.length).toBe(holes.length);
    walls.forEach((w, i) => {
      const t = w.thickness ?? b.wallThickness, sum = (s: typeof plan.solid) => s.filter((p) => p.wall === i).reduce((a, p) => a + area(p.corners), 0);
      const open = holes.filter((o) => o.wall === i).reduce((a, o) => a + o.width, 0);
      expect(sum(plan.solid)).toBeCloseTo((w.length + runOf(w, t)[0] + runOf(w, t)[1] - open) * t, w.bow ? 1 : 6); // a curve is drawn in short straight lines: curves.test.ts
      expect(sum([...plan.doors, ...plan.windows])).toBeCloseTo(open * t, w.bow ? 1 : 6);
    });
  }
});

/** Area of a drawn path in square pixels: its outer ring less its holes. */
const drawn = (d: string) => {
  const rings = d.split('Z').filter(Boolean).map((r) => area(r.slice(1).split('L').map((p) => p.split(' ').map(Number) as Point)));
  return rings[0] - rings.slice(1).reduce((s, a) => s + a, 0);
};

test('a door that swings out past the building stays on the plan, at any size', () => {
  let past = 0;
  for (const b of ALL) b.levels.forEach((lv, level) => {
    for (const zoom of [1, 2, 4]) {
      const { container, unmount } = render(<FloorPlan b={b} level={level} rule="faces" picked={null} onPick={() => {}} zoom={zoom} />);
      const svg = container.querySelector('svg')!, numbers = (d: string) => [...d.matchAll(/(?:M|L|A\S+ \S+ 0 0 \d )(\S+?) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
      const wall = numbers(container.querySelector('.wall')!.getAttribute('d')!), leaf = numbers(container.querySelector('.leaf')!.getAttribute('d')!);
      const right = Math.max(...wall.map(([x]) => x));
      for (const [x, y] of leaf) { expect(x >= 0 && y >= 0 && x <= +svg.getAttribute('width')! && y <= +svg.getAttribute('height')!, `${b.name}, ${lv.name}, ${x} ${y}`).toBe(true); if (x > right) past++; }
      unmount();
    }
  });
  expect(past).toBeGreaterThan(0); // or nothing was tried
});

test('every room is drawn to scale: its shape on the plan has the area in the list', () => {
  for (const b of ALL) b.levels.forEach((lv, level) => {
    const { container, unmount } = render(<FloorPlan b={b} level={level} rule="faces" picked={null} onPick={() => {}} zoom={2} />);
    const shapes = [...container.querySelectorAll('.space')].map((p) => drawn(p.getAttribute('d')!)), rooms = roomsOf(b, lv);
    expect(shapes).toHaveLength(rooms.length);
    const scale = shapes[0] / rooms[0].area; // one scale for the whole floor
    shapes.forEach((s, i) => expect(s / scale / rooms[i].area).toBeCloseTo(1, 2));
    unmount();
  });
});

function Both({ b }: { b: Building }) {
  const [picked, setPicked] = useState<Picked>(null);
  return <><FloorPlan b={b} level={0} rule="faces" picked={picked} onPick={setPicked} zoom={1} /><FloorRooms b={b} level={0} rule="faces" open picked={picked} onPick={setPicked} /></>;
}
const room = (name: RegExp) => [...document.querySelectorAll('.plan [data-room]')].find((g) => name.test(g.getAttribute('aria-label')!))!;
const row = (name: RegExp) => [...document.querySelectorAll('.rooms td button')].find((r) => name.test(r.textContent!))!;

test('a room picked in one place is picked in the other, by mouse and by keyboard', () => {
  render(<Both b={clinic} />);
  act(() => (row(/Corridor/) as HTMLElement).click());
  expect(room(/Corridor/).getAttribute('aria-pressed')).toBe('true');
  act(() => { fireEvent.click(room(/Waiting room/)); });
  expect(row(/Waiting room/).getAttribute('aria-pressed')).toBe('true');
  expect(row(/Corridor/).getAttribute('aria-pressed')).toBe('false');
  fireEvent.keyDown(room(/Waiting room/), { key: 'ArrowDown' }); // the next one in the list
  expect(row(/Consulting 1/).getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelectorAll('.plan [data-room][tabindex="0"]')).toHaveLength(1);
  fireEvent.keyDown(room(/Consulting 1/), { key: 'Escape' });
  expect(document.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
});

test('a room to check stands out on the plan and in the list, and no other does', () => {
  const b = structuredClone(clinic), labels = b.levels[0].rooms!, at = labels[1].at;
  labels.push({ name: 'Store', number: 'G99', at: [at[0] + 0.3, at[1]] }); // two names in one room
  render(<Both b={b} />);
  expect([...document.querySelectorAll('.plan [data-check]')].map((g) => g.getAttribute('aria-label'))).toEqual([expect.stringMatching(/Store.*to check/)]);
  expect([...document.querySelectorAll('.rooms [data-check]')].map((r) => r.textContent)).toEqual([expect.stringMatching(/Store/)]);
  expect(screen.getByText('1 to check')).toBeTruthy();
});

test('a door is drawn with its swing when it is known, and as a dashed gap when it is not', () => {
  const b = structuredClone(clinic), door = b.levels[0].openings!.find((o) => o.door === 'single')!;
  const count = () => {
    const { container, unmount } = render(<FloorPlan b={b} level={0} rule="faces" picked={null} onPick={() => {}} zoom={2} />);
    const n = [container.querySelector('.leaf')!.getAttribute('d')!.split('A').length - 1, container.querySelector('.door')!.getAttribute('d')!.split('M').length - 1];
    unmount();
    return n;
  };
  expect(count()).toEqual([11, 0]); // nine single doors and a double one
  delete door.hinge;
  expect(count()).toEqual([10, 2]);
});
