'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import Stroke from './Stroke';
import { extents, lengthOf, pointOn, straights, wallsOf, type Building, type Fixture, type Point } from '@/lib/building';
import type { Change } from '@/lib/compare';
import { ends, floorsOf, same, type Part } from '@/lib/edit';
import { thingName } from '@/lib/find';
import { along, loadOf, loose, rest, worldFor, type Load } from '@/lib/furnish';
import { doubtOf } from '@/lib/outlines';
import { footprint, planOf } from '@/lib/plan';
import { clear, holds, roomsOf, type Room, type Rule } from '@/lib/rooms';
import type { Place } from '@/lib/walk';
import type { Furnishing } from './Furnish';

/** The room that is picked, by its floor and the point inside it: that point stays put when the way of measuring changes. */
export type Picked = { level: number; at: string } | null;
export const keyOf = (r: Room) => r.at.join();
export const titleOf = (r: Room) => [r.number, r.name].filter(Boolean).join(' ') || 'No name';

const PAD = 46; // px round the building: overall sizes on the left and below, grid letters above and to the right
const FOOT = 26; // and the scale bar under it all
const wide = (text: string, px: number) => text.length * px * 0.56; // near enough to know whether a label fits its room

/** The furniture of a floor to take hold of: dragged, or moved ten centimetres at a time with the arrow keys. It stays out of walls and of other things; a small thing goes on top of a desk that it is dragged over. */
function Things({ b, level, rooms, furnish: { chosen, act }, path, at }: { b: Building; level: number; rooms: Room[]; furnish: Furnishing; path: (f: Fixture) => string; at: (x: number, y: number) => Point }) {
  const [drag, setDrag] = useState<{ i: number; f: Fixture; moved: boolean } | null>(null), hold = useRef<{ off: Point; from: Point; place: Place } | null>(null);
  const load = useMemo((): Load | null => (drag ? loadOf(b, { level, i: drag.i }) : null), [drag?.i, b, level]); // eslint-disable-line react-hooks/exhaustive-deps -- the same all the while it is dragged
  const all = b.levels[level].fixtures ?? [], floor = floorsOf(b)[level];
  const point = (ev: React.PointerEvent<SVGElement>): Point => { const r = ev.currentTarget.ownerSVGElement!.getBoundingClientRect(); return at(ev.clientX - r.left, ev.clientY - r.top); };
  return (
    <g className="things" data-loose>
      {all.map((f, i) => ({ f, i })).sort((p, q) => (p.f.up ?? 0) - (q.f.up ?? 0)).map(({ f, i }) => { // what stands on something is drawn over it
        if (!loose(f)) return <path key={i} d={path(f)} />;
        const now = drag?.i === i ? drag.f : drag && load?.on.has(i) ? along(f, load.was, drag.f) : f, on = chosen?.level === level && chosen.i === i;
        return (
          <path key={i} d={path(now)} role="button" tabIndex={0} aria-pressed={on} aria-label={`${thingName(f)}, ${f.size[0].toFixed(2)} by ${f.size[1].toFixed(2)} m`}
            onClick={(ev) => ev.stopPropagation()} onFocus={() => { if (!on && !drag) act.choose({ level, i }); }}
            onPointerDown={(ev) => {
              if (ev.button !== 0) return;
              ev.stopPropagation(); ev.currentTarget.setPointerCapture(ev.pointerId);
              const p = point(ev);
              hold.current = { off: [f.at[0] - p[0], f.at[1] - p[1]], from: p, place: worldFor(b, { level, i }) };
              setDrag({ i, f, moved: false }); act.choose({ level, i });
            }}
            onPointerMove={(ev) => {
              const h = hold.current;
              if (!h || !drag) return;
              const p = point(ev), to: Point = [p[0] + h.off[0], p[1] + h.off[1]];
              if (!drag.moved && Math.hypot(p[0] - h.from[0], p[1] - h.from[1]) < 0.05) return; // a click with a shaking hand
              const got = rest(h.place, rooms.find((r) => holds(r, to)) ?? null, { ...f, at: to }, floor, undefined, load ?? undefined);
              if (got) setDrag({ i, f: got, moved: true });
            }}
            onPointerUp={() => { hold.current = null; if (drag?.moved) act.drag({ level, i }, drag.f); setDrag(null); }} onPointerCancel={() => { hold.current = null; setDrag(null); }}
            onKeyDown={(ev) => {
              const by = ({ ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, Point>)[ev.key];
              if (by) { ev.preventDefault(); act.shift([by[0] * 0.1, by[1] * 0.1]); } else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); act.choose({ level, i }); }
            }}><title>{thingName(f)}</title></path>
        );
      })}
    </g>
  );
}

/**
 * One floor from above, to scale, drawn from the same numbers as the 3D view. A door is
 * drawn with its swing when the numbers say how it opens, and as a gap when they do not. One room at a time is in the tab order; the arrow keys go through them in the list's order.
 */
export default function FloorPlan({ b, level, rule, picked, onPick, zoom, furnish, part, onPart, changes, change, dots }: { b: Building; level: number; rule: Rule; picked: Picked; onPick: (p: Picked) => void; zoom: number; furnish?: Furnishing; part?: Part | null; onPart?: (p: Part) => void; changes?: Change[]; change?: Change; dots?: Point[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: 480 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => { if (el.clientWidth) setSize({ w: el.clientWidth, h: el.clientHeight }); });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const lv = b.levels[level];
  const rooms = useMemo(() => roomsOf(b, lv, rule), [b, lv, rule]);
  const plan = useMemo(() => planOf(b, lv), [b, lv]);
  const e = useMemo(() => extents({ ...b, levels: [lv] }), [b, lv]);
  const x0 = e.left, y1 = e.high;
  const out = Math.max(0, ...plan.leaves.flatMap(({ tip: [x, y] }) => [x0 - x, x - x0 - e.width, y - y1, y1 - e.depth - y])); // how far a door swings out past the building
  const k = Math.max(1, Math.min((size.w - 2 * PAD) / e.width, (size.w - 8) / (e.width + 2 * out), (size.h - 2 * PAD - FOOT) / e.depth, (size.h - 8 - FOOT) / (e.depth + 2 * out)) * zoom); // px to a metre
  const edge = 2 * Math.max(PAD, out * k + 4), W = Math.max(size.w, e.width * k + edge), H = Math.max(size.h, e.depth * k + edge + FOOT);
  const ox = (W - e.width * k) / 2, oy = (H - FOOT - e.depth * k) / 2;
  const X = (x: number) => +(ox + (x - x0) * k).toFixed(2), Y = (y: number) => +(oy + (y1 - y) * k).toFixed(2);
  const ring = (pts: Point[]) => `M${pts.map(([x, y]) => `${X(x)} ${Y(y)}`).join('L')}Z`;
  const [left, right, top, bottom] = [ox, ox + e.width * k, oy, oy + e.depth * k];

  const on = picked?.level === level ? rooms.findIndex((r) => keyOf(r) === picked.at) : -1;
  const pick = (i: number) => onPick({ level, at: keyOf(rooms[i]) });
  const move = (ev: React.KeyboardEvent, i: number) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (by) {
      const next = (i + by + rooms.length) % rooms.length;
      pick(next);
      box.current?.querySelectorAll<SVGElement>('[data-room]')[next]?.focus();
    } else if (ev.key === 'Enter' || ev.key === ' ') pick(i);
    else if (ev.key === 'Escape') onPick(null);
    else return;
    ev.preventDefault();
  };

  // A larger plan scrolls. Making it larger keeps the picked room, or else the middle, in the middle; picking a room out of sight brings it in.
  const spot = change?.level === level ? change.now ?? change.was : undefined;
  const mid: Point | null = spot ? [(spot.from[0] + spot.to[0]) / 2, (spot.from[1] + spot.to[1]) / 2] : on >= 0 ? clear([rooms[on].outline, rooms[on].holes]).at : null, seen = useRef({ k: 0, W, H });
  const [mx, my] = mid ? [X(mid[0]), Y(mid[1])] : [NaN, NaN];
  useLayoutEffect(() => {
    const el = box.current, was = seen.current;
    seen.current = { k, W, H };
    if (!el) return;
    const [w, h] = [el.clientWidth, el.clientHeight], inside = mx > el.scrollLeft && mx < el.scrollLeft + w && my > el.scrollTop && my < el.scrollTop + h;
    if (mx >= 0 ? k !== was.k || !inside : k !== was.k && was.k) {
      const [cx, cy] = mx >= 0 ? [mx, my] : [((el.scrollLeft + w / 2) / was.W) * W, ((el.scrollTop + h / 2) / was.H) * H];
      el.scrollLeft = cx - w / 2; el.scrollTop = cy - h / 2;
    }
  }, [k, W, H, mx, my]);

  const bar = [10, 5, 2, 1].find((m) => m * k < 160) ?? 1;
  return (
    <div className="plan" ref={box}>
      <svg width={W} height={H} role="group" aria-label={`Floor plan of ${lv.name}`} onClick={() => onPick(null)}>
        {(b.grids ?? []).map((g, i) => g.x !== undefined
          ? <g key={i} className="axis"><line x1={X(g.x)} x2={X(g.x)} y1={top - 14} y2={bottom + 6} /><circle cx={X(g.x)} cy={top - 26} r="12" /><text x={X(g.x)} y={top - 26}>{g.name}</text></g>
          : <g key={i} className="axis"><line x1={left - 6} x2={right + 14} y1={Y(g.y!)} y2={Y(g.y!)} /><circle cx={right + 26} cy={Y(g.y!)} r="12" /><text x={right + 26} y={Y(g.y!)}>{g.name}</text></g>)}
        {rooms.map((r, i) => {
          const area = `${r.area.toFixed(1)} m²`;
          return (
            <g key={keyOf(r)} data-room data-check={!!doubtOf(b, lv, r) || undefined} role="button" aria-pressed={i === on} tabIndex={i === Math.max(0, on) ? 0 : -1}
              aria-label={`${titleOf(r)}, ${area}${doubtOf(b, lv, r) ? ', to check' : ''}`} onKeyDown={(ev) => move(ev, i)} onClick={(ev) => { ev.stopPropagation(); pick(i); }}>
              <title>{`${titleOf(r)}, ${area}`}</title>
              <path className="space" fillRule="evenodd" d={[r.outline, ...r.holes].map(ring).join('')} />
            </g>
          );
        })}
        {!furnish && <g className="things">{[...lv.fixtures ?? []].sort((p, q) => (p.up ?? 0) - (q.up ?? 0)).map((f, i) => <path key={i} d={ring(footprint(f))} />)}</g>}
        <path className="wall" d={plan.solid.map((s) => ring(s.corners)).join('')} />
        <path className="door" d={plan.doors.filter((d) => !d.hung).map(({ corners: q }) => [q[0], q[q.length / 2 - 1], q[q.length / 2], q[q.length - 1]]).map(([a, c, d, f]) => `M${X(a[0])} ${Y(a[1])}L${X(c[0])} ${Y(c[1])}M${X(d[0])} ${Y(d[1])}L${X(f[0])} ${Y(f[1])}`).join('')} />
        <path className="leaf" d={plan.leaves.map(({ hinge, tip, shut }) => { // the leaf, and the quarter circle its edge sweeps
          const [c, p, q] = [hinge, tip, shut].map(([x, y]) => [X(x), Y(y)]), r = Math.hypot(p[0] - c[0], p[1] - c[1]).toFixed(2);
          return `M${c[0]} ${c[1]}L${p[0]} ${p[1]}A${r} ${r} 0 0 ${(p[0] - c[0]) * (q[1] - c[1]) - (p[1] - c[1]) * (q[0] - c[0]) > 0 ? 1 : 0} ${q[0]} ${q[1]}`;
        }).join('')} />
        <path className="window" d={plan.windows.map(({ corners: q }) => { // its two faces, and the glass down the middle
          const mid = (m: Point, n: Point): Point => [(m[0] + n[0]) / 2, (m[1] + n[1]) / 2], glass = q.slice(0, q.length / 2).map((p, i) => mid(p, q[q.length - 1 - i]));
          return `${ring(q)}M${glass.map(([x, y]) => `${X(x)} ${Y(y)}`).join('L')}`;
        }).join('')} />
        {dots && <path className="dots" d={dots.map(([x, y]) => `M${X(x)} ${Y(y)}h0`).join('')} />}
        {changes?.filter((c) => c.level === level).map((c, i) => { // where it was, dashed, and where it is now
          const strip = (p: NonNullable<Change['now']>, by: number) => { // the part's own outline, `by` metres wider all round
            const { from: [ax, ay], to: [zx, zy], t } = p;
            if (p.bow) { const w = { ...p, length: lengthOf(p), exterior: false }, n = straights(w, t).length, side = (d: number) => Array.from({ length: n + 1 }, (_, i) => pointOn(p, (w.length * i) / n, d)); return ring([...side(-t / 2 - by), ...side(t / 2 + by).reverse()]); }
            const L = Math.hypot(zx - ax, zy - ay) || 1, [u, v] = [(zx - ax) / L, (zy - ay) / L], h = t / 2 + by;
            return ring([[ax - u * by - v * h, ay - v * by + u * h], [zx + u * by - v * h, zy + v * by + u * h], [zx + u * by + v * h, zy + v * by - u * h], [ax - u * by + v * h, ay - v * by - u * h]]);
          };
          return <g key={i} className="change" data-on={c === change || undefined}>{c.was && <path className="was" d={strip(c.was, 2 / k)} />}{c.now && <path className="now" d={strip(c.now, 2 / k)} />}</g>;
        })}
        <g className="labels" aria-hidden="true">
          {rooms.map((r) => { // over the walls, fittings and door swings, so that none of them runs through a word
            const free = clear([r.outline, r.holes]), space = free.width * k - 8, area = `${r.area.toFixed(1)} m²`;
            // the whole name if it fits, else over two lines, else the number alone; the area only under a name or number
            const words = (r.name ?? '').split(' '), half = Math.ceil(words.length / 2);
            const name = !r.name ? [] : wide(r.name, 13) <= space ? [r.name] : words.length > 1 ? [words.slice(0, half).join(' '), words.slice(half).join(' ')] : [r.name];
            const fits = (t: string[]) => t.every((s) => wide(s, 13) <= space);
            const ys = r.outline.map((p) => p[1]), tall = (Math.max(...ys) - Math.min(...ys)) * k - 8;
            const full = [...(r.number ? [r.number] : []), ...(r.name ? name : r.number ? [] : ['No name']), area];
            const lines = [full, [titleOf(r), area], [r.number ?? r.name ?? 'No name', area], [titleOf(r)], [r.number ?? '?']].find((t) => fits(t) && t.length * 16 <= tall) ?? [];
            return lines.map((t, n) => <text key={`${keyOf(r)} ${n}`} data-doubt={!!doubtOf(b, lv, r) || undefined} data-on={keyOf(r) === picked?.at || undefined} x={X(free.at[0])} y={Y(free.at[1]) + (n - (lines.length - 1) / 2) * 16} className={t === area ? 'num' : r.number && t.startsWith(r.number) ? 'no num' : ''}>{t}</text>);
          })}
        </g>
        {onPart && [...wallsOf(lv).map((_, i): Part => ({ level, kind: 'wall', i })), ...(lv.openings ?? []).map((_, i): Part => ({ level, kind: 'opening', i }))].map((p) => { // on a reading, walls and openings can be picked here too
          const w = p.kind === 'wall' ? p.i : lv.openings![p.i].wall;
          return <Stroke key={`${p.kind}${p.i}`} of={ends(lv, p)} X={X} Y={Y} className="part" data-on={same(p, part ?? null) || undefined} strokeWidth={Math.max(6, (wallsOf(lv)[w].thickness ?? b.wallThickness) * k)}
            onClick={(ev) => { ev.stopPropagation(); onPick(null); onPart(p); }} />;
        })}
        {furnish && <Things b={b} level={level} rooms={rooms} furnish={furnish} path={(f) => ring(footprint(f))} at={(x, y) => [x0 + (x - ox) / k, y1 - (y - oy) / k]} />}{/* over all the rest, so that each can be taken hold of */}
        {on >= 0 && <path className="ring" d={[rooms[on].outline, ...rooms[on].holes].map(ring).join('')} />}
        <g className="size num">
          <path d={`M${left} ${bottom + 20}H${right}M${left} ${bottom + 15}v10M${right} ${bottom + 15}v10M${left - 20} ${top}V${bottom}M${left - 25} ${top}h10M${left - 25} ${bottom}h10`} />
          <text x={(left + right) / 2} y={bottom + 34}>{e.width.toFixed(2)} m</text>
          <text transform={`translate(${left - 34} ${(top + bottom) / 2}) rotate(-90)`}>{e.depth.toFixed(2)} m</text>
        </g>
      </svg>
      {b.north !== undefined && <svg className="north" viewBox="-20 -20 40 40" role="img" aria-label={`North is ${b.north} degrees clockwise from up`}><g transform={`rotate(${b.north})`}><path d="M0-11 5 8 0 4-5 8Z" /><text y="-13" transform={`rotate(${-b.north} 0 -15)`}>N</text></g></svg>}
      <p className="scalebar num" aria-hidden="true" style={{ width: bar * k }}>{bar} m</p>
    </div>
  );
}
