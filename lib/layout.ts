// Where rooms go when somebody said only which ones and how large: on both sides of a hall, as in most flats and offices.
// Small language models can name rooms and sizes, but not keep six rectangles from lying on each other; this does that part, by fixed rules.
import { IS, type Asked, type Plan } from './drawn.ts';

type Floor = Plan['floors'][number];
type Wanted = Omit<Asked, 'x' | 'y'>;
type Put = Wanted & { w: number }; // w: its width in a row of a given depth

const round = (v: number) => Math.round(v * 20) / 20, size = (w: number, d: number) => `${+w.toFixed(2)} by ${+d.toFixed(2)} m`;
const low = (s: string) => s.trim().toLowerCase();
const least = (r: Wanted) => (IS.wet.test(r.name) ? 1.4 : IS.dark.test(r.name) ? 1 : IS.bed.test(r.name) ? 2.4 : 2.1); // m: narrower is no use

/** How wide a room is in a row of this depth: as it was asked for, turned a quarter if that fits, or else of the same area. */
function fit(r: Wanted, D: number): number {
  return Math.abs(r.depth - D) <= 0.25 ? r.width : Math.abs(r.width - D) <= 0.25 ? r.depth : round(Math.max(least(r), (r.width * r.depth) / D));
}

/** The depth of a row that leaves most of its rooms as they were asked for, and none of them a corridor. */
function depthFor(rooms: Wanted[]): number {
  const all = [...new Set(rooms.filter((r) => !IS.wet.test(r.name)).concat(rooms.every((r) => IS.wet.test(r.name)) ? rooms : []).flatMap((r) => [r.depth, r.width]))].filter((v) => v >= 2 && v <= 12);
  const cost = (D: number) => rooms.reduce((s, r) => { const w = fit(r, D), long = Math.max(w / D, D / w), same = w === r.width || w === r.depth; return s + (same ? 0 : 0.15) + (w === r.width ? 0 : 0.02) + (IS.wet.test(r.name) ? 0.2 : 1) * Math.max(0, long - 1.7) ** 2; }, 0);
  return all.sort((a, z) => cost(a) - cost(z) || z - a)[0] ?? 3.5;
}

/** Every order of a few things. */
const orders = <T,>(all: T[]): T[][] => (all.length < 2 ? [all] : all.flatMap((x, i) => orders([...all.slice(0, i), ...all.slice(i + 1)]).map((rest) => [x, ...rest])));

/** Side by side: rooms with a door between them next to each other, else in the order they were named. */
function inRow<T extends Wanted>(rooms: T[], links: [string, string][]): T[] {
  const next = (row: T[]) => links.filter(([a, b]) => { const [i, j] = [a, b].map((n) => row.findIndex((r) => low(r.name) === n)); return i >= 0 && j >= 0 && Math.abs(i - j) > 1; }).length;
  const cost = (row: T[]) => next(row) * 10 + row.reduce((s, r, i) => s + Math.abs(i - rooms.indexOf(r)) * 0.01, 0);
  if (rooms.length <= 6) return orders(rooms).sort((a, z) => cost(a) - cost(z))[0];
  const row = [...rooms];
  for (const [a, b] of links) { const i = row.findIndex((r) => low(r.name) === a), j = row.findIndex((r) => low(r.name) === b); if (i >= 0 && j >= 0 && Math.abs(i - j) > 1) { const [x] = row.splice(j, 1); row.splice(row.findIndex((r) => low(r.name) === a) + 1, 0, x); } }
  return row;
}

/** Which rooms go to the front and which behind the hall: living rooms to the front, bedrooms to the back, both rows about as long. */
function sides(rooms: Wanted[], links: [string, string][]): [Wanted[], Wanted[]] {
  const cost = (front: Set<Wanted>) => {
    let s = 0;
    for (const r of rooms) { const a = r.width * r.depth; s += front.has(r) ? a : -a; }
    s = Math.abs(s) / 4;
    for (const r of rooms) s += front.has(r) ? (IS.bed.test(r.name) ? 1.5 : IS.wet.test(r.name) ? 0.5 : 0) : IS.living.test(r.name) ? 1.5 : 0;
    const of = (n: string) => rooms.find((r) => low(r.name) === n);
    for (const [a, b] of links) { const [p, q] = [of(a), of(b)]; if (p && q && front.has(p) !== front.has(q)) s += 12; }
    return s;
  };
  let best = new Set(rooms.filter((r) => IS.living.test(r.name)));
  if (rooms.length <= 11) { for (let k = 0; k < 2 ** rooms.length; k++) { const set = new Set(rooms.filter((_, i) => (k >> i) & 1)); if (cost(set) < cost(best) - 1e-9) best = set; } }
  else for (let more = true; more;) { more = false; for (const r of rooms) { const set = new Set(best); if (!set.delete(r)) set.add(r); if (cost(set) < cost(best) - 1e-9) { best = set; more = true; } } }
  return [rooms.filter((r) => best.has(r)), rooms.filter((r) => !best.has(r))];
}

/** How much of a floor stands on the one under it, 0 to 1. */
function carried(over: Asked[], under: Asked[]): number {
  const both = (a: Asked, b: Asked) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.depth, b.y + b.depth) - Math.max(a.y, b.y));
  return over.reduce((s, a) => s + under.reduce((t, b) => t + both(a, b), 0), 0) / over.reduce((s, a) => s + a.width * a.depth, 0);
}

export const bare = (floors: Floor[]): Floor[] => floors.map((f) => ({ ...f, rooms: f.rooms.map((r) => ({ ...r, x: undefined, y: undefined })) }));

/** The same floors with a place for every room. Those that have one already stay as they are, unless a floor would hang in the air. */
export function laid(floors: Floor[], notes: string[]): { floors: (Omit<Floor, 'rooms'> & { rooms: Asked[] })[] } {
  const all = floors.flatMap((f) => f.rooms), placed = all.filter((r) => r.x !== undefined && r.y !== undefined);
  if (placed.length === all.length) {
    const air = floors.findIndex((f, i) => i > 0 && carried(f.rooms as Asked[], floors[i - 1].rooms as Asked[]) < 0.5);
    if (air < 0) return { floors: floors as (Omit<Floor, 'rooms'> & { rooms: Asked[] })[] };
    notes.push(`${floors[air].name?.trim() || `Floor ${air + 1}`} was put beside the floor under it, not on it. So all rooms were laid out again, on both sides of a hall.`);
    return laid(bare(floors), notes);
  }
  if (placed.length) { notes.push('Only some of the rooms came with a place. So all were laid out on both sides of a hall.'); return laid(bare(floors), notes); }
  const ways = (r: Wanted) => IS.hall.test(r.name) || /stair/i.test(r.name), real = floors.filter((f) => !f.rooms.every(ways)); // a hall and stairs alone are no floor: every floor gets a hall anyway
  if (real.length && real.length < floors.length) return laid(real, notes);
  const changed: string[] = [], plans = floors.map((f, i) => {
    const stairs = f.rooms.filter((r) => /stair/i.test(r.name)), hall = real.length ? f.rooms.find((r) => IS.hall.test(r.name) && !stairs.includes(r)) : undefined, rest = f.rooms.filter((r) => r !== hall && !(stairs.includes(r) && real.length && floors.length > 1));
    const links = (f.doors ?? []).map((d): [string, string] => [low(d.from), low(d.to)]);
    return { f, hall, links, rest, lone: floors.length === 1 && !hall && rest.length <= 3, rows: sides(rest, links), name: hall?.name ?? (i ? 'Landing' : 'Hall') };
  });
  if (plans[0].lone) { // a room or three need no hall: the one that leads to the others is between them
    const { f, rest, links } = plans[0], D = depthFor(rest), first = [...rest].sort((p, q) => Number(IS.living.test(q.name)) - Number(IS.living.test(p.name)) || q.width * q.depth - p.width * p.depth)[0];
    const row = rest.length === 3 && !links.length ? [rest.find((r) => r !== first)!, first, rest.filter((r) => r !== first)[1]] : inRow(rest, links);
    const rooms = along(row.map((r) => ({ ...r, w: fit(r, D) })), 0, D, changed);
    said(notes, changed);
    return { floors: [{ ...f, rooms }] };
  }
  const deep = ([0, 1] as const).map((k) => depthFor(plans.flatMap((p) => p.rows[k]))), several = floors.length > 1;
  const H = Math.max(several ? 2.1 : 1.3, Math.min(3, ...plans.flatMap((p) => (p.hall ? [Math.min(p.hall.width, p.hall.depth)] : [])), several ? 2.1 : 1.3)); // with stairs in it one still has to get past them
  const out = plans.map(({ f, rows, links, name }) => {
    const put = rows.map((row, k) => inRow(row, links).map((r): Put => ({ ...r, w: fit(r, deep[k]) }))), long = put.map((row) => row.reduce((s, r) => s + r.w, 0)), W = Math.max(...long);
    put.forEach((row, k) => { // a plain outline, rather than a small step in it
      const more = W - long[k];
      if (!long[k] || more < 0.01 || more > W * 0.22) return;
      const small = (r: Put) => IS.wet.test(r.name) || IS.dark.test(r.name), takes = row.find(small) ?? row.find((r) => r.w !== r.width) ?? (more <= 0.45 ? [...row].sort((p, q) => p.w - q.w)[0] : undefined), some = takes ? Math.min(more, 0.45) : 0; // the rooms that matter most keep their sizes, if it is only a little
      if (takes) takes.w = +(takes.w + some).toFixed(2);
      const rest = row.filter((r) => r !== takes || row.length === 1), all = rest.reduce((s, r) => s + r.w, 0);
      let left = +(more - some).toFixed(2);
      rest.forEach((r, n) => { const part = n === rest.length - 1 ? left : round(((more - some) * r.w) / all); r.w = +(r.w + part).toFixed(2); left = +(left - part).toFixed(2); });
    });
    const F = put[0].length ? deep[0] : 0;
    return { ...f, rooms: [...along(put[0], 0, deep[0], changed), { name, x: 0, y: F, width: +W.toFixed(2), depth: H }, ...along(put[1], F + H, deep[1], changed)] };
  });
  const added = plans.filter((p) => !p.hall).map((p) => p.name.toLowerCase());
  if (added.length) notes.push(`Added to lead to the other rooms: a ${[...new Set(added)].join(' and a ')}.`);
  said(notes, changed);
  return { floors: out };
}

/** Rooms from left to right, and which of them had to give way. */
function along(row: Put[], y: number, depth: number, changed: string[]): Asked[] {
  let x = 0;
  return row.map(({ w, ...r }) => {
    const at = x;
    x = +(x + w).toFixed(2);
    if (Math.max(Math.abs(w - r.width), Math.abs(depth - r.depth)) > 0.3 && Math.max(Math.abs(w - r.depth), Math.abs(depth - r.width)) > 0.3) changed.push(`${r.name} ${size(w, depth)}, not ${size(r.width, r.depth)}`);
    return { ...r, x: at, y, width: w, depth };
  });
}
const said = (notes: string[], changed: string[]) => { if (changed.length) notes.push(`To make the rooms fit together, these have other sizes: ${changed.join('; ')}.`); };
