// Who did what, and when: .drawings/log.jsonl, a line for each act, only ever added to. app/projects/history shows it.
// A line holds ids, a version's number and a kind of file. It never holds a drawing's name or content, a key or a session.
// Each line carries the fingerprint of the one before, so a line that was changed or taken out can be told (`broken`).
// ponytail: lines cut off the very end cannot be told, nor can a whole file written anew by someone who can write here; send the export elsewhere for that.
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import path from 'node:path';
import { JOBS } from './drawings.ts';

export type Who = { id: string; name: string };
export type Act = 'sent in' | 'read' | 'changed' | 'accepted' | 'downloaded' | 'deleted' | 'moved' | 'renamed' | 'signed in' | 'signed out' | 'gave a role' | 'set a limit';
export type On = { drawing?: string; project?: string; version?: number; file?: string; person?: string; role?: string; dollars?: number | null };
export type Line = { at: string; who: Who; what: Act } & On & { before: string };

const FILE = path.join(/*turbopackIgnore: true*/ JOBS, 'log.jsonl');
const print = (line: string) => createHash('sha256').update(line).digest('hex');

/** The last line, and whether it was finished. */
function last(): { line: string; whole: boolean } {
  if (!existsSync(FILE)) return { line: '', whole: true };
  const f = openSync(FILE, 'r');
  try {
    const size = fstatSync(f).size, n = Math.min(size, 8192), b = Buffer.alloc(n);
    readSync(f, b, 0, n, size - n);
    const text = b.toString('utf8');
    return { line: text.trimEnd().split('\n').at(-1) ?? '', whole: !text || text.endsWith('\n') };
  } finally { closeSync(f); }
}

/** Write one act down. Nothing between the look at the last line and the new one can interrupt it, since both are done at once. */
export function note(who: Who, what: Act, on: On = {}) {
  mkdirSync(JOBS, { recursive: true });
  const was = last(), line: Line = { at: new Date().toISOString(), who: { id: who.id.slice(0, 200), name: who.name.slice(0, 200) }, what, ...on, before: print(was.line) };
  appendFileSync(FILE, `${was.whole ? '' : '\n'}${JSON.stringify(line)}\n`, { mode: 0o600 });
}

/** Every line, oldest first, and the number of the first that does not follow from the one before it, or null. */
export function lines(): { all: Line[]; broken: number | null } {
  const raw = existsSync(FILE) ? readFileSync(FILE, 'utf8').split('\n').filter(Boolean) : [], all: Line[] = [];
  let broken: number | null = null;
  raw.forEach((text, i) => {
    let l: Line | null = null;
    try { l = JSON.parse(text) as Line; } catch { /* half a line: the machine stopped while it was written */ }
    if (l) all.push(l);
    if (broken === null && (!l || l.before !== print(raw[i - 1] ?? ''))) broken = i + 1;
  });
  return { all, broken };
}

/** The log as a table for a spreadsheet. A name that starts like a formula is given a quote, so that no spreadsheet runs it. */
export function csv(all: Line[]): string {
  const cell = (v: unknown) => { const t = String(v ?? ''), s = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [['Time (UTC)', 'Person', 'Person id', 'What', 'Drawing', 'Project', 'Version', 'File', 'About whom', 'Role', 'Limit in dollars'], ...all.map((l) => [l.at, l.who.name, l.who.id, l.what, l.drawing, l.project, l.version, l.file, l.person, l.role, l.dollars])].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
