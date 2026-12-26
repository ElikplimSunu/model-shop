// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
  await vi.waitFor(() => expect(holding(MARK).filter((f) => f !== reader).length).toBeGreaterThan(3), 5000); // each of its files is empty for a moment, every time it is written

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
  const left = () => readdirSync(jobs).filter((f) => f !== 'log.jsonl').sort();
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
  vi.doMock('@/lib/drawings', () => ({ sweep, advance: () => {} }));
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

test('a file is taken by how it starts, not by its name, and a DWG is told how to become a DXF', async () => {
  const reader = path.join(root, 'quick.sh');
  writeFileSync(reader, '#!/bin/sh\nexit 0\n'); chmodSync(reader, 0o755);
  vi.stubEnv('UV_BIN', reader);
  const send = async (text: string, name: string) => {
    const form = new FormData();
    form.append('file', new File([text], name)); form.append('here', '1');
    return (await api.POST(new Request('http://127.0.0.1/api/read-drawing', { method: 'POST', body: form }))).json() as Promise<{ id?: string; error?: string }>;
  };
  for (const text of ['  0\r\nSECTION\r\n  2\r\nHEADER\r\n', '0\nSECTION\n', '999\nwritten by a program\n999\nand again\n  0\nSECTION\n', 'AutoCAD Binary DXF\r\n\x1a\0']) {
    const { id } = await send(text, 'plan.pdf');
    expect(readdirSync(path.join(jobs, id!))).toContain('input.dxf');
    await lib.remove(id!);
  }
  expect((await send('AC1032\0\0\0', 'plan.dxf')).error).toMatch(/DWG.*DXFOUT/);
  for (const text of ['', 'hello', '0\nEOF\n', 'PK\x03\x04']) expect((await send(text, 'plan.dxf')).error).toMatch(/not a PDF or a DXF/);
});

test('drawings wait in line, the first come first, as many at once as the setting says, and one that fails holds nobody up', async () => {
  rmSync(jobs, { recursive: true, force: true });
  // a reader that reads until it is told how to end: a file "end" in its folder with the status to leave. "asks" makes it ask for floors first
  const reader = path.join(root, 'patient.sh');
  writeFileSync(reader, `#!/bin/sh\nif [ -z "$5" ] && [ ! -f "$4/go.json" ]; then echo '{"stage":"confirm","done":false,"lines":false,"cost":0.02}' > "$4/status.json"; exit 0; fi\necho '{"stage":"read","done":false}' > "$4/status.json"; while [ ! -f "$4/end" ]; do sleep 0.02; done; mv "$4/end" "$4/status.json"\n`);
  chmodSync(reader, 0o755);
  vi.stubEnv('UV_BIN', reader); vi.stubEnv('DRAWINGS_AT_ONCE', '2');
  const send = async (name: string, here = true) => {
    const form = new FormData();
    form.append('file', new File(['%PDF-1.7'], `${name}.pdf`));
    if (here) form.append('here', '1');
    return (await (await api.POST(new Request('http://127.0.0.1/api/read-drawing', { method: 'POST', body: form }))).json() as { id: string }).id;
  };
  const get = async (id: string) => (await api.GET(url(`&id=${id}`))).json();
  const line = () => lib.kept().map((d) => `${d.name[0]} ${d.state}${d.place ? ` ${d.place}` : ''}`).sort();
  const end = (id: string, error: string | null = null) => { writeFileSync(path.join(jobs, id, 'building.json'), '{}'); writeFileSync(path.join(jobs, id, 'end.new'), JSON.stringify({ done: true, error })); renameSync(path.join(jobs, id, 'end.new'), path.join(jobs, id, 'end')); };
  const soon = (want: string[]) => vi.waitFor(() => { lib.advance(); expect(line()).toEqual(want); }, 5000); // the server looks every 2 seconds
  const act = (id: string, action: string, body = {}) => api.POST(new Request(`http://127.0.0.1/api/read-drawing?id=${id}&action=${action}`, { method: 'POST', body: JSON.stringify(body) }));

  const [a, b, c, d, e] = [await send('a'), await send('b'), await send('c'), await send('d'), await send('e')];
  expect(line()).toEqual(['a reading', 'b reading', 'c waiting 1', 'd waiting 2', 'e waiting 3']);
  expect(await get(d)).toMatchObject({ stage: 'queued', place: 2, lines: true, sent: {}, done: false });
  await act(d, 'cancel');
  expect(await get(d)).toMatchObject({ done: true, error: 'Cancelled.' });
  end(a, 'No walls were found.'); // a fails, and c has its place
  await soon(['a failed', 'b reading', 'c reading', 'd failed', 'e waiting 1']);
  await lib.remove(b); // deleted while it is read
  await soon(['a failed', 'c reading', 'd failed', 'e reading']);

  // one that asks which floors to read holds nobody up, and waits its turn again once they are chosen
  end(c); end(e);
  const f = await send('f', false), g = await send('g');
  await soon(['a failed', 'c read', 'd failed', 'e read', 'f asks', 'g reading']);
  const h = await send('h'), i = await send('i');
  expect((await act(f, 'go', { floors: [0] })).status).toBe(200);
  expect((await act(f, 'go', { floors: [1] })).status).toBe(409); // chosen already
  expect(await get(f)).toMatchObject({ stage: 'queued', place: 2, cost: 0.02 });
  await soon(['a failed', 'c read', 'd failed', 'e read', 'f waiting 2', 'g reading', 'h reading', 'i waiting 1']);
  end(g); end(i); end(h);
  await soon(['a failed', 'c read', 'd failed', 'e read', 'f reading', 'g read', 'h read', 'i read']);
  expect(JSON.parse(readFileSync(path.join(jobs, f, 'go.json'), 'utf8'))).toEqual({ floors: [0] });
  end(f, 'The model did not answer.');
  await soon(['a failed', 'c read', 'd failed', 'e read', 'f failed', 'g read', 'h read', 'i read']);

  // what failed is read again with the floors chosen before; what was read whole is not
  expect((await act(g, 'again')).status).toBe(409);
  expect((await act(f, 'again')).status).toBe(200);
  await soon(['a failed', 'c read', 'd failed', 'e read', 'f reading', 'g read', 'h read', 'i read']);
  await act(f, 'cancel'); // it had a building before, so that is what there is again
  expect(await get(f)).toMatchObject({ done: true, error: 'The model did not answer.' });
  expect((await act(d, 'again')).status).toBe(200); // cancelled before it was ever started
  await soon(['a failed', 'c read', 'd reading', 'e read', 'f failed', 'g read', 'h read', 'i read']);
  end(d);
  await soon(['a failed', 'c read', 'd read', 'e read', 'f failed', 'g read', 'h read', 'i read']);

  // a question that nobody answers for a week is still a question, and can still be cancelled
  const w = await send('w', false);
  await vi.waitFor(async () => expect(await get(w)).toMatchObject({ stage: 'confirm', done: false }), 5000);
  expect((await get(w)).error ?? null).toBeNull();
  await act(w, 'cancel');
  expect(await get(w)).toMatchObject({ done: true, error: 'Cancelled.' });

  vi.stubEnv('UV_BIN', path.join(root, 'nowhere')); // no reader at all: each says so, and none is left waiting
  const j = await send('j'), k = await send('k');
  for (const id of [j, k]) expect((await get(id)).error).toMatch(/is uv installed/);
  for (const off of ['', '0', '-1', 'many']) { vi.stubEnv('DRAWINGS_AT_ONCE', off); expect(lib.atOnce()).toBe(1); }
  rmSync(jobs, { recursive: true, force: true });
}, 20_000);
