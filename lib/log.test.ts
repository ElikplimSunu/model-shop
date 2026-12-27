// @vitest-environment node
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { accept } from './accept.ts';
import type { Building } from './building.ts';
import type { Line } from './log.ts';

// Each act is done once through the real routes, and must leave exactly one line.
const sample = readFileSync('public/samples/clinic-drawing/building.json', 'utf8'), root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'model-shop-log-'))), FILE = path.join(root, '.drawings', 'log.jsonl');
let drawings: typeof import('@/app/api/read-drawing/route'), projects: typeof import('@/app/api/projects/route'), log: typeof import('@/app/api/log/route'), lib: typeof import('./log.ts');
beforeAll(async () => {
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  vi.stubEnv('UV_BIN', '/usr/bin/true'); // the reader itself is not what is tested here
  [drawings, projects, log, lib] = [await import('@/app/api/read-drawing/route'), await import('@/app/api/projects/route'), await import('@/app/api/log/route'), await import('./log.ts')];
});
afterAll(() => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); });

const URL_ = 'http://127.0.0.1/api', post = (url: string, body: BodyInit) => new Request(`${URL_}/${url}`, { method: 'POST', body });
const all = async (): Promise<Line[]> => (await (await log.GET(new Request(`${URL_}/log`))).json()).lines;

test('each act leaves exactly one line, with who, when and which version, and nothing of the drawing', async () => {
  const seen: string[] = [];
  const once = async (what: string, act: () => Promise<Response>) => {
    const before = (await all()).length, r = await act();
    expect(r.ok, `${what}: ${r.status}`).toBe(true);
    const now = await all();
    expect(now.length, what).toBe(before + 1);
    expect(now[0]).toMatchObject({ what, who: { id: 'this computer', name: 'This computer' } });
    expect(Date.now() - Date.parse(now[0].at)).toBeLessThan(5000);
    seen.push(what);
    return { line: now[0], r };
  };
  const form = new FormData();
  form.append('file', new File(['%PDF-1.7 SECRET-CONTENT'], 'Client name.pdf')); form.append('here', '1');
  const id = (await (await once('sent in', () => drawings.POST(post('read-drawing', form)))).r.json()).id as string, at = (f: string) => path.join(root, '.drawings', id, f);
  writeFileSync(at('status.json'), JSON.stringify({ done: true, lines: true, sent: {} })); writeFileSync(at('building.json'), sample);
  const b = JSON.parse(sample) as Building;
  b.levels[0].height = 3.3;
  const save = (x: Building) => drawings.POST(post(`read-drawing?id=${id}&action=save`, JSON.stringify(x)));
  expect((await once('changed', () => save(b))).line).toMatchObject({ drawing: id, version: 2 });
  const quiet = (await all()).length;
  await save(b); // nothing changed, so nothing was done
  expect((await all()).length).toBe(quiet);
  expect((await once('accepted', () => save(accept(b, 'Ama', '1')))).line).toMatchObject({ version: 3 });
  expect((await once('downloaded', () => log.POST(post('log', JSON.stringify({ drawing: id, file: 'ifc' }))))).line).toMatchObject({ version: 3, file: 'ifc' });
  expect((await once('downloaded', () => log.POST(post('log', JSON.stringify({ drawing: id, file: 'as-built.xlsx' }))))).line.file).toBe('as-built.xlsx');
  expect((await once('downloaded', () => drawings.GET(new Request(`${URL_}/read-drawing?id=${id}&file=drawing`)))).line.file).toBe('drawing');
  await once('renamed', () => projects.POST(post('projects', JSON.stringify({ project: id, name: 'Harbour' }))));
  mkdirSync(path.join(root, '.drawings', id.replace(/.{8}$/, '00000000')), { recursive: true });
  await once('moved', () => projects.POST(post('projects', JSON.stringify({ drawing: id, project: id.replace(/.{8}$/, '00000000') }))));
  await once('deleted', () => drawings.DELETE(new Request(`${URL_}/read-drawing?id=${id}`, { method: 'DELETE' })));
  expect(seen).toHaveLength(9);
  expect(readFileSync(FILE, 'utf8')).not.toMatch(/SECRET|Client name|Harbour|W3|outline/);
  expect((await log.POST(post('log', JSON.stringify({ drawing: id, file: 'ifc' })))).status).toBe(400);
});

test('a line that was changed or taken out is told, and the export is whole', async () => {
  const text = readFileSync(FILE, 'utf8'), rows = text.trimEnd().split('\n');
  expect(lib.lines().broken).toBeNull();
  writeFileSync(FILE, text.replace('"version":2', '"version":9'));
  expect(lib.lines().broken).toBe(3);
  writeFileSync(FILE, [...rows.slice(0, 4), ...rows.slice(5)].join('\n') + '\n');
  expect(lib.lines().broken).toBe(5);
  writeFileSync(FILE, text);
  const csv = await (await log.GET(new Request(`${URL_}/log?as=csv`))).text();
  expect(csv.trimEnd().split('\r\n')).toHaveLength(rows.length + 1);
  expect(lib.csv([{ at: 'x', who: { id: 'a', name: '=HYPERLINK("x")' }, what: 'read', before: '' }])).toContain(`"'=HYPERLINK(""x"")"`);
  appendFileSync(FILE, '{"at":"cut sh'); // the machine stopped half way
  lib.note({ id: 'a', name: 'A' }, 'signed in');
  expect(lib.lines()).toMatchObject({ broken: rows.length + 1, all: { length: rows.length + 1 } }); // and the next act is not lost with it
});
