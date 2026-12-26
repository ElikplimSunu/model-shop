// Buildings as people keep them: a project is one building with its drawings, issue after issue, and each reading with every version it has had.
// app/api/projects serves this to app/projects. It is all in .drawings/, beside the drawings, so a restart loses nothing.
// A drawing starts a project of its own, under the drawing's id. Moved to another, it holds that project's id in project.txt.
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { standing } from './accept.ts';
import { problems, type Building } from './building.ts';
import { compare } from './compare.ts';
import { at, JOBS, kept, statusOf, type Kept } from './drawings.ts';
import { toCheck } from './edit.ts';
import { type Me } from './people.ts';
import { atLeast, type Role } from './roles.ts';

export type Version = { n: number; at: number; what: string };
export type Drawing = Kept & { why?: string; floors?: number; open?: number; picture?: number; source?: number; accepted?: string; versions: number; last?: Version };
export type Project = { id: string; name: string; drawings: Drawing[]; role?: Role; people?: Record<string, Role> }; // role: what the one who asks may do in it
type Entry = Version & { hash: string };

const NAMES = path.join(/*turbopackIgnore: true*/ JOBS, 'projects.json');
type Said = Record<string, { name?: string; people?: Record<string, Role> }>;
const names = (): Said => { try { return JSON.parse(readFileSync(NAMES, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; } }; // damaged, it must not read as nobody's
const keepNames = (said: Said) => whole(NAMES, JSON.stringify(said, null, 1));
const plain = (file: string) => file.replace(/\.(pdf|dxf)$/i, '').replace(/[_\s]+/g, ' ').trim() || 'Drawing';
const whole = (file: string, text: string) => { writeFileSync(`${file}.new`, text); renameSync(`${file}.new`, file); }; // swapped in whole, so a cut can never leave half of it
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

export const projectOf = (id: string) => { try { return readFileSync(at(id, 'project.txt'), 'utf8').trim() || id; } catch { return id; } };

/** What someone may do in a project: nothing at all, unless they were given a role in it. An administrator may do everything everywhere. */
export function roleIn(me: Me, project: string): Role | null {
  return me.role === 'admin' ? 'admin' : me.role === 'none' ? null : names()[project]?.people?.[me.id] ?? null;
}
/** Whether they may do this with a drawing. When not even view is theirs, it should be to them as if there were no such drawing. */
export const may = (me: Me, id: string, need: Role = 'view') => atLeast(roleIn(me, projectOf(id)), need);

/** Give someone a role in a project, or with null take it away. */
export function setRole(project: string, id: string, role: Role | null) {
  const said = names(), { [id]: _, ...others } = said[project]?.people ?? {}; // eslint-disable-line @typescript-eslint/no-unused-vars
  said[project] = { ...said[project], people: role ? { ...others, [id]: role } : others };
  keepNames(said);
}

/** Take someone out of every project. */
export function dropPerson(id: string) {
  for (const p of Object.keys(names())) if (names()[p].people?.[id]) setRole(p, id, null);
}

/** What changed from one version to the next, in a line. */
function told(before: Building, after: Building): string {
  const { changes } = compare(before, after), checked = (b: Building) => b.levels.reduce((n, lv) => n + [...(lv.walls ?? []).map((w) => w[3]), ...(lv.openings ?? []), lv.sheet?.outline].filter((m) => m?.checked).length, 0);
  const more = checked(after) - checked(before);
  if (changes.length) return `${changes[0].text}${changes.length > 1 ? `, and ${changes.length - 1} more` : ''}`;
  if (after.accepted && after.accepted.version !== before.accepted?.version) return `Accepted by ${after.accepted.by}`;
  return more > 0 ? `${more} ${more === 1 ? 'part' : 'parts'} checked` : 'Changed by less than 5 cm, or in what is not measured';
}

function entries(id: string): Entry[] {
  try { return readFileSync(at(id, 'versions.jsonl'), 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as Entry]; } catch { return []; } }); } catch { return []; } // a line cut short is passed over
}

function add(id: string, list: Entry[], text: string, what: string, when: number) {
  const n = (list.at(-1)?.n ?? 0) + 1, entry = { n, at: when, what, hash: hash(text) };
  writeFileSync(at(id, `version-${n}.json.gz`), gzipSync(text)); // first the version, then the line that names it
  appendFileSync(at(id, 'versions.jsonl'), `${JSON.stringify(entry)}\n`);
  list.push(entry);
}

/** Every version of a reading, oldest first. What was read, or changed, before versions were kept is taken in now. */
export function versionsOf(id: string): Version[] {
  const list = entries(id), now = at(id, 'building.json'), first = at(id, 'building-read.json');
  if (!existsSync(now)) return [];
  const take = (file: string, what: (text: string) => string) => {
    const text = readFileSync(file, 'utf8');
    if (hash(text) !== list.at(-1)?.hash) add(id, list, text, what(text), Math.round(statSync(file).mtimeMs));
  };
  if (!list.length && existsSync(first)) take(first, () => 'As it was read');
  take(now, (text) => (list.length ? told(JSON.parse(versionText(id, list.at(-1)!.n)!), JSON.parse(text)) : 'As it was read'));
  return list.map(({ n, at: when, what }) => ({ n, at: when, what }));
}

export function versionText(id: string, n: number): string | null {
  try { return gunzipSync(readFileSync(at(id, `version-${n}.json.gz`))).toString('utf8'); } catch { return null; }
}

/** Keep a corrected building beside what was read, as its newest version. Returns why not, or the new version; none when nothing changed. */
export function keepBuilding(id: string, text: string, me?: Me): { wrong: string } | { version: number; accepted: boolean } | null {
  let wrong: string[];
  try { wrong = problems(JSON.parse(text) as Building); } catch { wrong = ['It is not a building.']; }
  if (wrong.length) return { wrong: wrong[0] };
  const was = versionsOf(id).at(-1)?.n, before = JSON.parse(readFileSync(at(id, 'building.json'), 'utf8')) as Building; // what is there now has its version before it is replaced
  if (!existsSync(at(id, 'building-read.json'))) copyFileSync(at(id, 'building.json'), at(id, 'building-read.json'));
  const next = JSON.parse(text) as Building, accepts = !!standing(next) && !standing(before);
  if (accepts && me && !me.local && next.accepted!.by !== me.name) { next.accepted!.by = me.name; text = JSON.stringify(next); } // nobody signs for somebody else
  whole(at(id, 'building.json'), text);
  const n = versionsOf(id).at(-1)!.n;
  return n === was ? null : { version: n, accepted: accepts };
}

function rowOf(d: Kept): Drawing {
  const row: Drawing = { ...d, versions: 0, source: ['pdf', 'dxf'].map((k) => statSync(at(d.id, `input.${k}`), { throwIfNoEntry: false })?.size).find(Boolean) }, s = statusOf(d.id) as { error?: string | null } | null;
  if (d.state === 'failed') row.why = s?.error || 'The upload was cut short.';
  if (d.state !== 'read') return row;
  try { // ponytail: every reading is opened for each look at the list, some 50 KB each; keep these counts in a file when a list has hundreds
    const b = JSON.parse(readFileSync(at(d.id, 'building.json'), 'utf8')) as Building, all = versionsOf(d.id);
    return { ...row, floors: b.levels.length, picture: b.levels.find((lv) => lv.sheet)?.sheet!.picture, open: b.levels.reduce((n, lv, i) => n + toCheck(lv, i).length, 0), accepted: b.accepted?.by, versions: all.length, last: all.at(-1) };
  } catch { return { ...row, state: 'failed', why: 'Its building is damaged and could not be opened.' }; }
}

/** Every project with its drawings, the one changed last first; for someone, those they have a role in. */
export function projects(me?: Me): Project[] {
  const said = names(), by = new Map<string, Drawing[]>();
  for (const d of kept().filter((k) => !me || may(me, k.id)).map(rowOf)) { const p = projectOf(d.id); by.set(p, [...(by.get(p) ?? []), d]); }
  const latest = (p: Project) => Math.max(...p.drawings.map((d) => d.last?.at ?? d.at));
  return [...by].map(([id, drawings]) => ({ id, name: said[id]?.name ?? plain(drawings.at(-1)!.name), drawings, ...(me && { role: roleIn(me, id)! }), ...(me && !me.local && atLeast(roleIn(me, id), 'admin') && { people: said[id]?.people ?? {} }) })).sort((a, b) => latest(b) - latest(a));
}

export function rename(project: string, name: string) {
  const said = names();
  said[project] = { ...said[project], name: name.trim().slice(0, 120) };
  keepNames(said);
}

/** Put a drawing with another building's, or, with null, in a project of its own. */
export function move(id: string, to: string | null) {
  if (to && !projects().some((p) => p.id === to)) return false;
  if (!to && !projects().some((p) => p.id === projectOf(id) && p.drawings.length > 1)) return true; // it is alone already
  const from = projectOf(id);
  // the drawing that began a project cannot start it a second time while others are in it: it gets another id
  const own = to ?? (projects().some((p) => p.id === id && p.drawings.some((d) => d.id !== id)) ? `${id}-own` : id);
  if (!to) keepNames({ ...names(), [own]: { people: names()[from]?.people } }); // the same people as before
  whole(at(id, 'project.txt'), own);
  return true;
}
