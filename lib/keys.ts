// The access keys other programs use this app with, and how much each has used. Keys are made with tools/keys.mjs.
// What people spend who sign in is counted in the same file: lib/spending.ts.
// Both files are in .drawings/, which stays out of git, out of the built app, and in the container's volume.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { at, JOBS, statusOf } from './drawings';

export type Key = { name: string; hash: string; made: string; drawings: number; requests: number; dollars: number };
/** A drawing sent with a key, remembered after the drawing itself is deleted. `spent` is set once its reading is over. */
type Use = { key: string; drawing: string; at: number; dollars: number; spent?: number };

const DAY = 86_400_000;
/** What stands before a person's id where a key's fingerprint would be. */
export const PERSON = 'person:';
const file = (name: string, or: unknown) => { try { return JSON.parse(readFileSync(at(name), 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return or; throw e; } };

/** The key a request carries, or null. Only fingerprints are kept, so a stolen file gives nobody a key. */
export function keyOf(request: Request): Key | null {
  const said = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!said) return null;
  const hash = createHash('sha256').update(said).digest('hex');
  return (file('keys.json', []) as Key[]).find((k) => k.hash === hash) ?? null;
}

const lately = new Map<string, number[]>(); // when each key's requests of the last minute came
/** Count a request. Over the limit, the seconds to wait. */
export function tooFast(key: Key, now = Date.now()): number | null {
  const times = (lately.get(key.hash) ?? []).filter((t) => t > now - 60_000);
  lately.set(key.hash, times);
  if (times.length >= key.requests) return Math.max(1, Math.ceil(((times[0] ?? now) + 60_000 - now) / 1000));
  times.push(now);
  return null;
}

/** What each drawing of the last 30 days cost. One still being read counts for all it may cost, and so does one stopped half way, since what was under way then is not known. */
function uses(): Use[] {
  const all = (file('used.json', []) as Use[]).filter((u) => u.at > Date.now() - 30 * DAY);
  for (const u of all) {
    const s = u.dollars ? statusOf(u.drawing) : null;
    if (s && u.key.startsWith(PERSON) && !s.done && s.stage === 'confirm' && !existsSync(at(u.drawing, 'go.json'))) u.spent = Number(s.cost ?? 0); // it waits for a person to choose floors, and is allowed its money when they have
    else if (s) u.spent = s.done ? (/^(Cancelled\.|The reader stopped)/.test(s.error ?? '') ? u.dollars : Number(s.cost ?? 0)) : undefined; // a second reading of it starts the count again
  }
  return all;
}
const keep = (all: Use[]) => { mkdirSync(JOBS, { recursive: true }); writeFileSync(at('used.new'), JSON.stringify(all)); renameSync(at('used.new'), at('used.json')); };

/** What a key has left: drawings today, and dollars for AI readings. */
export function left(key: Key) {
  const own = uses().filter((u) => u.key === key.hash);
  return {
    drawings: Math.max(0, key.drawings - own.filter((u) => u.at > Date.now() - DAY).length),
    dollars: Math.max(0, +(key.dollars - own.reduce((n, u) => n + (u.spent ?? u.dollars), 0)).toFixed(3)),
  };
}
export const used = (key: { hash: string }, drawing: string, dollars: number, spent?: number) => keep([...uses(), { key: key.hash, drawing, at: Date.now(), dollars, ...(spent !== undefined && { spent }) }]);
/** What was spent in 30 days, leaving out one drawing if asked. */
export const spent = (key: string, but?: string) => uses().filter((u) => u.key === key && u.drawing !== but).reduce((n, u) => n + (u.spent ?? u.dollars), 0);
/** Allow a drawing another amount. */
export const recount = (key: { hash: string }, drawing: string, dollars: number) => keep([...uses().filter((u) => u.drawing !== drawing), { key: key.hash, drawing, at: Date.now(), dollars }]);
/** Write down what each reading has cost so far, before drawings are deleted. */
export const note = () => { if (existsSync(at('used.json'))) keep(uses()); };
/** Write down what a drawing cost, just before it is deleted. */
export const settle = (drawing: string, spent: number) => keep(uses().map((u) => (u.drawing === drawing ? { ...u, spent } : u)));
