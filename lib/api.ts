// What another program can do with this app: send a drawing, follow it, choose its floors, and fetch the building, its .ifc file and the
// list of doubts. app/api/v1 offers each over plain HTTP and lib/mcp.ts the same ones to agents. docs/API.md is the manual.
// A key sees only the drawings it sent. Who may do what is decided here, so both ways in follow the same rules.
import { existsSync, readFileSync } from 'node:fs';
import { checks, type Reading } from './agent';
import { problems, type Building } from './building';
import { again, at, byOf, enqueue, ID, kept, nameOf, remove, statusOf, stop } from './drawings';
import { withIfc } from './ifc-file';
import { EXTRAS, KINDS, type Extra, type Kind } from './ifc';
import { readers, take } from './intake';
import { note, type Who } from './log';
import { projectOf, versionsOf } from './projects';
import { left, settle, used, type Key } from './keys';
import { roomDoubts } from './outlines';

/** A refusal in plain words, with the HTTP status that says the same. */
export class No extends Error { constructor(readonly status: number, message: string) { super(message); } }

const who = (key: Key): Who => ({ id: `key ${key.name}`, name: `${key.name} (access key)` });
const newest = (id: string) => versionsOf(id).at(-1)?.n;
const MOST = 15; // dollars for one drawing, as on the page
type Read = Reading & { place?: number };

/** The status of a drawing this key sent. Someone else's is as unknown as one that never was. */
function mine(key: Key, id: string): Read {
  const s = ID.test(id) && byOf(id)?.key === key.hash ? statusOf(id) : null;
  if (!s) throw new No(404, 'There is no such drawing among those sent with this key.');
  return s as Read;
}

const failedFloors = (s: Read) => s.floors?.some((f) => f.state === 'failed') ?? false;
const chosen = (id: string) => existsSync(at(id, 'go.json'));
const stateOf = (s: Read, id: string) => (s.done ? (s.error ? 'failed' : 'read') : s.stage === 'queued' ? 'waiting' : s.stage === 'confirm' && !chosen(id) ? 'choose_floors' : 'reading');

/** How far a drawing is. */
export function progress(key: Key, id: string) {
  const s = mine(key, id), state = stateOf(s, id);
  return {
    id, name: nameOf(id), state,
    ...(state === 'waiting' && { place_in_line: s.place ?? 1 }),
    ...(state === 'reading' && { doing_now: s.log?.at(-1)?.replace(/^\d\d:\d\d:\d\d /, '') ?? 'starting' }),
    floors: (s.floors ?? []).map((f, floor) => ({ floor, name: f.name, state: f.state === 'done' ? 'read' : f.state === 'skipped' ? 'not_read' : f.state === 'walls' || f.state === 'furniture' ? 'reading' : f.state, ...(f.note && { note: f.note }) })),
    ai: !!byOf(id)?.dollars, spent_usd: s.cost ?? 0,
    ...(state === 'choose_floors' && { cost_to_read_all_usd: s.estimate ?? 0 }),
    ...(s.error && { error: s.error }),
    can_be_read_again: !!s.done && (!!s.error || failedFloors(s)),
  };
}

/** Take a drawing in. `ai` is the most, in dollars, that a model may be paid to read it; 0 reads it on this computer alone. */
export function send(key: Key, bytes: Buffer, name: string, ai = 0) {
  if (!(ai >= 0)) throw new No(400, 'ai is the most, in dollars, that reading this drawing may cost. Leave it out for a reading with no AI.');
  const has = left(key), dollars = Math.min(ai, MOST);
  if (has.drawings < 1) throw new No(429, `This key may send ${key.drawings} drawings a day, and has.`);
  if (dollars) {
    if (!readers().length) throw new No(409, 'No AI is set up here. Leave out ai for a reading with no AI.');
    if (dollars > has.dollars) throw new No(403, key.dollars ? `This key has $${has.dollars.toFixed(2)} left for AI readings, of $${key.dollars} in 30 days.` : 'This key may not use AI. Leave out ai for a reading with no AI.');
  }
  const got = take(bytes, name || 'drawing', !dollars, { key: key.hash, name: key.name, dollars });
  if ('error' in got) throw new No(got.status, got.error);
  used(key, got.id, dollars);
  note(who(key), 'sent in', { drawing: got.id, project: got.id });
  return progress(key, got.id);
}

/** Read the floors chosen (all of them when none are named), or read again what failed. */
export function read(key: Key, id: string, floors?: unknown) {
  const s = mine(key, id), count = s.floors?.length ?? 0;
  if (stateOf(s, id) === 'choose_floors') {
    const want = floors === undefined || floors === null ? [...Array(count).keys()] : floors;
    if (!Array.isArray(want) || !want.length || !want.every((n) => Number.isInteger(n) && n >= 0 && n < count)) throw new No(400, `floors is a list of floor numbers from 0 to ${count - 1}, as in the drawing's progress.`);
    enqueue(id, !!s.lines, want as number[]);
  } else if (s.done && (s.error || failedFloors(s))) {
    const most = byOf(id)!.dollars;
    if (most && most - (s.cost ?? 0) > left(key).dollars) throw new No(403, 'This key has too little left for AI readings to finish this one.');
    again(id);
    note(who(key), 'read', { drawing: id, project: projectOf(id) });
  } else throw new No(409, s.done ? 'This drawing has been read.' : `This drawing is not waiting for a choice of floors: it is ${stateOf(s, id)}.`);
  return progress(key, id);
}

function theirs(key: Key, id: string): Building {
  const s = mine(key, id);
  if (!s.done) throw new No(409, `This drawing has not been read yet: it is ${stateOf(s, id)}.`);
  if (s.error || !existsSync(at(id, 'building.json'))) throw new No(409, `This drawing could not be read. ${s.error ?? ''}`.trim());
  return JSON.parse(readFileSync(at(id, 'building.json'), 'utf8')) as Building;
}

/** The building as it stands: as read, or as corrected on the page since. */
export function building(key: Key, id: string): Building {
  const b = theirs(key, id);
  note(who(key), 'downloaded', { drawing: id, project: projectOf(id), version: newest(id), file: 'json' });
  return b;
}

/** The building as an .ifc file of that kind, without the parts named (lib/ifc.ts). */
export function ifc(key: Key, id: string, without: string[] = [], schema = 'IFC2X3'): Promise<{ text: string; name: string }> {
  const b = theirs(key, id), odd = without.find((w) => !Object.hasOwn(EXTRAS, w)), wrong = problems(b);
  if (odd !== undefined) throw new No(400, `without can name ${Object.keys(EXTRAS).join(', ')}, not ${odd.slice(0, 40)}.`);
  if (!Object.hasOwn(KINDS, schema)) throw new No(400, `schema can be ${Object.keys(KINDS).join(' or ')}, not ${schema.slice(0, 40)}.`);
  if (wrong.length) throw new No(409, `This reading has problems to fix on the page first. ${wrong[0]}`);
  return new Promise((ok, fail) => {
    withIfc({ b, without: without as Extra[], schema: schema as Kind, codes: null }, async (file, name) => { note(who(key), 'downloaded', { drawing: id, project: projectOf(id), version: newest(id), file: 'ifc' }); ok({ text: readFileSync(file, 'utf8'), name: `${name}.ifc` }); return new Response(); })
      .then(async (r) => { if (!r.ok) fail(new No(r.status, (await r.json()).error)); }, fail);
  });
}

/** Everything in the reading that a person should look at, all of it. */
export function doubts(key: Key, id: string) {
  const b = theirs(key, id), s = mine(key, id), c = checks(b, Infinity);
  return {
    warnings: [...(s.warning ? [s.warning] : []), ...problems(b)],
    left_out: (s.left_out ?? []).map((p) => ({ name: p.name, why: p.why })),
    floors: (s.floors ?? []).filter((f) => f.doubts?.length || f.state === 'failed').map((f) => ({ name: f.name, not_sure_of: f.doubts ?? [], ...(f.state === 'failed' && { failed: f.note }) })),
    parts: 'check_first' in c ? c.check_first : [],
    rooms: b.levels.flatMap((lv) => roomDoubts(b, lv).map((why) => ({ floor: lv.name, why }))),
    an_empty_list_means: 'each part has a second sign in the drawing that it is there, which is no proof',
  };
}

/** The drawings this key sent that are still here, newest first, and what the key has left. */
export function list(key: Key) {
  const has = left(key);
  return { drawings: kept().filter((d) => byOf(d.id)?.key === key.hash).map((d) => progress(key, d.id)), left: { drawings_today: has.drawings, ai_usd: has.dollars, requests_a_minute: key.requests } };
}

/** Delete a drawing and everything made from it. */
export async function drop(key: Key, id: string) {
  const s = mine(key, id), idle = s.done || stateOf(s, id) === 'choose_floors' || s.stage === 'queued', most = byOf(id)!.dollars;
  await stop(id);
  if (most) settle(id, idle ? s.cost ?? 0 : most); // stopped half way: what was under way is not known, so all of it counts
  const project = projectOf(id);
  await remove(id);
  note(who(key), 'deleted', { drawing: id, project });
  return { deleted: id };
}
