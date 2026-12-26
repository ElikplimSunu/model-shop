// The .ifc file of a building, written by tools/to_ifc.py (IfcOpenShell, run by uv) in a folder of its own that is gone afterwards.
// For the routes under app/api only: it starts programs and writes files.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { standing } from './accept.ts';
import { problems, type Building } from './building.ts';
import { readCodes, type Codes } from './codes.ts';
import { EXTRAS, forIfc, type Extra } from './ifc.ts';

const MAX_BYTES = 5 * 1024 * 1024; // a 12-floor drawing reading is 90 KB
const no = (error: string, status: number) => Response.json({ error }, { status });

/** What a request asks for: a building, or {building, codes, ids}, and in the address the parts to leave out. A Response says what is wrong with it. */
export async function asked(req: Request): Promise<Response | { b: Building; without: Extra[]; codes: Codes | null; ids: string }> {
  const text = await req.text();
  if (text.length > MAX_BYTES) return no('That is too big to work with (over 5 MB).', 413);
  try {
    const got = JSON.parse(text), whole = got && typeof got === 'object' && 'building' in got, b = whole ? got.building : got;
    const issues = b && typeof b === 'object' ? problems(b) : ['Not a building.'];
    if (issues.length) return no(issues.join(' '), 400);
    return { b, codes: whole ? readCodes(got.codes) : null, ids: whole && typeof got.ids === 'string' ? got.ids : '',
      without: (new URL(req.url).searchParams.get('without') ?? '').split(',').filter((x): x is Extra => Object.hasOwn(EXTRAS, x)) };
  } catch {
    return no('Not a building: these are not readable numbers.', 400);
  }
}

/** Run one of the tools with uv in `dir`, and give back what it printed. */
const tool = (name: string, dir: string, ...args: string[]) => new Promise<string>((ok, fail) => execFile(/*turbopackIgnore: true*/ process.env.UV_BIN ?? 'uv',
  ['run', '--quiet', path.join(/*turbopackIgnore: true*/ process.cwd(), 'tools', name), ...args], { cwd: dir, timeout: 120_000, maxBuffer: 32 * 1024 * 1024 }, (e, out, err) => (e ? fail(Object.assign(e, { stderr: err })) : ok(out))));

/** Write the .ifc file and hand it to `answer`, with a way to run a tool on it. */
export async function withIfc({ b, without, codes }: { b: Building; without: Extra[]; codes: Codes | null }, answer: (file: string, name: string, run: (tool: string, ...args: string[]) => Promise<string>, dir: string) => Promise<Response>): Promise<Response> {
  const name = String(b.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'building';
  const dir = await mkdtemp(path.join(os.tmpdir(), 'model-shop-ifc-'));
  try {
    await writeFile(path.join(dir, 'building.json'), JSON.stringify(forIfc({ ...b, accepted: standing(b) ?? undefined }, without, codes)));
    await tool('to_ifc.py', dir, 'building.json', `${name}.ifc`);
    return await answer(path.join(dir, `${name}.ifc`), name, (t, ...args) => tool(t, dir, ...args), dir);
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { killed?: boolean; stderr?: string };
    const why = err.code === 'ENOENT' ? 'could not start: is uv installed (see docs.astral.sh/uv)?'
      : err.killed ? 'took over 2 minutes and was stopped.'
      : `failed: ${(err.stderr ?? '').trim().split('\n').pop() || err.message}`;
    return no(`The IFC writer ${why}`, 500);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
