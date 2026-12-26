// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import type { Building } from './building.ts';

// The real routes and real files, in a folder of the test's own. Every test starts as a fresh start of the app.
const sample = readFileSync('public/samples/clinic-drawing/building.json', 'utf8'), root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'model-shop-projects-')));
let api: typeof import('@/app/api/projects/route'), drawings: typeof import('@/app/api/read-drawing/route');
const restart = async () => { vi.resetModules(); vi.spyOn(process, 'cwd').mockReturnValue(root); api = await import('@/app/api/projects/route'); drawings = await import('@/app/api/read-drawing/route'); };
beforeEach(restart);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const file = (id: string, f: string) => path.join(root, '.drawings', id, f);
function drawing(n: number, name: string, status: object = { done: true, sent: {}, lines: true }, building: string | null = sample) {
  const id = `${(Date.now() - 1000 + n).toString(36)}-${String(n).padStart(8, '0')}`;
  mkdirSync(file(id, ''), { recursive: true });
  writeFileSync(file(id, 'input.pdf'), '%PDF-'); writeFileSync(file(id, 'name.txt'), name); writeFileSync(file(id, 'status.json'), JSON.stringify(status));
  if (building) writeFileSync(file(id, 'building.json'), building);
  return id;
}
const get = async (q = '') => (await api.GET(new Request(`http://127.0.0.1/api/projects${q}`))).json();
const post = (what: unknown) => api.POST(new Request('http://127.0.0.1/api/projects', { method: 'POST', body: JSON.stringify(what) }));
const save = (id: string, b: Building) => drawings.POST(new Request(`http://127.0.0.1/api/read-drawing?id=${id}&action=save`, { method: 'POST', body: JSON.stringify(b) }));
const with_ = (f: (b: Building) => void) => { const b = JSON.parse(sample) as Building; f(b); return b; };

test('two buildings are read, corrected, and opened again after a restart, with every version', async () => {
  const [a, b] = [drawing(1, 'North_wing.pdf'), drawing(2, 'South wing.pdf')];
  const wide = with_((x) => { x.levels[0].openings![1].width = 1.4; }), high = with_((x) => { x.levels[0].height = 3.2; });
  expect((await save(a, wide)).status).toBe(200);
  expect((await save(a, wide)).status).toBe(200); // the same again is no new version
  expect((await save(b, high)).status).toBe(200);
  await restart();
  const { projects } = await get();
  expect(projects.map((p: { name: string }) => p.name).sort()).toEqual(['North wing', 'South wing']);
  const { versions } = await get(`?id=${a}`);
  expect(versions.map((v: { n: number; what: string }) => [v.n, v.what])).toEqual([[1, 'As it was read'], [2, expect.stringMatching(/wide, now 1\.40 m/)]]);
  expect(await get(`?id=${a}&version=1`)).toEqual(JSON.parse(sample));
  expect(await get(`?id=${a}&version=2`)).toEqual(wide);
  expect((await get(`?id=${b}`)).versions.at(-1).what).toMatch(/3\.00 m, now 3\.20 m/);
  expect((await save(a, JSON.parse(sample))).status).toBe(200); // an old one made the newest again
  expect((await get(`?id=${a}`)).versions).toHaveLength(3);
});

test('a building that cannot be built is not saved and makes no version; floors read again later do make one', async () => {
  const id = drawing(3, 'x.pdf');
  expect((await save(id, with_((b) => { b.levels[0].height = -1; }))).status).toBe(400);
  expect((await get(`?id=${id}`)).versions).toHaveLength(1);
  writeFileSync(file(id, 'building.json'), JSON.stringify(with_((b) => { b.levels[0].name = 'Read again'; }))); // the reader writes this itself
  expect((await get(`?id=${id}`)).versions).toHaveLength(2);
  expect((await get(`?id=${id}&version=9`)).error).toMatch(/no such version/);
  expect((await get('?id=../../etc&version=1')).error).toBe('Unknown drawing.');
});

test('drawings of one building are put together, named, and taken apart; what failed says why', async () => {
  const [one, two] = [drawing(4, 'Issue A.pdf'), drawing(5, 'Issue B.pdf')], bad = drawing(6, 'broken.pdf', { done: true, error: 'this file is damaged', lines: true }, null);
  const find = async (id: string) => (await get()).projects.find((p: { drawings: { id: string }[] }) => p.drawings.some((d) => d.id === id));
  expect((await post({ drawing: two, project: one })).status).toBe(200);
  expect((await post({ project: one, name: '  Harbour clinic  ' })).status).toBe(200);
  await restart();
  expect(await find(one)).toMatchObject({ name: 'Harbour clinic', drawings: [{ id: two }, { id: one }] });
  expect((await post({ drawing: one, project: null })).status).toBe(200); // the drawing that began it leaves, and the other stays under its name
  expect((await find(two)).drawings).toHaveLength(1);
  expect((await find(two)).name).toBe('Harbour clinic');
  expect((await find(one)).name).toBe('Issue A');
  expect((await find(bad)).drawings[0]).toMatchObject({ state: 'failed', why: 'this file is damaged' });
  for (const wrong of [{ drawing: two, project: 'nowhere' }, { project: 'nowhere', name: 'x' }, { drawing: 'nope', project: one }]) expect((await post(wrong)).status).toBe(404);
  expect((await post({ project: one, name: ' ' })).status).toBe(400 + 4 * Number((await get()).projects.every((p: { id: string }) => p.id !== one)));
  await drawings.DELETE(new Request(`http://127.0.0.1/api/read-drawing?id=${two}`, { method: 'DELETE' }));
  expect(existsSync(file(two, ''))).toBe(false); // its versions went with it
});
