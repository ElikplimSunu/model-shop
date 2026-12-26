'use client';

import { useState } from 'react';
import { accept, day, report, standing } from '@/lib/accept';
import { wallsOf, type Building } from '@/lib/building';
import { assumedOn, ends, markOf, nameOf, same, setStorey, toCheck, type Part } from '@/lib/edit';
import Metres from './Metres';

const long = (b: Building, p: Part) => { const { from, to } = ends(b.levels[p.level], p); return Math.hypot(to[0] - from[0], to[1] - from[1]).toFixed(2); };
export const openCount = (b: Building) => b.levels.reduce((n, lv, i) => n + toCheck(lv, i).length, 0);
const all = (b: Building) => b.levels.flatMap((lv, level) => [...wallsOf(lv).map((_, i): Part => ({ level, kind: 'wall', i })), ...(lv.openings ?? []).map((_, i): Part => ({ level, kind: 'opening', i }))]);

/** What the reader was not sure of, floor by floor, and the corrected reading as a file. */
export default function CheckList({ b, part, onPick, saved, onStartAgain, onEdit }: { b: Building; part: Part | null; onPick: (p: Part) => void; saved: string; onStartAgain: () => void; onEdit: (b: Building) => void }) {
  const [who, setWho] = useState(''), ok = standing(b), was = b.accepted;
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
  const open = () => { // a page of its own, to print or save
    const url = URL.createObjectURL(new Blob([report(b)], { type: 'text/html' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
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
        const todo = toCheck(lv, level), out = lv.maybe ?? [], heights = assumedOn(lv);
        if (!todo.length && !out.length && !heights) return null;
        return (
          <section className="floor" key={level}>
            <h2>{lv.name}<span>{todo.length ? `${todo.length} to check` : heights ? 'heights assumed' : 'none to check'}</span></h2>
            {todo.length > 0 && <ul className="checks" aria-label={`To check on ${lv.name}`}>{todo.map(row)}</ul>}
            {heights && <p className="hint">{heights}</p>}
            {lv.assumed && <Metres label="Floor to ceiling" value={lv.height} onSet={(h) => onEdit(setStorey(b, level, h))} />}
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
      <section className="floor accept" aria-label="Accept this reading">
        <h2>{ok ? 'Accepted' : 'Accept this reading'}</h2>
        {ok ? <p>By {ok.by} on {day(ok.on)}, for these exact numbers. Any change withdraws it.</p> : <>
          {was && <p><mark>Withdrawn</mark> {was.by} accepted it on {day(was.on)}, and it has changed since.</p>}
          <form onSubmit={(e) => { e.preventDefault(); if (who.trim()) onEdit(accept(b, who, b.source?.app ?? '')); }}>
            <label className="sr-only" htmlFor="who">Your name</label>
            <input id="who" value={who} onChange={(e) => setWho(e.target.value)} placeholder="Your name" autoComplete="name" maxLength={120} />
            <button type="submit" disabled={!who.trim()}>Accept</button>
          </form>
          {left > 0 && <p className="hint">{left} {left === 1 ? 'part is' : 'parts are'} still to check. The report will say so.</p>}
        </>}
        <button type="button" className="linkish" onClick={open}>Open the report</button>
      </section>
      <div className="done">
        <button type="button" className="second" onClick={save}>Download the checked reading</button>
        <p className="hint" role="status">{saved} <button type="button" className="linkish" onClick={onStartAgain}>Go back to what was read</button></p>
      </div>
    </>
  );
}
