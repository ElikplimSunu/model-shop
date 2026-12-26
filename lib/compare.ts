// What changed between two issues of a drawing set: two readings laid on each other by their grid letters, wall by wall.
import { nearest } from './edit.ts';
import { circleOf, lengthOf, onPaper, pointOn, wallsOf, type Building, type Level, type Opening, type Point } from './building.ts';
import type { Cell, Table } from './xlsx.ts';

type Line = { from: Point; to: Point; bow?: number };
export type Change = {
  what: 'added' | 'removed' | 'moved' | 'changed'; kind: 'wall' | 'door' | 'window' | 'floor';
  level: number; // the floor of the later building; for a floor that is gone, the one now nearest to its place
  text: string; was?: Line & { t: number }; now?: Line & { t: number }; // both where they lie on the later building's plan
};
export type Comparison = { changes: Change[]; notes: string[] };

export const LEAST = 0.05; // metres: two readings of one drawing differ by less, so nothing smaller is called a change
const REACH = 2; // a wall or door that went further than this is one removed and one added

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]], add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1], dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const middle = (w: Line): Point => pointOn(w, lengthOf(w) / 2);
const median = (v: number[]) => [...v].sort((a, z) => a - z)[Math.floor(v.length / 2)];
const m = (v: number) => `${v.toFixed(2)} m`, mm = (v: number) => Math.round(v * 1000);
/** A move in words, as it looks on the sheet. */
const way = ([x, y]: Point) => [Math.abs(x) >= 0.02 && `${m(Math.abs(x))} to the ${x > 0 ? 'right' : 'left'}`, Math.abs(y) >= 0.02 && `${m(Math.abs(y))} ${y > 0 ? 'up' : 'down'}`].filter(Boolean).join(' and ');

type Wall = Line & { t: number; out: boolean; L: number; u: Point };
const wall = (from: Point, to: Point, t: number, out: boolean, bow?: number): Wall => { const L = dist(from, to); return { from, to, t, out, ...(bow && { bow }), L, u: L ? [(to[0] - from[0]) / L, (to[1] - from[1]) / L] : [1, 0] }; };
const off = (w: Wall, p: Point) => { const d = sub(p, w.from); return d[1] * w.u[0] - d[0] * w.u[1]; }; // metres to the left of the wall's line
const s = (w: Wall, p: Point) => dot(sub(p, w.from), w.u); // metres along it
const parallel = (a: Wall, b: Wall) => Math.abs(a.u[0] * b.u[1] - a.u[1] * b.u[0]) < 0.03;
const lap = (a: Wall, b: Wall) => { const [p, q] = [s(a, b.from), s(a, b.to)]; return Math.min(a.L, Math.max(p, q)) - Math.max(0, Math.min(p, q)); };
const gap = (w: Wall, p: Point) => { if (w.bow) return nearest(w, p).gap; const k = Math.max(0, Math.min(w.L, s(w, p))); return dist(add(w.from, [w.u[0] * k, w.u[1] * k]), p); };

/** A floor's walls, moved by `by`. Pieces of one wall in a row count as one, because a reader may cut it at a crossing and may not. */
function walls(b: Building, lv: Level, by: Point): Wall[] {
  const all = wallsOf(lv).filter((w) => w.length > 0.01).map((w) => wall(add(w.from, by), add(w.to, by), w.thickness ?? b.wallThickness, w.exterior, w.bow));
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const [a, c] = [all[i], all[j]];
    if (a.bow || c.bow || a.out !== c.out || Math.abs(a.t - c.t) > 0.005 || !parallel(a, c) || Math.abs(off(a, c.from)) > 0.02 || Math.abs(off(a, c.to)) > 0.02 || lap(a, c) < -0.02) continue;
    const ends = [a.from, a.to, c.from, c.to].sort((p, q) => s(a, p) - s(a, q));
    all[i] = wall(ends[0], ends[3], a.t, a.out); all.splice(j, 1); i = -1; break;
  }
  return all;
}

type Hole = Line & { o: Opening; door: boolean; t: number; host: Wall };
function holes(b: Building, lv: Level, by: Point, hosts: Wall[]): Hole[] {
  const raw = wallsOf(lv);
  return (lv.openings ?? []).flatMap((o) => {
    const w = raw[o.wall]; if (!w?.length) return [];
    const at = (k: number): Point => add(by, pointOn(w, k));
    const line = { from: at(o.at), to: at(o.at + o.width) }, c = middle(line);
    const host = hosts.reduce((best, h) => (gap(h, c) + (h.out === w.exterior ? 0 : 1) < gap(best, c) + (best.out === w.exterior ? 0 : 1) ? h : best), hosts[0]);
    return [{ ...line, o, door: o.kind === 'door' || (o.kind === undefined && o.sill === undefined), t: w.thickness ?? b.wallThickness, host }];
  });
}

/** Take pairs from two lists, the best first, until none is allowed. `cost` gives undefined for a pair that cannot be. */
function pair<A, B>(as: A[], bs: B[], cost: (a: A, b: B) => number | undefined): [A, B][] {
  const all = as.flatMap((a) => bs.map((b) => ({ a, b, c: cost(a, b) }))).filter((p): p is { a: A; b: B; c: number } => p.c !== undefined).sort((x, y) => x.c - y.c);
  const [ga, gb] = [new Set<A>(), new Set<B>()], out: [A, B][] = [];
  for (const { a, b } of all) if (!ga.has(a) && !gb.has(b)) { ga.add(a); gb.add(b); out.push([a, b]); }
  return out;
}

function floor(before: Building, a: Level, after: Building, b: Level, by: Point, level: number): Change[] {
  const out: Change[] = [], [A, B] = [walls(before, a, by), walls(after, b, [0, 0])], twin = new Map<Wall, Wall>(), back = new Set<Wall>();
  const left = () => [A.filter((w) => !twin.has(w)), B.filter((w) => !back.has(w))] as const;
  const match = (cost: (p: Wall, q: Wall) => number | undefined) => { const [x, y] = left(), got = pair(x, y, (p, q) => (p.out === q.out && parallel(p, q) ? cost(p, q) : undefined)); for (const [p, q] of got) { twin.set(p, q); back.add(q); } return got; };
  const apart = (p: Wall, q: Wall) => Math.max(Math.abs(off(p, q.from)), Math.abs(off(p, q.to)));
  const ends = (p: Wall, q: Wall): [Point, Point][] => (dot(p.u, q.u) > 0 ? [[p.from, q.from], [p.to, q.to]] : [[p.from, q.to], [p.to, q.from]]);
  const same = match((p, q) => { const d = Math.max(...ends(p, q).map(([x, y]) => dist(x, y))); return d < LEAST ? d : undefined; });
  const stretched = match((p, q) => (apart(p, q) < LEAST && lap(p, q) > 0.5 * Math.min(p.L, q.L) ? Math.abs(p.L - q.L) : undefined));
  const moved = match((p, q) => { const d = dist(middle(p), middle(q)), side = apart(p, q); return side < REACH && Math.abs(p.t - q.t) < 0.03 && (lap(p, q) > 0.5 * Math.max(p.L, q.L) || (side < LEAST && d < REACH && Math.abs(p.L - q.L) < LEAST)) ? d : undefined; });

  const name = (w: Wall) => (w.out ? 'Outside wall' : 'Inside wall');
  const [H, G] = [holes(before, a, by, A), holes(after, b, [0, 0], B)];
  const call = (h: Hole) => `${h.door ? 'Door' : 'Window'}${h.o.tag ? ` ${h.o.tag}` : ''}`;
  const carried = (list: Hole[], w: Wall) => { // the doors and windows that go where their wall goes
    const own = list.filter((h) => h.host === w), doors = own.filter((h) => h.door).length, n = own.length - doors;
    const said = [doors && `${doors} ${doors === 1 ? 'door' : 'doors'}`, n && `${n} ${n === 1 ? 'window' : 'windows'}`].filter(Boolean).join(' and ');
    return !said ? '' : own.length === 1 ? `, with ${call(own[0]).replace(/^./, (c) => c.toLowerCase())}` : `, with its ${said}`;
  };
  const shift = (p: Wall): Point => { const q = twin.get(p); if (!q) return [0, 0]; const d = off(p, middle(q)); return lap(p, q) > 0 ? [-p.u[1] * d, p.u[0] * d] : sub(middle(q), middle(p)); };
  for (const [p, q] of moved) out.push({ what: 'moved', kind: 'wall', level, text: `${name(q)} moved ${way(shift(p))}${carried(H, p)}`, was: p, now: q });
  for (const [p, q] of stretched) { // an end that only followed a wall that moved is that wall's change, not one of its own
    if (ends(p, q).every(([x, y]) => dist(x, y) < LEAST || moved.some(([v, w]) => gap(v, x) < v.t / 2 + 0.1 && gap(w, y) < w.t / 2 + 0.1))) continue;
    out.push({ what: 'changed', kind: 'wall', level, text: `${name(q)} is ${m(Math.abs(q.L - p.L))} ${q.L > p.L ? 'longer' : 'shorter'}`, was: p, now: q });
  }
  for (const [p, q] of [...same, ...stretched, ...moved]) if (Math.abs(p.t - q.t) > 0.01) out.push({ what: 'changed', kind: 'wall', level, text: `${name(q)}: ${mm(p.t)} mm thick, now ${mm(q.t)} mm`, was: p, now: q });
  for (const [p, q] of [...same, ...stretched, ...moved]) {
    const was = (p.bow ?? 0) * (dot(p.u, q.u) > 0 ? 1 : -1), now = q.bow ?? 0, r = (w: Wall) => m(circleOf(w)!.r); // the same bend drawn from the other end has the other sign
    if (Math.abs(was - now) >= LEAST) out.push({ what: 'changed', kind: 'wall', level, text: `${name(q)}: ${was ? `curved, radius ${r(p)}` : 'straight'}, now ${now ? `curved, radius ${r(q)}` : 'straight'}`, was: p, now: q });
  }
  const [gone, fresh] = left();
  for (const p of gone) out.push({ what: 'removed', kind: 'wall', level, text: `${name(p)} removed, ${m(lengthOf(p))} long${carried(H, p)}`, was: p });
  for (const q of fresh) out.push({ what: 'added', kind: 'wall', level, text: `${name(q)} added, ${m(lengthOf(q))} long${carried(G, q)}`, now: q });

  // doors and windows: where each should be if it went with its wall. Those of a wall that came or went are told with it.
  const [hs, gs] = [H.filter((h) => twin.has(h.host)), G.filter((g) => back.has(g.host))];
  const from = (h: Hole) => add(middle(h), shift(h.host));
  const pairs = pair(hs, gs, (h, g) => {
    if (h.door !== g.door) return undefined;
    const d = dist(from(h), middle(g)), stays = d < LEAST || (d < 0.3 && d < Math.abs(h.o.width - g.o.width)); // a wider door keeps one jamb
    return stays ? d : twin.get(h.host) === g.host && d < REACH && Math.abs(h.o.width - g.o.width) < 0.1 && h.o.tag === g.o.tag ? 10 + d : undefined;
  });
  for (const [h, g] of pairs) {
    const step = sub(middle(g), from(h)), news = [
      Math.abs(g.o.width - h.o.width) > 0.02 && `${m(h.o.width)} wide, now ${m(g.o.width)}`, Math.abs(g.o.height - h.o.height) > 0.02 && `${m(h.o.height)} high, now ${m(g.o.height)}`,
      !g.door && Math.abs((g.o.sill ?? 0) - (h.o.sill ?? 0)) > 0.02 && `sill at ${m(h.o.sill ?? 0)}, now ${m(g.o.sill ?? 0)}`,
      g.door && h.o.door && g.o.door && h.o.door !== g.o.door && `${h.o.door}, now ${g.o.door}`,
    ].filter(Boolean);
    const kind = g.door ? 'door' as const : 'window' as const;
    if (news.length) out.push({ what: 'changed', kind, level, text: `${call(g)}: ${news.join('; ')}`, was: h, now: g });
    else if (dist(step, [0, 0]) >= LEAST) out.push({ what: 'moved', kind, level, text: `${call(g)} moved ${way(step)}`, was: h, now: g });
  }
  const [ph, pg] = [new Set(pairs.map((p) => p[0])), new Set(pairs.map((p) => p[1]))];
  for (const h of hs) if (!ph.has(h)) out.push({ what: 'removed', kind: h.door ? 'door' : 'window', level, text: `${call(h)} removed, ${m(h.o.width)} wide`, was: h });
  for (const g of gs) if (!pg.has(g)) out.push({ what: 'added', kind: g.door ? 'door' : 'window', level, text: `${call(g)} added, ${m(g.o.width)} wide`, now: g });
  return out.map((c) => ({ ...c, ...(c.was && { was: only(c.was) }), ...(c.now && { now: only(c.now) }) }));
}

const only = ({ from, to, t, bow }: Line & { t: number }) => ({ from, to, t, ...(bow && { bow }) });
const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Everything that changed from `before` to `after`, in the later building's metres. */
export function compare(before: Building, after: Building): Comparison {
  const notes: string[] = [], changes: Change[] = [];
  const steps = (k: 'x' | 'y') => (before.grids ?? []).flatMap((g) => { const h = after.grids?.find((o) => o.name === g.name && o[k] !== undefined); return g[k] !== undefined && h ? [h[k]! - g[k]!] : []; });
  const [xs, ys] = [steps('x'), steps('y')], by: Point = [xs.length ? median(xs) : 0, ys.length ? median(ys) : 0];
  if (!xs.length || !ys.length) notes.push('The two share no grid letters or numbers in one direction or both, so they were laid corner on corner. If the building grew at its lower left corner, everything will look moved.');
  else if ([...xs.map((v) => v - by[0]), ...ys.map((v) => v - by[1])].some((v) => Math.abs(v) > LEAST)) notes.push('The grid itself changed: some grid lines are further apart or closer than before.');

  const height = (b: Building, i: number) => b.levels.slice(0, i).reduce((h, lv) => h + lv.height + (b.slab ?? 0.2), b.base ?? 0);
  const [A, B] = [before, after].map((b) => b.levels.map((lv, i) => ({ lv, i, name: plain(lv.name), h: height(b, i) })));
  const twins = pair(A, B, (a, b) => (a.name === b.name ? Math.abs(a.h - b.h) / 100 : undefined));
  const [ta, tb] = [new Set(twins.map((t) => t[0])), new Set(twins.map((t) => t[1]))];
  twins.push(...pair(A.filter((a) => !ta.has(a)), B.filter((b) => !tb.has(b)), (a, b) => (Math.abs(a.h - b.h) < 0.6 ? Math.abs(a.h - b.h) : undefined)));
  for (const b of B) {
    const a = twins.find((t) => t[1] === b)?.[0];
    if (!a) { changes.push({ what: 'added', kind: 'floor', level: b.i, text: 'This floor is new' }); continue; }
    if (Math.abs(a.lv.height - b.lv.height) >= LEAST) changes.push({ what: 'changed', kind: 'floor', level: b.i, text: `Floor to ceiling: ${m(a.lv.height)}, now ${m(b.lv.height)}` });
    changes.push(...floor(before, a.lv, after, b.lv, by, b.i));
  }
  for (const a of A) if (!twins.some((t) => t[0] === a)) changes.push({ what: 'removed', kind: 'floor', level: Math.min(a.i, B.length - 1), text: `${a.lv.name} is gone` });
  return { changes, notes };
}

/** The list as a spreadsheet, each change with its place on the later drawing's paper. */
export function changeTable(b: Building, { changes, notes }: Comparison, against: string, least = LEAST): Table[] {
  const head = ['Floor', 'What', 'Part', 'Change', 'PDF page', 'Sheet', 'From the left of the sheet, mm', 'From the top of the sheet, mm'];
  const rows = changes.map((c): Cell[] => {
    const lv = b.levels[c.level], sheet = lv.sheet, line = c.now ?? c.was, at = line && middle(line);
    return [lv.name, c.what[0].toUpperCase() + c.what.slice(1), c.kind[0].toUpperCase() + c.kind.slice(1), c.text, sheet?.page ?? null, sheet?.name ?? null,
      ...(sheet && at ? onPaper(sheet, at) : [null, null])];
  });
  return [
    { name: 'Changes', widths: [28, 10, 10, 60, 8, 10, 14, 14], head, rows },
    { name: 'About', widths: [24, 100], rows: [['Later', b.name], ['Compared with', against], ['Counted from', `${Math.round(least * 100)} cm: smaller differences are how finely a drawing can be read.`], ...notes.map((n): Cell[] => ['Note', n])] },
  ];
}
