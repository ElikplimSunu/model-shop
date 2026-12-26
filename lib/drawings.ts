import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

// The drawings kept on this computer: a folder each under .drawings/, holding the PDF and everything made from it.
// app/api/read-drawing serves and deletes them; instrumentation.ts deletes the old ones when a time limit is set.
export const JOBS = path.join(/*turbopackIgnore: true*/ process.cwd(), '.drawings'); // gitignored: third-party drawings stay on this Mac
/** A drawing's folder, or a file in it. The marks keep the build tool from listing private files as part of the app. */
export const at = (id: string, ...file: string[]) => path.join(/*turbopackIgnore: true*/ JOBS, id, ...file);
export const ID = /^[0-9a-z]{6,12}-[0-9a-f]{8}$/;

export type Status = { done?: boolean; error?: string | null; stage?: string; lines?: boolean; sent?: Record<string, number>; [k: string]: unknown };
export type Kept = { id: string; name: string; at: number; bytes: number; lines: boolean; sent: Record<string, number> | null };

const alive = (pid: number) => { if (!(pid > 0)) return false; try { process.kill(pid, 0); return true; } catch { return false; } }; // kill(0) would test our own group
const pidOf = (id: string) => { try { return Number(readFileSync(at(id, 'pid'), 'utf8')) || 0; } catch { return 0; } };
const uploaded = (id: string) => parseInt(id.split('-')[0], 36); // an id starts with the moment of the upload
const ids = () => (existsSync(JOBS) ? readdirSync(JOBS).filter((id) => ID.test(id)) : []);

export function statusOf(id: string): Status | null {
  if (!existsSync(at(id))) return null;
  let s: Status = { stage: 'start', log: [], cost: 0, floors: [], done: false, error: null };
  try { s = JSON.parse(readFileSync(at(id, 'status.json'), 'utf8')); } catch { /* not written yet */ }
  const pid = pidOf(id);
  if (!s.done && pid && !alive(pid)) s = { ...s, done: true, error: `The reader stopped unexpectedly. Its log is in .drawings/${id}/log.txt.` };
  return s;
}

/** A reading that is still at work: the process is alive and has not said it is done. */
const working = (id: string) => !statusOf(id)?.done && alive(pidOf(id));
export const busy = () => ids().find(working) ?? null;

/** Whether this process is the reader of this drawing. After a restart its number may belong to something else. */
function isReader(pid: number, id: string) {
  try { return execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).includes(id); }
  catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT'; } // a system without ps: trust the number we wrote down
}

/** Stop a drawing's reader, and wait until it and everything it started are gone. */
export async function stop(id: string) {
  const pid = pidOf(id);
  if (!alive(pid) || !isReader(pid, id)) return;
  const signal = (s: NodeJS.Signals | 0) => { try { process.kill(-pid, s); return true; } catch { return false; } }; // the whole group: uv and its python
  if (!signal('SIGTERM')) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone already */ } }
  for (let i = 0; i < 30 && signal(0); i++) await new Promise((r) => setTimeout(r, 100));
  signal('SIGKILL');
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
export async function sweep() {
  const days = keepDays();
  if (!days) return;
  for (const id of ids()) {
    if (Date.now() - uploaded(id) <= days * 86_400_000 || working(id)) continue;
    try { await remove(id); } catch (e) { console.error(`Could not delete .drawings/${id}:`, e); }
  }
}

/** Everything kept, newest first, with what was sent to whom (null when the reading is older than that record). */
export function kept(): Kept[] {
  return ids().map((id) => {
    const s = statusOf(id);
    let name = 'drawing.pdf';
    try { name = readFileSync(at(id, 'name.txt'), 'utf8') || name; } catch { /* an upload cut short */ }
    const bytes = readdirSync(at(id)).reduce((n, f) => n + (statSync(at(id, f), { throwIfNoEntry: false })?.size ?? 0), 0);
    return { id, name, at: uploaded(id), bytes, lines: !!s?.lines, sent: s?.sent ?? null };
  }).sort((a, b) => b.at - a.at);
}
