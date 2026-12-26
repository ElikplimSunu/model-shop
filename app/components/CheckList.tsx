'use client';

import { type Building } from '@/lib/building';
import { ends, markOf, nameOf, same, toCheck, type Part } from '@/lib/edit';
import { wallsOf } from '@/lib/building';

const long = (b: Building, p: Part) => { const { from, to } = ends(b.levels[p.level], p); return Math.hypot(to[0] - from[0], to[1] - from[1]).toFixed(2); };
export const openCount = (b: Building) => b.levels.reduce((n, lv, i) => n + toCheck(lv, i).length, 0);
const all = (b: Building) => b.levels.flatMap((lv, level) => [...wallsOf(lv).map((_, i): Part => ({ level, kind: 'wall', i })), ...(lv.openings ?? []).map((_, i): Part => ({ level, kind: 'opening', i }))]);

/** What the reader was not sure of, floor by floor, and the corrected reading as a file. */
export default function CheckList({ b, part, onPick, saved, onStartAgain }: { b: Building; part: Part | null; onPick: (p: Part) => void; saved: string; onStartAgain: () => void }) {
  const every = all(b), by = (f: (m: NonNullable<ReturnType<typeof markOf>>) => unknown) => every.filter((p) => { const m = markOf(b.levels[p.level], p); return m && f(m); }).length;
  const left = openCount(b), seen = by((m) => m.checked);
  const save = () => { // the whole building again, so it opens here, is scored against a reading, and says what a person looked at
    const text = JSON.stringify({ ...b, checked: { on: new Date().toISOString().slice(0, 10), parts: every.length, seen, open: left } }, null, 1);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `${b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'building'}-checked.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const row = (p: Part) => (
    <li key={`${p.kind}${p.i}`}><button type="button" aria-pressed={same(p, part)} onClick={() => onPick(p)}><span>{nameOf(b.levels[p.level], p)}</span><span className="num">{long(b, p)} m</span></button></li>
  );
  return (
    <>
      <p className="hint first">{left
        ? <>These have little in the drawing to back them. Pick one to see it on the drawing, then keep it, move it or delete it. The longest walls come first, because they change the rooms most.</>
        : seen ? <>Nothing is left to check. You looked at {seen} of {every.length} walls, doors and windows.</>
        : <>Nothing stands out: each wall, door and window has a second sign in the drawing that it is there. That is no proof, so look it over. Pick anything on the drawing to see why it was trusted.</>}</p>
      {b.levels.map((lv, level) => {
        const open = toCheck(lv, level), out = lv.maybe ?? [];
        if (!open.length && !out.length) return null;
        return (
          <section className="floor" key={level}>
            <h2>{lv.name}<span>{open.length ? `${open.length} to check` : 'none to check'}</span></h2>
            {open.length > 0 && <ul className="checks" aria-label={`To check on ${lv.name}`}>{open.map(row)}</ul>}
            {out.length > 0 && (
              <details open={part?.kind === 'maybe' && part.level === level ? true : undefined}>
                <summary>{out.length} {out.length === 1 ? 'pair of lines' : 'pairs of lines'} left out</summary>
                <p className="hint">Taken for furniture, stairs or finishes, and shown dashed on the drawing. Some may be walls.</p>
                <ul className="checks">{out.map((_, i) => row({ level, kind: 'maybe', i }))}</ul>
              </details>
            )}
          </section>
        );
      })}
      <div className="done">
        <button type="button" className="second" onClick={save}>Download the checked reading</button>
        <p className="hint" role="status">{saved} <button type="button" className="linkish" onClick={onStartAgain}>Go back to what was read</button></p>
      </div>
    </>
  );
}
