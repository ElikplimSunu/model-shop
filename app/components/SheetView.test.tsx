import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, test } from 'vitest';
import { wallsOf, type Building, type Point } from '@/lib/building';
import { along, ends, remove, type Part } from '@/lib/edit';
import SheetView, { type Tool } from './SheetView';

const read = JSON.parse(readFileSync('public/samples/clinic-drawing/building.json', 'utf8')) as Building;
const sheet = read.levels[0].sheet!, zoom = 4, [w, h] = [640, 480];
const f = Math.min((w - 24) / sheet.size[0], (h - 24) / sheet.size[1]) * zoom; // as the view places the picture
const ox = (Math.max(w, sheet.size[0] * f + 24) - sheet.size[0] * f) / 2, oy = (Math.max(h, sheet.size[1] * f + 24) - sheet.size[1] * f) / 2;
const px = ([x, y]: Point) => ({ clientX: ox + (sheet.at[0] + x * sheet.scale) * f, clientY: oy + (sheet.at[1] - y * sheet.scale) * f, button: 0, pointerId: 1 });

let now: Building, setTool: (t: Tool) => void;
function Page({ start }: { start: Building }) {
  const [b, setB] = useState(start), [part, setPart] = useState<Part | null>(null), [tool, set] = useState<Tool>(null);
  now = b; setTool = set; // eslint-disable-line react-hooks/globals -- the test reads the page's state
  return <><SheetView b={b} level={0} src="x.jpg" zoom={zoom} part={part} setPart={setPart} tool={tool} setTool={set} onEdit={setB} />{(['wall', 'door'] as const).map((t) => <button key={t} onClick={() => setTool(t)}>{t}</button>)}</>;
}
const near = (a: Point, z: Point, by: number) => expect(Math.hypot(a[0] - z[0], a[1] - z[1])).toBeLessThan(by);

test('on the page: a wall and a door deleted with the keyboard, then drawn back, match the exact numbers', () => {
  const l = read.levels[0], n = l.outline.length, i = l.openings!.findIndex((o) => o.kind === 'door' && o.wall >= n && l.openings!.filter((p) => p.wall === o.wall).length === 1);
  const wall = l.openings![i].wall, was = ends(l, { level: 0, kind: 'wall', i: wall }), hole = ends(l, { level: 0, kind: 'opening', i });
  const { container } = render(<Page start={read} />), svg = container.querySelector('svg')!;
  const target = () => container.querySelector(`[data-part="${wall + (l.maybe?.length ?? 0)}"] .hit`)!;
  fireEvent.pointerDown(target(), px(was.from)); fireEvent.pointerUp(svg, px(was.from));
  fireEvent.keyDown(target(), { key: 'Delete' });
  expect(now).toEqual(remove(read, { level: 0, kind: 'wall', i: wall }));

  fireEvent.click(screen.getByText('wall'));
  fireEvent.pointerDown(svg, px([was.from[0] + 0.05, was.from[1] + 0.05]));
  fireEvent.pointerMove(svg, px([was.to[0], was.to[1]])); fireEvent.pointerUp(svg, px([was.to[0] + 0.04, was.to[1] - 0.04]));
  const back = now.levels[0].walls!.at(-1)!;
  near(back[0], was.from, 0.14); near(back[1], was.to, 0.14); // it runs on to the middle line of the walls it meets
  for (const p of back.slice(0, 2) as Point[]) expect(along(was, p).off).toBeLessThan(0.06);

  fireEvent.click(screen.getByText('door'));
  fireEvent.pointerDown(svg, px([(hole.from[0] + hole.to[0]) / 2, (hole.from[1] + hole.to[1]) / 2]));
  const k = now.levels[0].openings!.length - 1, put = ends(now.levels[0], { level: 0, kind: 'opening', i: k });
  near([(put.from[0] + put.to[0]) / 2, (put.from[1] + put.to[1]) / 2], [(hole.from[0] + hole.to[0]) / 2, (hole.from[1] + hole.to[1]) / 2], 0.05);
  expect(now.levels[0].openings![k].wall).toBe(wallsOf(now.levels[0]).length - 1);
});

test('dragging: a click moves nothing, a drag moves a window along its wall by as much as the hand moved', () => {
  const l = read.levels[0], i = l.openings!.findIndex((o) => o.kind === 'window'), part: Part = { level: 0, kind: 'opening', i }, e = ends(l, part);
  const L = Math.hypot(e.to[0] - e.from[0], e.to[1] - e.from[1]), u = [(e.to[0] - e.from[0]) / L, (e.to[1] - e.from[1]) / L], m: Point = [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2];
  const { container } = render(<Page start={read} />), svg = container.querySelector('svg')!, hit = container.querySelector(`[data-part="${(l.maybe?.length ?? 0) + wallsOf(l).length + i}"] .hit`)!;
  fireEvent.pointerDown(hit, px(m)); fireEvent.pointerMove(svg, px([m[0] + 0.01, m[1]])); fireEvent.pointerUp(svg, px(m));
  expect(now).toBe(read);
  const to: Point = [m[0] + u[0] * 0.2, m[1] + u[1] * 0.2];
  fireEvent.pointerDown(hit, px(m)); fireEvent.pointerMove(svg, px(to)); fireEvent.pointerUp(svg, px(to));
  expect(now.levels[0].openings![i].at).toBeCloseTo(l.openings![i].at + 0.2, 2);
  expect(now.levels[0].openings![i]).toMatchObject({ from: 'you', sure: true });
});
