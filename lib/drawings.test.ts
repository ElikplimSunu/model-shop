// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';

// The real route and the real files, in a folder of the test's own: never the project's .drawings, which holds real drawings.
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'model-shop-drawings-')));
const jobs = path.join(root, '.drawings');
const MARK = 'MARK-of-one-drawing';
let api: typeof import('@/app/api/read-drawing/route'), lib: typeof import('./drawings');

beforeAll(async () => {
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  lib = await import('./drawings');
  api = await import('@/app/api/read-drawing/route');
  expect(lib.JOBS).toBe(jobs);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(root, { recursive: true, force: true }));

const at = (days: number, n: number) => `${(Date.now() - days * 86_400_000).toString(36)}-${String(n).padStart(8, '0')}`;
function drawing(id: string, status: object = { done: true, sent: {} }) {
  mkdirSync(path.join(jobs, id), { recursive: true });
  for (const f of ['input.pdf', 'check-0.jpg', 'building.json', 'log.txt']) writeFileSync(path.join(jobs, id, f), `${id} ${f}`);
  writeFileSync(path.join(jobs, id, 'name.txt'), 'plans.pdf');
  writeFileSync(path.join(jobs, id, 'status.json'), JSON.stringify(status));
  return id;
}
const url = (q: string) => new Request(`http://127.0.0.1/api/read-drawing?${q}`, { method: q.startsWith('id') ? 'DELETE' : 'GET' });
/** Every file under the test's folder that holds this text. */
const holding = (text: string, dir = root): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? holding(text, path.join(dir, f.name)) : readFileSync(path.join(dir, f.name), 'latin1').includes(text) ? [path.join(dir, f.name)] : []));
const group = (pid: number) => { try { return execFileSync('ps', ['-A', '-o', 'pgid=,stat=,command='], { encoding: 'utf8' }).split('\n').filter((l) => Number(l.trim().split(/\s+/)[0]) === pid && !/^\s*\d+\s+Z/.test(l)); } catch { return []; } };

test('deleting a drawing that is being read stops the reader and leaves no file that came from it', async () => {
  // a reader that never stops writing, with a child of its own, as uv has: started by the real upload
  const reader = path.join(root, 'reader.sh');
  writeFileSync(reader, `#!/bin/sh\n(while :; do echo ${MARK} > "$4/child.txt"; sleep 0.02; done) &\nwhile :; do echo ${MARK} > "$4/status.tmp"; echo ${MARK}; sleep 0.02; done\n`);
  chmodSync(reader, 0o755);
  vi.stubEnv('UV_BIN', reader);
  const other = drawing(at(1, 1));
  const form = new FormData();
  form.append('file', new File([`%PDF-1.7 ${MARK}`], `${MARK}.pdf`, { type: 'application/pdf' }));
  const { id } = await (await api.POST(new Request('http://127.0.0.1/api/read-drawing', { method: 'POST', body: form }))).json() as { id: string };
  await vi.waitFor(() => expect(existsSync(path.join(jobs, id, 'child.txt'))).toBe(true), 5000);
  const pid = Number(readFileSync(path.join(jobs, id, 'pid'), 'utf8'));
  expect(group(pid).length).toBeGreaterThan(1);
  expect(holding(MARK).filter((f) => f !== reader).length).toBeGreaterThan(3);

  expect((await api.DELETE(url(`id=${id}`))).status).toBe(200);
  await new Promise((r) => setTimeout(r, 200)); // time for a survivor to write again
  expect(holding(MARK)).toEqual([reader]);
  expect(existsSync(path.join(jobs, id))).toBe(false);
  expect(group(pid)).toEqual([]);
  expect(readdirSync(path.join(jobs, other)).length).toBe(6); // the other drawing is whole
  expect((await api.DELETE(url(`id=${id}`))).status).toBe(404);
  for (const bad of ['..', '../..', 'x', `${other}/..`]) expect((await api.DELETE(url(`id=${encodeURIComponent(bad)}`))).status).toBe(404);
  expect(existsSync(path.join(jobs, other))).toBe(true);
  await lib.remove(other);
});

test('a number left from before a restart is never used to stop another program', async () => {
  const id = drawing(at(1, 2), { done: false });
  writeFileSync(path.join(jobs, id, 'pid'), String(process.pid)); // alive, but it is this test, not a reader
  const kill = vi.spyOn(process, 'kill');
  await lib.remove(id);
  expect(kill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([]);
  expect(existsSync(path.join(jobs, id))).toBe(false);
  kill.mockRestore();
});

test('nothing is deleted by age unless a limit is set; then only what is older, and not one being read', async () => {
  const old = drawing(at(31, 3)), fresh = drawing(at(29, 4)), reading = drawing(at(40, 5), { done: false });
  writeFileSync(path.join(jobs, reading, 'pid'), String(process.pid));
  mkdirSync(path.join(jobs, 'my own notes'));
  const left = () => readdirSync(jobs).sort();
  const all = [old, fresh, reading, 'my own notes'].sort();
  for (const off of ['', '0', '-3', 'soon']) { vi.stubEnv('DRAWINGS_KEEP_DAYS', off); await lib.sweep(); expect(left()).toEqual(all); }
  vi.stubEnv('DRAWINGS_KEEP_DAYS', '30');
  await lib.sweep();
  expect(left()).toEqual([fresh, reading, 'my own notes'].sort());
});

test('the page is told what is kept, where, for how long and what was sent to whom', async () => {
  rmSync(jobs, { recursive: true, force: true });
  const a = drawing(at(2, 6), { done: true, sent: { 'Claude (x) at Anthropic': 14 } }), b = drawing(at(1, 7), { done: true, lines: true, sent: {} }), c = drawing(at(3, 8), { done: true, cost: 0.5 });
  const d = await (await api.GET(url('kept=1'))).json();
  expect(d).toMatchObject({ where: jobs, days: null, drawings: [{ id: b, lines: true, sent: {} }, { id: a, name: 'plans.pdf', sent: { 'Claude (x) at Anthropic': 14 } }, { id: c, sent: null }] });
  expect(d.drawings[0].bytes).toBeGreaterThan(100);
  expect(Math.abs(d.drawings[1].at - (Date.now() - 2 * 86_400_000))).toBeLessThan(60_000);
});

test('the server looks for old drawings when it starts and then every hour, and only in the Node server', async () => {
  const sweep = vi.fn(async () => {}); // a stand-in: this test is about when, not what
  vi.doMock('@/lib/drawings', () => ({ sweep }));
  vi.useFakeTimers();
  const { register } = await import('@/instrumentation');
  vi.stubEnv('NEXT_RUNTIME', 'edge');
  await register();
  expect(sweep).not.toHaveBeenCalled();
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  await register();
  expect(sweep).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3 * 3_600_000);
  expect(sweep).toHaveBeenCalledTimes(4);
  vi.useRealTimers();
  vi.doUnmock('@/lib/drawings');
});

test('a correction is saved beside what was read, and what was read can always be had back', async () => {
  const id = drawing(at(1, 7)), file = (f: string) => path.join(jobs, id, f);
  const b = { name: 'First', wallThickness: 0.2, levels: [{ name: 'Ground', height: 3, outline: [[0, 0], [5, 0], [5, 4]] }] };
  writeFileSync(file('building.json'), JSON.stringify(b));
  const save = (body: string, which = id) => api.POST(new Request(`http://127.0.0.1/api/read-drawing?id=${which}&action=save`, { method: 'POST', body }));
  const get = async (q: string) => (await api.GET(new Request(`http://127.0.0.1/api/read-drawing?id=${id}${q}`))).json();
  expect(await get('&file=read')).toEqual(b);
  for (const name of ['Second', 'Third']) expect((await save(JSON.stringify({ ...b, name }))).status).toBe(200);
  expect((await get('')).building.name).toBe('Third'); // what opens next time
  expect(await get('&file=read')).toEqual(b);
  for (const bad of ['', '{', 'null', '[]', '{"levels":[{}]}', '{"levels":[null]}', JSON.stringify({ ...b, levels: [] })]) expect((await save(bad)).status).toBe(400);
  expect((await get('')).building.name).toBe('Third'); // a bad one changes nothing
  expect((await save(JSON.stringify(b), at(1, 8))).status).toBe(404);
  const going = drawing(at(1, 9), { done: false });
  expect((await save(JSON.stringify(b), going)).status).toBe(409);
  await lib.remove(id); await lib.remove(going);
  expect(existsSync(file(''))).toBe(false);
});
