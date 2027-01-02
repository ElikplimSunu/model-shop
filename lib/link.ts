// A building in a link: the whole of it is in the address, after the #, which a browser never sends to a server. Nothing is kept anywhere.
// #b= holds its numbers. #draw= holds the rooms it is drawn from, in words that a language model can copy without a mistake.
import { read } from './agent.ts';
import type { Building, Level } from './building.ts';
import { drawn, type Plan } from './drawn.ts';

const LONGEST = 24_000; // characters: programs for messages cut off longer addresses, and nobody can tell
const MOST = 3_000_000; // bytes of numbers that a link may unfold to
const HEAD = '#b=', DRAW = '#draw=';

/** What goes along: what one sees and measures. Not where on which sheet it was read, who accepted it, nor models of the visitor's own, which are on their computer alone. */
function packed(b: Building): { b: Building; left: number } {
  const { source: _s, accepted: _a, ...rest } = b; // eslint-disable-line @typescript-eslint/no-unused-vars -- left out on purpose
  let left = 0;
  const levels = b.levels.map((lv): Level => {
    const { sheet: _, maybe: _m, ...own } = lv; // eslint-disable-line @typescript-eslint/no-unused-vars -- the same
    const fixtures = lv.fixtures?.filter((f) => f.kind !== 'model');
    left += (lv.fixtures?.length ?? 0) - (fixtures?.length ?? 0);
    return {
      ...own, ...(fixtures && { fixtures }),
      ...(lv.walls && { walls: lv.walls.map(([p, q, t]): NonNullable<Level['walls']>[number] => (t === undefined ? [p, q] : [p, q, t])) }),
      ...(lv.openings && { openings: lv.openings.map(({ from: _f, sure: _u, checked: _c, ...o }) => o) }), // eslint-disable-line @typescript-eslint/no-unused-vars -- the same
    };
  });
  return { b: { ...rest, levels }, left };
}

const through = async (bytes: Uint8Array<ArrayBuffer>, by: CompressionStream | DecompressionStream) => {
  const out = new Blob([bytes]).stream().pipeThrough(by).getReader(), parts: Uint8Array<ArrayBuffer>[] = [];
  for (let size = 0, r = await out.read(); !r.done; r = await out.read()) { size += r.value.length; if (size > MOST) { void out.cancel(); throw new Error('too much'); } parts.push(r.value); }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
};

/** The link to this building on a copy of the app, and what had to stay behind. Or why there is none. */
export async function linkTo(b: Building, home: string): Promise<{ link?: string; note?: string; reason?: string }> {
  const { b: lean, left } = packed(b), bytes = await through(new TextEncoder().encode(JSON.stringify(lean)), new CompressionStream('deflate-raw'));
  let text = '';
  for (const v of bytes) text += String.fromCharCode(v);
  const link = `${home}${HEAD}${btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;
  if (link.length > LONGEST) return { reason: 'This building is too large for a link: many programs would cut it off. Send its .json file instead, from Download; its numbers go into the Numbers box.' };
  return { link, ...(left && { note: `${left === 1 ? 'The object of your own stays' : `The ${left} objects of your own stay`} on this computer.` }) };
}

const word = (s: string) => encodeURIComponent(s.trim()).replace(/%20/g, '+').replace(/[!'()*_~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`); // nothing that a chat program takes for bold or for the end of a link
const said = (s: string) => decodeURIComponent(s.replaceAll('+', ' '));

/** The link to the building that these rooms make: a name, then floor by floor "Kitchen,3,4" (width, depth, and where they were given x, y and windows), "door:A,B" and "open:A,B". */
export function planLink(plan: Plan, home: string): string {
  const own = (o: Record<string, string | undefined>) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`);
  return `${home}${DRAW}${[
    [word(plan.name), ...own({ roof: plan.roof, empty: plan.empty ? 'yes' : undefined })].join(';'),
    ...plan.floors.map((f) => [
      ...own({ floor: f.name && word(f.name), height: f.height?.toString() }),
      ...f.rooms.map((r) => [word(r.name), r.width, r.depth, r.x, r.y, r.windows].map((v) => v ?? '').join(',').replace(/,+$/, '')),
      ...(f.doors ?? []).map((d) => `${d.open ? 'open' : 'door'}:${word(d.from)},${word(d.to)}`),
    ].join(';')),
  ].join('/')}`;
}

/** The rooms in such an address. What is wrong with them, drawn() says. */
function planFrom(text: string): Plan {
  const [head, ...floors] = text.split('/'), num = (v?: string) => (v ? Number(v) : undefined), [name, ...how] = head.split(';'), has = (k: string, all: string[]) => all.find((x) => x.startsWith(`${k}:`))?.slice(k.length + 1);
  if (!floors.length || floors.length > 12) throw new Error('floors');
  return {
    name: said(name).slice(0, 80) || 'Building', ...(/^(flat|gable|hip)$/.test(has('roof', how) ?? '') && { roof: has('roof', how) as Plan['roof'] }), ...(has('empty', how) === 'yes' && { empty: true }),
    floors: floors.map((f) => {
      const all = f.split(';').filter(Boolean), rooms = all.filter((x) => !x.includes(':')), doors = all.filter((x) => /^(door|open):/.test(x)), title = has('floor', all), height = num(has('height', all));
      if (!rooms.length || rooms.length > 80 || doors.length > 120) throw new Error('rooms');
      return {
        ...(title && { name: said(title).slice(0, 40) }), ...(height && { height }),
        rooms: rooms.map((r) => { const [n, width, depth, x, y, windows] = r.split(','); return { name: said(n).slice(0, 40), width: Number(width), depth: Number(depth), ...(x && y && { x: Number(x), y: Number(y) }), ...(windows && { windows: Number(windows) }) }; }),
        ...(doors.length && { doors: doors.map((d) => { const [from, to] = d.slice(5).split(',').map(said); return { from, to, ...(d.startsWith('open') && { open: true }) }; }) }),
      };
    }),
  };
}

/** The building in an address, or why it cannot be had. Null when the address holds none. `ask`: the rooms it is drawn from. */
export async function fromLink(hash: string): Promise<{ b?: Building; ask?: Plan; notes?: string[]; reason?: string } | null> {
  if (hash.startsWith(DRAW)) {
    let ask: Plan;
    try { ask = planFrom(hash.slice(DRAW.length)); } catch { return { reason: 'This link is not whole, so the rooms in it cannot be drawn. Ask for it again.' }; }
    const { b, issues, notes } = drawn(ask);
    return b ? { b, ask, notes } : { reason: `The rooms in this link do not make a building. ${issues.slice(0, 3).join(' ')}` };
  }
  if (!hash.startsWith(HEAD)) return null;
  try {
    const text = atob(hash.slice(HEAD.length).replaceAll('-', '+').replaceAll('_', '/'));
    const { b, issues } = read(new TextDecoder().decode(await through(Uint8Array.from(text, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'))));
    return b ? { b: packed(b).b } : { reason: `The building in this link is not one that can be built. ${issues.slice(0, 3).join(' ')}` };
  } catch { return { reason: 'This link is not whole, so the building in it cannot be opened. It may have been cut off on the way: ask for it again, or for the .json file.' }; }
}
