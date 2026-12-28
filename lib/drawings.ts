import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// The drawings kept on this computer: a folder each under .drawings/, holding the drawing file and everything made from it.
// A reading stops when it asks which floors to read and is started again with the answer; what it finished is in the folder too, so nothing is read twice.
// app/api/read-drawing serves and deletes them; instrumentation.ts deletes the old ones when a time limit is set, and moves the queue on.
// The queue is on disk too, a file named `queued` in each drawing that waits, so it is still there after a restart.
export const JOBS = path.join(/*turbopackIgnore: true*/ process.cwd(), '.drawings'); // gitignored: third-party drawings stay on this Mac
/** A drawing's folder, or a file in it. The marks keep the build tool from listing private files as part of the app. */
export const at = (id: string, ...file: string[]) => path.join(/*turbopackIgnore: true*/ JOBS, id, ...file);
export const ID = /^[0-9a-z]{6,12}-[0-9a-f]{8}$/;

export type Status = { place?: number; done?: boolean; error?: string | null; stage?: string; lines?: boolean; sent?: Record<string, number>; [k: string]: unknown };
export type Kept = { id: string; name: string; state: 'waiting' | 'reading' | 'asks' | 'read' | 'failed'; place?: number; at: number; bytes: number; lines: boolean; sent: Record<string, number> | null; by?: string };

const alive = (pid: number) => { if (!(pid > 0)) return false; try { process.kill(pid, 0); return true; } catch { return false; } }; // kill(0) would test our own group
const pidOf = (id: string) => { try { return Number(readFileSync(at(id, 'pid'), 'utf8')) || 0; } catch { return 0; } };
const uploaded = (id: string) => parseInt(id.split('-')[0], 36); // an id starts with the moment of the upload
const ids = () => (existsSync(JOBS) ? readdirSync(JOBS).filter((id) => ID.test(id)) : []);

/** What the uploaded file was called. */
export function nameOf(id: string) { try { return readFileSync(at(id, 'name.txt'), 'utf8') || 'drawing.pdf'; } catch { return 'drawing.pdf'; } } // an upload cut short has none

/** The access key it came in with through the API (lib/keys.ts), or the person whose spending it counts for (lib/spending.ts), or null. */
export function byOf(id: string): { key: string; name: string; dollars: number } | null { try { return JSON.parse(readFileSync(at(id, 'by.json'), 'utf8')); } catch { return null; } }

export function statusOf(id: string): Status | null {
  if (!existsSync(at(id))) return null;
  let s: Status = { stage: 'start', log: [], cost: 0, floors: [], done: false, error: null };
  try { s = JSON.parse(readFileSync(at(id, 'status.json'), 'utf8')); } catch { /* not written yet */ }
  const q = waitsFor(id);
  if (q) return { ...s, ...(!pidOf(id) && { lines: q.lines, sent: {} }), stage: 'queued', place: queue().indexOf(id) + 1 };
  const pid = pidOf(id);
  if (!s.done && pid && !alive(pid) && !asks(id, s)) s = { ...s, done: true, error: `The reader stopped unexpectedly. Its log is in .drawings/${id}/log.txt.` };
  return s;
}

/** It has found the floors, and waits for as long as it takes for someone to choose among them. */
const asks = (id: string, s: Status | null) => s?.stage === 'confirm' && !s.done && !existsSync(at(id, 'go.json'));

/** A reading that is still at work: the process is alive and has not said it is done. */
const working = (id: string) => !statusOf(id)?.done && alive(pidOf(id));

/** What a drawing waits for: to be started (floors not set), or for the floors chosen on the page to be read. */
type Wait = { at: number; lines: boolean; floors?: number[] };
function waitsFor(id: string): Wait | null { try { return JSON.parse(readFileSync(at(id, 'queued'), 'utf8')) as Wait; } catch { return null; } }
/** The drawings that wait, first come first served. */
const queue = () => ids().map((id) => ({ id, q: waitsFor(id) })).filter((d) => d.q).sort((a, b) => a.q!.at - b.q!.at || (a.id < b.id ? -1 : 1)).map((d) => d.id);

/** How many drawings are read at the same time. */
export const atOnce = () => { const n = Math.floor(Number(process.env.DRAWINGS_AT_ONCE)); return n >= 1 ? n : 1; };
/** A reading that takes up a place. One that has asked which floors to read does nothing until it is told, so it holds nobody up. */
const active = (id: string) => !waitsFor(id) && working(id) && !asks(id, statusOf(id)) && isReader(pidOf(id), id);

let last = 0;
/** Put a drawing at the end of the queue, and start it now when there is room. */
export function enqueue(id: string, lines: boolean, floors?: number[]) {
  last = Math.max(Date.now(), last + 1); // two in the same millisecond still have an order
  put(id, 'queued', { at: last, lines, floors } satisfies Wait);
  advance();
}
const put = (id: string, file: string, what: object) => { writeFileSync(at(id, `${file}.new`), JSON.stringify(what)); renameSync(at(id, `${file}.new`), at(id, file)); };

/** Start what waits, as long as there is room. Nothing here waits for anything, so two calls never start the same drawing twice. */
export function advance() {
  const line = queue();
  if (!line.length) return;
  let room = atOnce() - ids().filter(active).length;
  for (const id of line) {
    if (room <= 0) return;
    const its = waitsFor(id);
    if (!its) continue;
    const { floors, lines } = its;
    if (floors && alive(pidOf(id)) && isReader(pidOf(id), id)) hit(pidOf(id), 'SIGKILL'); // it asked a moment ago and is on its way out
    if (floors) put(id, 'go.json', { floors });
    try { rmSync(at(id, 'queued')); } catch { continue; } // a second copy of this app, on the same folder, was faster: who takes this away starts it
    if (start(id, lines)) room--; // one that could not be started says so itself, and the next has its place
  }
}

/** Read again what failed or was cancelled. What was read stays read, and so do a person's corrections. */
export function again(id: string) {
  const s = statusOf(id)!;
  let floors: number[] | undefined;
  try { floors = JSON.parse(readFileSync(at(id, 'go.json'), 'utf8')).floors; } catch { /* it never came to a choice */ }
  if (existsSync(at(id, 'building.json'))) put(id, 'before.json', s); // to go back to when this is cancelled
  put(id, 'status.json', { ...s, done: false, error: null });
  enqueue(id, !!s.lines, floors);
}

/** Sort the pages again, with these held to have a floor plan: a person saw one that the sorting missed. No floor has been chosen yet. */
export function lookAgain(id: string, pages: number[]) {
  const s = statusOf(id)!;
  put(id, 'asked.json', { pages });
  put(id, 'status.json', { ...s, stage: 'start', done: false, error: null, floors: [], left_out: undefined, warning: undefined });
  rmSync(at(id, 'go.json'), { force: true });
  enqueue(id, !!s.lines);
}
export const asked = (id: string): number[] => { try { return JSON.parse(readFileSync(at(id, 'asked.json'), 'utf8')).pages; } catch { return []; } };

/** A signal to a whole group: uv and its python. */
const hit = (pid: number, signal: NodeJS.Signals | 0) => { try { process.kill(-pid, signal); return true; } catch { return false; } };

function start(id: string, lines: boolean) {
  const log = openSync(at(id, 'log.txt'), 'a');
  const by = byOf(id);
  // the job folder is passed as an argument; the script runs from the project, never from inside the upload's folder
  const child = spawn(/*turbopackIgnore: true*/ process.env.UV_BIN ?? 'uv', ['run', '--quiet', path.join(/*turbopackIgnore: true*/ process.cwd(), 'tools', 'read_drawing.py'), at(id), ...(lines ? ['--lines'] : []), ...(by ? ['--cap', String(by.dollars)] : [])], {
    cwd: process.cwd(), detached: true, stdio: ['ignore', log, log], env: process.env,
  });
  closeSync(log);
  child.on('error', () => { /* a missing uv: without this listener the error would take the server down; reported below */ });
  if (!child.pid) {
    put(id, 'status.json', { done: true, lines, sent: {}, error: 'Could not start the reader: is uv installed (see docs.astral.sh/uv)?', log: [], floors: [], cost: 0 });
    return false;
  }
  writeFileSync(at(id, 'pid'), String(child.pid));
  child.on('exit', advance); // the next one need not wait for the clock
  child.unref();
  return true;
}

/** Whether this process is the reader of this drawing. After a restart its number may belong to something else. */
function isReader(pid: number, id: string) {
  try { return execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).includes(id); }
  catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT'; } // a system without ps: trust the number we wrote down
}

/** Take a drawing out of the queue, or stop its reader and wait until it and everything it started are gone. */
export async function stop(id: string) {
  const pid = pidOf(id), s = statusOf(id), going = !!s && !s.done;
  rmSync(at(id, 'queued'), { force: true });
  const settle = () => { // what the page then says: that it was cancelled, or what it said before this second reading
    if (!going || !existsSync(at(id))) return;
    let before: Status | null = null;
    try { before = JSON.parse(readFileSync(at(id, 'before.json'), 'utf8')); } catch { /* this was the first reading */ }
    put(id, 'status.json', before ?? { ...(pid ? statusOf(id)! : { ...s, stage: 'start', place: undefined }), done: true, error: 'Cancelled.' });
  };
  if (!alive(pid) || !isReader(pid, id)) return settle();
  const signal = (s: NodeJS.Signals | 0) => hit(pid, s);
  if (!signal('SIGTERM')) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone already */ } }
  for (let i = 0; i < 30 && signal(0); i++) await new Promise((r) => setTimeout(r, 100));
  signal('SIGKILL');
  settle();
}

/** Delete a drawing and everything made from it. There is no way back. */
export async function remove(id: string) {
  if (!ID.test(id)) throw new Error('Not a drawing.');
  await stop(id);
  rmSync(at(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** How many days a drawing is kept, or null for until someone deletes it, which is the default. */
export const keepDays = () => { const n = Number(process.env.DRAWINGS_KEEP_DAYS); return n > 0 ? n : null; };

/** Delete the drawings uploaded longer ago than the limit. One still being read is left for the next time. */
export async function sweep(gone: (id: string) => void = () => {}) {
  const days = keepDays();
  if (!days) return;
  for (const id of ids()) {
    if (Date.now() - uploaded(id) <= days * 86_400_000 || working(id) || waitsFor(id)) continue;
    try { gone(id); await remove(id); } catch (e) { console.error(`Could not delete .drawings/${id}:`, e); }
  }
}

/** Everything kept, newest first, with what was sent to whom (null when the reading is older than that record). */
export function kept(): Kept[] {
  return ids().map((id): Kept => {
    const s = statusOf(id), by = byOf(id);
    const bytes = readdirSync(at(id)).reduce((n, f) => n + (statSync(at(id, f), { throwIfNoEntry: false })?.size ?? 0), 0);
    const state = s?.stage === 'queued' ? 'waiting' : !s?.done && pidOf(id) ? (asks(id, s) ? 'asks' : 'reading') : !s?.done || s.error || !existsSync(at(id, 'building.json')) ? 'failed' : 'read';
    return { id, name: nameOf(id), state, place: s?.place, at: uploaded(id), bytes, lines: !!s?.lines, sent: s?.sent ?? null, by: by?.key.startsWith('person:') ? undefined : by?.name };
  }).sort((a, b) => b.at - a.at);
}
