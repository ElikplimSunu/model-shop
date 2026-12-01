import { act, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { pretty, SAMPLES } from '@/lib/building';
import Buildings from './page';

// The 3D view needs WebGL, which jsdom lacks: stand in with the props the page passes it.
vi.mock('../components/BuildingViewer', () => ({
  default: ({ b, roof, hidden }: { b: { name: string }; roof: boolean; hidden: number }) => <p data-testid="view">{`${b.name}|roof ${roof}|hidden ${hidden}`}</p>,
}));
vi.mock('../components/DrawingUpload', () => ({ default: () => null }));

type Page = Record<string, (...a: unknown[]) => Record<string, unknown>>;
const page = () => (window as unknown as { ModelShop: { page: Page } }).ModelShop.page;
/** Call a page method the way the assistant does, and let React redraw before looking. */
const run = (name: string, ...args: unknown[]) => { let out: Record<string, unknown> = {}; act(() => { out = page()[name](...args); }); return out; };
const numbers = () => (screen.getByLabelText('The building as numbers') as HTMLTextAreaElement).value;
const view = () => screen.getByTestId('view').textContent;

test('the assistant works the Buildings page through its own rules, and can undo', () => {
  const { unmount } = render(<Buildings />);
  expect(page().getState()).toMatchObject({ sample: SAMPLES[0].name, view: { roof_on: true, floors_shown: 1, floors: 1 } });

  // a sample by its exact name; an unknown name changes nothing
  expect(run('showSample', SAMPLES[2].name)).toMatchObject({ sample: SAMPLES[2].name, view: { floors: 2 } });
  expect(view()).toBe(`${SAMPLES[2].name}|roof true|hidden 0`);
  expect(page().showSample('Castle')).toMatchObject({ ok: false });
  expect(numbers()).toBe(pretty(SAMPLES[2]));

  // the view: roof off and the bottom floor only; floors past the top are refused
  run('setView', { roof: false, floors: 1 });
  expect(view()).toBe(`${SAMPLES[2].name}|roof false|hidden 1`);
  expect(page().setView({ floors: 3 })).toMatchObject({ ok: false });

  // new numbers pass the Numbers box's own check; a bad building changes nothing
  const taller = { ...SAMPLES[2], levels: SAMPLES[2].levels.map((l, i) => (i ? l : { ...l, height: 3.2 })) };
  expect(run('setBuilding', JSON.stringify(taller))).toMatchObject({ levels: [{ height_m: 3.2 }, {}], sample: null });
  expect(numbers()).toBe(pretty(taller));
  const bad = page().setBuilding(JSON.stringify({ ...taller, wallThickness: 0 }));
  expect(bad).toMatchObject({ ok: false });
  expect(String(bad.reason)).toMatch(/wallThickness/);
  expect(numbers()).toBe(pretty(taller));

  // undo walks back through the assistant's changes, roof and floors included, then says there is nothing left
  run('undo');
  expect(numbers()).toBe(pretty(SAMPLES[2]));
  expect(view()).toBe(`${SAMPLES[2].name}|roof false|hidden 1`);
  run('undo');
  expect(numbers()).toBe(pretty(SAMPLES[0]));
  expect(view()).toBe(`${SAMPLES[0].name}|roof true|hidden 0`);
  expect(page().undo()).toMatchObject({ ok: false });

  // a model can send several calls in one reply, with no redraw between them: each sees the one before
  let seen: Record<string, unknown> = {};
  act(() => { page().showSample(SAMPLES[2].name); page().setView({ floors: 1 }); seen = page().getState(); });
  expect(seen).toMatchObject({ sample: SAMPLES[2].name, view: { floors_shown: 1, floors: 2 } });
  expect(view()).toBe(`${SAMPLES[2].name}|roof true|hidden 1`);

  // leaving the page takes the object away, so the actions refuse instead of acting on nothing
  unmount();
  expect((window as unknown as { ModelShop?: unknown }).ModelShop).toBeUndefined();
});
