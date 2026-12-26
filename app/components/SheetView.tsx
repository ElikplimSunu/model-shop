'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { wallsOf, type Building, type Point } from '@/lib/building';
import { accept, addOpening, addWall, along, ends, markOf, moveWall, nameOf, remove, same, setOpening, snap, toCheck, type Part } from '@/lib/edit';

export type Tool = 'wall' | 'door' | 'window' | null;
type Grip = 'whole' | 'from' | 'to';
type Drag = { part: Part; grip: Grip; start: Point; moved: boolean; id: number };

const HIT = 14; // px: how wide the strip is that a finger or the mouse can catch
const len = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Once a part is settled, the next one to check on its floor, or none. `before` is the building it was settled in. */
export function nextAfter(before: Building, after: Building, part: Part): Part | null {
  const at = toCheck(before.levels[part.level], part.level).findIndex((p) => same(p, part));
  if (at < 0) return null;
  const left = toCheck(after.levels[part.level], part.level);
  return left[at] ?? left[0] ?? null;
}

/**
 * The page of the drawing a floor was read from, with everything that was read lying over it. Click a part to pick it,
 * drag it or its ends to move it, or draw what is missing. One part at a time is in the tab order; the arrow keys go through them.
 */
export default function SheetView({ b, level, src, zoom, part, setPart, tool, setTool, onEdit }: {
  b: Building; level: number; src: string; zoom: number; part: Part | null; setPart: (p: Part | null) => void; tool: Tool; setTool: (t: Tool) => void; onEdit: (b: Building) => void;
}) {
  const box = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 640, h: 480 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => { if (el.clientWidth) setSize({ w: el.clientWidth, h: el.clientHeight }); });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const [draft, setDraft] = useState<Building | null>(null); // the building while something is being dragged
  const [line, setLine] = useState<[Point, Point] | null>(null); // the wall being drawn
  const drag = useRef<Drag | null>(null);

  const shown = draft ?? b, lv = shown.levels[level], sheet = b.levels[level].sheet!;
  const f = Math.min((size.w - 24) / sheet.size[0], (size.h - 24) / sheet.size[1]) * zoom; // screen pixels to a pixel of the picture
  const k = sheet.scale * f; // and to a metre
  const W = Math.max(size.w, sheet.size[0] * f + 24), H = Math.max(size.h, sheet.size[1] * f + 24);
  const ox = (W - sheet.size[0] * f) / 2, oy = (H - sheet.size[1] * f) / 2;
  const X = (x: number) => +(ox + (sheet.at[0] + x * sheet.scale) * f).toFixed(2), Y = (y: number) => +(oy + (sheet.at[1] - y * sheet.scale) * f).toFixed(2);
  const plan = (ev: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect();
    return [((ev.clientX - r.left - ox) / f - sheet.at[0]) / sheet.scale, (sheet.at[1] - (ev.clientY - r.top - oy) / f) / sheet.scale];
  };

  const walls = wallsOf(lv);
  const parts: Part[] = [
    ...(lv.maybe ?? []).map((_, i): Part => ({ level, kind: 'maybe', i })),
    ...walls.map((_, i): Part => ({ level, kind: 'wall', i })),
    ...(lv.openings ?? []).map((_, i): Part => ({ level, kind: 'opening', i })),
  ];
  const picked = part?.level === level ? part : null, at = parts.findIndex((p) => same(p, picked));
  const thick = (p: Part) => (p.kind === 'maybe' ? lv.maybe![p.i][2] : walls[p.kind === 'wall' ? p.i : lv.openings![p.i].wall].thickness ?? b.wallThickness);

  // keep the picked part in sight, and the middle in the middle when the size changes
  const spot = at >= 0 && !draft ? ends(lv, parts[at]) : null, seen = useRef({ k: 0, W, H });
  const [mx, my] = spot ? [(X(spot.from[0]) + X(spot.to[0])) / 2, (Y(spot.from[1]) + Y(spot.to[1])) / 2] : [NaN, NaN];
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

  /** The building with a part dragged from one point to another. Always worked out from where it began, so nothing adds up. */
  const dragged = ({ part: p, grip, start }: Drag, now: Point): Building => {
    const was = b.levels[level], e = ends(was, p), [dx, dy] = [now[0] - start[0], now[1] - start[1]];
    if (p.kind === 'maybe') return b;
    if (p.kind === 'opening') {
      const o = was.openings![p.i], w = wallsOf(was)[o.wall], by = along(w, now).s - along(w, start).s;
      if (grip === 'whole') return setOpening(b, p, { at: o.at + by });
      const [a, z] = grip === 'from' ? [Math.max(0, Math.min(o.at + o.width - 0.3, o.at + by)), o.at + o.width] : [o.at, Math.min(w.length, Math.max(o.at + 0.3, o.at + o.width + by))];
      return setOpening(b, p, { at: a, width: z - a });
    }
    if (grip === 'whole') { // sideways only: along itself a wall is made longer or shorter by its ends
      const L = len(e.from, e.to) || 1, n = [-(e.to[1] - e.from[1]) / L, (e.to[0] - e.from[0]) / L], d = dx * n[0] + dy * n[1];
      const by = ([x, y]: Point): Point => [x + n[0] * d, y + n[1] * d];
      return moveWall(b, p, by(e.from), by(e.to));
    }
    const fixed = grip === 'from' ? e.to : e.from, moved = snap(was, now, fixed, p.i, 12 / k);
    return grip === 'from' ? moveWall(b, p, moved, fixed) : moveWall(b, p, fixed, moved);
  };

  const down = (ev: React.PointerEvent) => {
    if (ev.button || drag.current) return;
    const p = plan(ev);
    if (tool === 'wall') {
      const from = snap(lv, p, undefined, -1, 12 / k);
      setLine([from, from]); svg.current?.setPointerCapture?.(ev.pointerId);
      return;
    }
    if (tool) {
      const next = addOpening(b, level, tool, p);
      if (next !== b) { onEdit(next); setPart({ level, kind: 'opening', i: next.levels[level].openings!.length - 1 }); setTool(null); }
      return;
    }
    const hit = (ev.target as Element).closest<SVGElement>('[data-part], [data-grip]');
    if (!hit) { if (ev.pointerType !== 'touch') setPart(null); return; }
    const on = hit.dataset.grip ? picked! : parts[Number(hit.dataset.part)], grip = (hit.dataset.grip ?? 'whole') as Grip;
    const again = same(on, picked);
    setPart(on);
    if (on.kind === 'maybe' || (ev.pointerType === 'touch' && !again)) return; // a finger picks first and moves second, so scrolling cannot shift a wall
    drag.current = { part: on, grip, start: p, moved: false, id: ev.pointerId };
    svg.current?.setPointerCapture?.(ev.pointerId);
  };
  const move = (ev: React.PointerEvent) => {
    if (line) { setLine([line[0], snap(lv, plan(ev), line[0], -1, 12 / k)]); return; }
    const d = drag.current;
    if (!d || ev.pointerId !== d.id) return;
    const now = plan(ev);
    if (!d.moved && len(d.start, now) * k < 4) return; // a click with a shaky hand is still a click
    d.moved = true;
    setDraft(dragged(d, now));
  };
  const up = (ev: React.PointerEvent) => {
    if (line) {
      const next = addWall(b, level, line[0], snap(lv, plan(ev), line[0], -1, 12 / k));
      setLine(null);
      if (next !== b) { onEdit(next); setPart({ level, kind: 'wall', i: wallsOf(next.levels[level]).length - 1 }); setTool(null); }
      return;
    }
    const d = drag.current;
    drag.current = null; setDraft(null);
    if (d?.moved) onEdit(dragged(d, plan(ev)));
  };
  const stop = () => { drag.current = null; setDraft(null); setLine(null); };

  const settle = (next: Building) => { onEdit(next); setPart(nextAfter(b, next, picked!)); };
  const key = (ev: React.KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (ev.key === 'Escape') { if (drag.current || line) stop(); else if (tool) setTool(null); else setPart(null); }
    else if (by) {
      const next = at < 0 ? 0 : (at + by + parts.length) % parts.length;
      setPart(parts[next]);
      box.current?.querySelector<SVGElement>(`[data-part="${next}"]`)?.focus();
    } else if (picked && (ev.key === 'Delete' || ev.key === 'Backspace')) { const next = remove(b, picked); if (picked.kind !== 'wall' || picked.i >= b.levels[level].outline.length) settle(next); }
    else if (ev.key === 'Enter' || ev.key === ' ') { const on = parts[Number((ev.target as Element).getAttribute('data-part'))]; if (picked && same(on, picked)) settle(accept(b, picked)); else if (on) setPart(on); }
    else return;
    ev.preventDefault();
  };

  const e = at >= 0 ? ends(lv, parts[at]) : null, outer = picked?.kind === 'wall' && picked.i < lv.outline.length;
  return (
    <div className="plan sheet" ref={box} data-tool={tool ?? undefined}>
      <svg ref={svg} width={W} height={H} role="group" aria-label={`The drawing of ${lv.name}, with what was read from it`}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={stop} onKeyDown={key}>
        <image href={src} x={ox} y={oy} width={sheet.size[0] * f} height={sheet.size[1] * f} />
        {parts.map((p, n) => {
          const { from, to } = ends(lv, p), m = markOf(lv, p), check = m?.sure === false && !m.checked, w = Math.max(3, thick(p) * k);
          const at4 = { x1: X(from[0]), y1: Y(from[1]), x2: X(to[0]), y2: Y(to[1]) }, name = nameOf(lv, p);
          const kind = p.kind === 'opening' ? (lv.openings![p.i].kind === 'window' ? 'window' : 'door') : p.kind;
          return (
            <g key={`${p.kind}${p.i}`} data-part={n} data-kind={kind} data-check={check || undefined} data-checked={m?.checked} data-on={n === at || undefined} role="button" aria-pressed={n === at}
              tabIndex={n === Math.max(0, at) ? 0 : -1} aria-label={`${name}, ${len(from, to).toFixed(2)} m${check ? ', to check' : ''}`}>
              <title>{`${name}, ${len(from, to).toFixed(2)} m${check ? ', to check' : ''}`}</title>
              <line className="hit" {...at4} strokeWidth={Math.max(HIT, w)} />
              <line className="ink" {...at4} strokeWidth={w} />
            </g>
          );
        })}
        {e && <line className="around" x1={X(e.from[0])} y1={Y(e.from[1])} x2={X(e.to[0])} y2={Y(e.to[1])} strokeWidth={Math.max(3, thick(parts[at]) * k)} />}
        {e && !outer && picked?.kind !== 'maybe' && (['from', 'to'] as const).map((g) => (
          <g key={g} data-grip={g} aria-hidden="true"><circle className="hit" cx={X(e[g][0])} cy={Y(e[g][1])} r="16" /><circle className="grip" cx={X(e[g][0])} cy={Y(e[g][1])} r="6" /></g>
        ))}
        {line && <g className="new"><line x1={X(line[0][0])} y1={Y(line[0][1])} x2={X(line[1][0])} y2={Y(line[1][1])} strokeWidth={Math.max(3, 0.12 * k)} />
          <text x={(X(line[0][0]) + X(line[1][0])) / 2} y={(Y(line[0][1]) + Y(line[1][1])) / 2 - 16} className="num">{len(...line).toFixed(2)} m</text></g>}
      </svg>
    </div>
  );
}
