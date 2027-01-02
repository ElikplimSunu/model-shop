import { readFileSync } from 'node:fs';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { FIRST, pretty, SAMPLES } from '@/lib/building';
import { CATALOG } from '@/lib/furnish';
import { FINISHES, SIDES } from '@/lib/surfaces';
import { registerActions } from '../../public/site-actions.js';
import { tab } from '../tab';
import Buildings from './page';

beforeEach(() => { tab.open = null; tab.undo = []; }); // each test is a tab of its own

// The 3D view needs WebGL, which jsdom lacks: stand in with the props the page passes it.
vi.mock('../components/BuildingViewer', () => ({
  default: ({ b, roof, hidden, ref }: { b: { name: string }; roof: boolean; hidden: number; ref: React.RefObject<unknown> }) => <p data-testid="view" ref={() => { ref.current = { walkTo: (name: string) => ({ ok: true, to: name, floor: 'Kitchen floor', metres: 7, of: b.name }), imagine: async (on: boolean) => ({ ok: true, imagined: on }) }; }}>{`${b.name}|roof ${roof}|hidden ${hidden}`}</p>,
}));
let read: (b: unknown, id: string) => void = () => {};
let deleted: (id: string) => void = () => {};
let status: (r: unknown, id: string | null) => void = () => {};
vi.mock('../components/DrawingUpload', () => ({ default: ({ onBuilding, onDeleted, onStatus }: { onBuilding: typeof read; onDeleted: typeof deleted; onStatus: typeof status }) => { read = onBuilding; deleted = onDeleted; status = onStatus; return null; } }));

type Page = Record<string, (...a: unknown[]) => Record<string, unknown>>;
const page = () => (window as unknown as { ModelShop: { page: Page } }).ModelShop.page;
/** Call a page method the way the assistant does, and let React redraw before looking. */
const run = (name: string, ...args: unknown[]) => { let out: Record<string, unknown> = {}; act(() => { out = page()[name](...args); }); return out; };
const numbers = () => (screen.getByLabelText('The building as numbers') as HTMLTextAreaElement).value;
const view = () => screen.getByTestId('view').textContent;

test('the assistant shows the rooms imagined or plain, and passes on what is made up', async () => {
  render(<Buildings />);
  let said; await act(async () => { said = await page().setView({ roof: false, imagined: true }); });
  expect(said).toEqual({ view: { roof_on: false, floors_shown: 2, floors: 2 }, ok: true, imagined: true });
});

test('the way is asked of the building that was just shown, also by who asks before it is drawn', async () => {
  render(<Buildings />);
  await act(async () => { page().showSample(SAMPLES[2].name); expect(page().takeTo('Kitchen')).toMatchObject({ ok: true, of: SAMPLES[2].name }); });
});

test('the assistant works the Buildings page through its own rules, and can undo', () => {
  const { unmount } = render(<Buildings />);
  expect(page().getState()).toMatchObject({ sample: SAMPLES[FIRST].name, view: { roof_on: true, floors_shown: 2, floors: 2 } });

  // a sample by its exact name; an unknown name changes nothing
  expect(run('showSample', SAMPLES[2].name)).toMatchObject({ sample: SAMPLES[2].name, view: { floors: 2 } });
  expect(view()).toBe(`${SAMPLES[2].name}|roof true|hidden 0`);
  expect(page().showSample('Castle')).toMatchObject({ ok: false });
  expect(numbers()).toBe(pretty(SAMPLES[2]));

  // the view: roof off and the bottom floor only; floors past the top are refused
  run('setView', { roof: false, floors: 1 });
  expect(view()).toBe(`${SAMPLES[2].name}|roof false|hidden 1`);
  expect(page().setView({ floors: 3 })).toMatchObject({ ok: false });
  expect(run('takeTo', 'Kitchen')).toEqual({ ok: true, to: 'Kitchen', floor: 'Kitchen floor', metres: 7, of: SAMPLES[2].name }); // what the view found is passed on as it is

  // new numbers pass the Numbers box's own check; a bad building changes nothing
  const taller = { ...SAMPLES[2], levels: SAMPLES[2].levels.map((l, i) => (i ? l : { ...l, height: 3.2 })) };
  expect(run('setBuilding', JSON.stringify(taller))).toMatchObject({ levels: [{ height_m: 3.2 }, {}], sample: null });
  expect(numbers()).toBe(pretty(taller));
  const bad = page().setBuilding(JSON.stringify({ ...taller, wallThickness: 0 }));
  expect(bad).toMatchObject({ ok: false });
  expect(String(bad.reason)).toMatch(/wallThickness/);
  expect(numbers()).toBe(pretty(taller));

  // a surface for a room by its name, or for all of its kind; what is not there changes nothing, and undo takes it back
  const surface = page().setSurface as (ask: object) => object;
  act(() => { expect(surface({ room: 'kitchen', side: 'floor', surface: 'oak' })).toEqual({ ok: true, side: 'floor', surface: 'Oak boards', rooms: ['Kitchen'] }); });
  expect(JSON.parse(numbers()).levels[0].finishes).toEqual([{ at: expect.any(Array), floor: 'oak' }]);
  expect(page().getState()).toMatchObject({ surfaces: [{ room: 'Kitchen', floor: 'Oak boards' }] });
  for (const wrong of [{ room: 'Cellar', side: 'floor', surface: 'oak' }, { room: 'Kitchen', side: 'floor', surface: 'brick' }, { room: 'Kitchen', side: 'door', surface: 'oak' }]) expect(surface(wrong)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Nothing changed\. /) });
  run('undo');
  expect(numbers()).toBe(pretty(taller));

  // furniture in words: each piece finds its own place, only what is there comes out, and undo takes it back
  const put = page().furnish as (ask: object) => object, there = () => JSON.parse(numbers()).levels[0].fixtures?.length ?? 0, had = there();
  act(() => { expect(put({ room: 'living room', thing: 'Plant', count: 2 })).toEqual({ ok: true, room: 'Living room', thing: 'Plant', done: 2, now: 2 }); });
  expect(there()).toBe(had + 2);
  expect(page().getState()).toMatchObject({ furniture: { 'Living room': { Plant: 2 } } });
  act(() => { expect(put({ room: 'living room', thing: 'Plant', count: 5, take_out: true })).toEqual({ ok: true, room: 'Living room', thing: 'Plant', done: 2, now: 0, note: 'There were no more of them.' }); });
  for (const wrong of [{ room: 'Cellar', thing: 'Desk' }, { room: 'living room', thing: 'Plant', take_out: true }]) expect(put(wrong)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Nothing changed\. /) });
  run('undo'); run('undo');
  expect(numbers()).toBe(pretty(taller));

  // one number named by its place: the rest stays, the same rules hold, and a place that is not there changes nothing
  expect(run('changeNumbers', [{ at: 'levels.0.height', to: 3.4 }])).toMatchObject({ levels: [{ height_m: 3.4 }, {}] });
  expect(numbers()).toBe(pretty({ ...taller, levels: taller.levels.map((l, i) => (i ? l : { ...l, height: 3.4 })) }));
  run('undo');
  for (const changes of [[{ at: 'levels.7.height', to: 3 }], [{ at: 'levels.0.name', to: 3 }], [{ at: '__proto__.x', to: 3 }], [{ at: 'levels.0.height', to: 3 }, { at: 'wallThickness', to: 0 }]])
    expect(page().changeNumbers(changes)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Nothing changed\. /) });
  expect(numbers()).toBe(pretty(taller));

  // the page's own numbers come only when asked for: a building's are longer than all the rest
  expect(page().getState()).not.toHaveProperty('building');
  expect(page().getState({ numbers: true })).toMatchObject({ building: taller });

  // undo walks back through the assistant's changes, roof and floors included, then says there is nothing left
  run('undo');
  expect(numbers()).toBe(pretty(SAMPLES[2]));
  expect(view()).toBe(`${SAMPLES[2].name}|roof false|hidden 1`);
  run('undo');
  expect(numbers()).toBe(pretty(SAMPLES[FIRST]));
  expect(view()).toBe(`${SAMPLES[FIRST].name}|roof true|hidden 0`);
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

test('rooms in words become the building on screen, which says so, can be drawn again with a change, and goes back in one step', () => {
  render(<Buildings />);
  const room = (name: string, x: number, width: number) => ({ name, x, y: 0, width, depth: 4 }), ask = { name: 'Cabin', floors: [{ rooms: [room('Living room', 0, 5), room('Bedroom', 5, 3)] }] };
  expect(run('drawRooms', ask)).toMatchObject({ ok: true, name: 'Cabin', floors: [{ doors: 2, windows: 2, rooms: [{ name: 'Bedroom', area_m2: 12 }, { name: 'Living room', area_m2: 20 }] }], assumed: expect.arrayContaining(['Front door: assumed in Living room.']) });
  expect(view()).toBe('Cabin|roof false|hidden 0');
  expect(screen.getAllByText('Drawn by the assistant from your words · check it').length).toBeGreaterThan(0);
  expect(page().getState()).toMatchObject({ name: 'Cabin', drawn_from: ask, sample: null, read_from_a_drawing: false });
  expect(page().drawRooms({ ...ask, floors: [{ rooms: [room('Living room', 0, 5), room('Bedroom', 4, 3)] }] })).toEqual({ ok: false, reason: 'Nothing changed. Ground floor: Bedroom and Living room are in the same place, by 1 m along x and 4 m along y.' });
  expect(run('drawRooms', { ...ask, asked: 'A cabin with one bedroom, and take me to the bedroom' })).toMatchObject({ shown: 'from inside, on foot', way: { to: 'Bedroom', metres: 7 }, answer_to_give: 'Drawn: Cabin. Ground floor, 35.6 m² with its walls: Bedroom 12 m², Living room 20 m². It opens at https://elikplimsunu.github.io/model-shop/#draw=Cabin/Living+room,5,4,0,0;Bedroom,3,4,5,0' }); // the sizes that were built, and the link whole
  run('undo');
  run('changeNumbers', [{ at: 'levels.0.height', to: 3 }]);
  expect(page().getState()).not.toHaveProperty('drawn_from'); // drawn again from the words, it would lose that
  run('undo');
  expect(page().getState()).toHaveProperty('drawn_from');
  run('undo');
  expect(view()).toBe(`${SAMPLES[FIRST].name}|roof true|hidden 0`);
  expect(screen.queryByText(/Drawn by the assistant/)).toBeNull();
});

test('the sample drawing opens its saved reading, and the page says how it was read', async () => {
  const saved = JSON.parse(readFileSync('public/samples/clinic-drawing/building.json', 'utf8'));
  const fetched = vi.fn(async (url: string) => (url.endsWith('/samples/clinic-drawing/building.json') ? Response.json(saved) : new Response('', { status: 404 })));
  vi.stubGlobal('fetch', fetched);
  render(<Buildings />);
  expect(screen.getAllByText('An example, built from measurements · no AI')).toHaveLength(2); // under its name, and in the title block
  await act(async () => { screen.getByRole('button', { name: /Try the sample drawing/ }).click(); });
  expect(numbers()).toBe(pretty(saved));
  expect(view()).toBe(`${saved.name}|roof true|hidden 0`);
  expect(screen.getAllByText(/lines · no AI · check it/)).toHaveLength(2);
  expect(screen.getByText(/on 26 December 2026 with no AI/)).toBeTruthy();
  const rooms = screen.getAllByText(/^9 rooms, /); // one list for each floor
  expect(rooms).toHaveLength(2);
  expect(rooms[1].parentElement!.textContent).toMatch(/201 Open office39\.\d m².*209 WC5\.\d m²/);
  expect(page().getState()).toMatchObject({ read_from_a_drawing: true, numbers_box_problems: [] });

  // choosing a sample building again leaves nothing of the drawing on the page
  run('showSample', SAMPLES[0].name);
  expect(screen.queryByText(/on 26 December 2026 with no AI/)).toBeNull();
  vi.unstubAllGlobals();
});

test('a drawing that must not leave this computer is not shown to the assistant', () => {
  render(<Buildings />);
  act(() => read({ ...SAMPLES[2], name: 'Secret house' }, 'lines-abc123'));
  expect(view()).toMatch(/^Secret house/);
  expect(screen.getAllByText(/no AI · check it/)).toHaveLength(2);
  // every action the assistant really has (public/site-actions.js), with good and bad arguments: none tells anything
  const actions: Record<string, (a: object) => unknown> = {};
  let samples: unknown, surfaces: unknown;
  registerActions({ register: (a: { name: string; execute: (a: object) => unknown; inputSchema: { properties: { name?: { enum?: string[] }; surface?: { description: string }; thing?: { description: string } } } }) => { actions[a.name] = a.execute; if (a.name === 'set_surface') surfaces = a.inputSchema.properties.surface; if (a.name === 'furnish') expect(a.inputSchema.properties.thing?.description).toBe(`${CATALOG.map((c) => c.name).join(', ')}, or one of your_objects.`); if (a.name === 'show_sample') samples = a.inputSchema.properties.name?.enum; } });
  expect(samples).toEqual(SAMPLES.map((s) => s.name));
  expect(surfaces).toMatchObject({ type: 'string', description: `${SIDES.map((s) => `${s}: ${Object.keys(FINISHES[s]).join(', ')}`).join('; ')}. usual: back to what is assumed.` });
  expect(Object.keys(actions).sort()).toEqual(['change_numbers', 'draw_rooms', 'furnish', 'get_building', 'get_reading', 'set_building', 'set_surface', 'set_view', 'show_sample', 'take_to', 'undo']);
  const ask = (name: string, args: object = {}) => { let out: unknown; act(() => { out = actions[name](args); }); return JSON.stringify(out); };
  for (const seen of [ask('get_building'), ask('set_view', { roof: false }), ask('set_view', { floors: 99 }), ask('take_to', { place: 'Kitchen' }), ask('set_surface', { room: 'Kitchen', side: 'floor', surface: 'oak' }), ask('set_surface', { room: 'Nowhere', side: 'floor', surface: 'oak' }), ask('furnish', { room: 'Kitchen', thing: 'Desk' }), ask('furnish', { room: 'Nowhere', thing: 'Desk' }), ask('undo'), ask('set_building', { building: '{}' }), ask('change_numbers', { changes: [{ at: 'levels.0.height', to: 3 }] }), ask('change_numbers', { changes: [{ at: 'levels.9.height', to: 3 }] }), ask('get_building', { numbers: true, floor: 1 }), ask('show_sample', { name: 'x' })])
    expect(seen).not.toMatch(/Secret|Kitchen|height_m|area_m2|from 1 to/);
  status({ lines: true, stage: 'read', log: ['12:00:00 Secret house, Kitchen'], floors: [{ name: 'Kitchen', state: 'walls', note: '' }], warning: 'Secret' }, 'abc123');
  expect(ask('get_reading')).not.toMatch(/Secret|Kitchen|length_m|floors|from_a_drawing/);
  status(null, 'abc124'); // just opened, and not known yet whether it is a private one
  expect(ask('get_reading')).toMatch(/"state":"opening"/);
  status(null, null);
  expect(ask('get_building')).toMatch(/"private":true/);
  ask('show_sample', { name: SAMPLES[0].name }); // away from it and back with undo: still closed
  expect(ask('undo')).toMatch(/"private":true/);
  expect(view()).toMatch(/^Secret house/);
  act(() => read({ ...SAMPLES[2], name: 'Open house' }, 'abc123')); // read by the cloud model already: nothing to hide
  expect(JSON.stringify(page().getState())).toMatch(/Open house.*"name":"Kitchen","number":null,"area_m2":/);
});

test('the assistant hears how far a reading is, its warnings and what to check first, and starts nothing', async () => {
  const saved = JSON.parse(readFileSync('public/samples/clinic-drawing/building.json', 'utf8'));
  const { unmount } = render(<Buildings />);
  const fetched = vi.fn(async () => new Response('', { status: 404 })); vi.stubGlobal('fetch', fetched);
  const get = () => page().getReading() as { on_screen: Record<string, unknown>; upload_panel: Record<string, unknown> };
  expect(get()).toMatchObject({ on_screen: { from_a_drawing: false }, upload_panel: { state: 'empty' } });

  // on its way: asked about the floors, then being read
  const floors = [{ name: 'Ground floor', level: 0, state: 'waiting', note: '' }, { name: 'First floor', level: 3, state: 'waiting', note: '' }];
  status({ lines: false, stage: 'confirm', estimate: 1, floors, warning: 'The scale could not be measured reliably', left_out: [{ name: 'Roof plan', why: 'no grid' }] }, 'm1');
  expect(get().upload_panel).toMatchObject({ state: 'waiting for the visitor to choose floors', cost_to_read_all_usd: 1, next_step: expect.stringMatching(/Only the visitor/), warnings: ['The scale could not be measured reliably', 'Roof plan could not be measured: no grid'] });
  status({ lines: false, stage: 'read', cost: 0.42, log: ['12:00:00 Step 3 and 4: reading 2 floors'], floors: [{ ...floors[0], state: 'done', doubts: ['door D3'] }, floors[1]] }, 'm1');
  expect(get().upload_panel).toMatchObject({ state: 'reading', doing_now: 'Step 3 and 4: reading 2 floors', spent_usd: 0.42, is_the_building_on_screen: false, floors: [{ state: 'read', not_sure_of: ['door D3'] }, { state: 'waiting' }] });

  // read: the parts with little to back them, the longest walls first, then doors, then windows
  const b = { ...saved, levels: saved.levels.map((lv: { walls: unknown[]; openings: object[] }, i: number) => (i ? lv : { ...lv,
    walls: lv.walls.map((w) => { const [p, q, t] = w as [number[], number[], number]; return [p, q, t, { from: 'lines', sure: false }]; }), openings: lv.openings.map((o) => ({ ...o, sure: false })) })) };
  act(() => read(b, 'm1'));
  status({ lines: false, done: true, cost: 0.9, floors: [] }, 'm1');
  fetched.mockClear(); // the page itself may look for other readings to compare with
  const seen = get(), first = seen.on_screen.check_first as { what: string; length_m: number; why: string }[];
  expect(seen).toMatchObject({ on_screen: { from_a_drawing: true, floors: [{ page: 1, sheet: 'A-101' }, { page: 2, sheet: 'A-102', to_check: 0 }] }, upload_panel: { state: 'finished', is_the_building_on_screen: true } });
  expect(first).toHaveLength(10);
  expect(first[0].what).toBe('Inside wall');
  const lengths = first.filter((p) => p.what === 'Inside wall').map((p) => p.length_m);
  expect(lengths).toEqual([...lengths].sort((x, y) => y - x));
  expect(seen.on_screen.to_check).toBe(b.levels[0].walls.length + b.levels[0].openings.length);
  expect(fetched).not.toHaveBeenCalled();
  vi.unstubAllGlobals(); unmount();
});

test('a deleted drawing leaves the screen, and undo cannot bring it back', () => {
  const { unmount } = render(<Buildings />);
  act(() => read({ ...SAMPLES[2], name: 'Gone house' }, 'mabc1234-00000001'));
  run('setBuilding', JSON.stringify({ ...SAMPLES[2], name: 'Gone house, changed' }));
  act(() => deleted('mabc1234-00000002')); // another drawing: this one stays
  expect(view()).toMatch(/^Gone house, changed/);
  run('showSample', SAMPLES[1].name);
  act(() => deleted('mabc1234-00000001')); // it is only in undo now
  expect(run('undo')).toMatchObject({ ok: false });
  expect(view()).toMatch(new RegExp(`^${SAMPLES[1].name}`));

  act(() => read({ ...SAMPLES[2], name: 'Gone house' }, 'mabc1234-00000001'));
  act(() => deleted('mabc1234-00000001')); // it is on screen
  expect(view()).toMatch(new RegExp(`^${SAMPLES[FIRST].name}`));
  expect(numbers()).not.toMatch(/Gone house/);
  unmount();
});

test('another page of the app is opened and left again: the building is as it was', () => {
  const first = render(<Buildings />);
  run('showSample', SAMPLES[2].name);
  run('setView', { roof: false, floors: 1 });
  run('setBuilding', JSON.stringify({ ...SAMPLES[2], name: 'Mine' }));
  const was = [view(), numbers()];
  first.unmount();
  render(<Buildings />);
  expect([view(), numbers()]).toEqual(was);
  run('undo'); // and the way back is still there
  expect(numbers()).toBe(pretty(SAMPLES[2]));
});
