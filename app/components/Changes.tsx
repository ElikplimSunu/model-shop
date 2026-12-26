'use client';

import { useEffect, useState } from 'react';
import { problems, type Building } from '@/lib/building';
import { changeTable, LEAST, type Comparison } from '@/lib/compare';
import type { Kept } from '@/lib/drawings';
import { STATIC } from '@/lib/site';
import { workbook } from '@/lib/xlsx';

export type Other = { b: Building; name: string };

/** What changed since an earlier issue of the drawing set: choose the earlier one, then the list, floor by floor. */
export default function Changes({ b, job, other, setOther, found, on, onPick }: {
  b: Building; job: string; other: Other | null; setOther: (o: Other | null) => void; found: Comparison | null; on: number | null; onPick: (i: number) => void;
}) {
  const [kept, setKept] = useState<Kept[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (STATIC) return;
    let gone = false;
    fetch('/api/read-drawing?kept=1', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.drawings && !gone) setKept(d.drawings.filter((k: Kept) => k.state === 'read')); }).catch(() => { /* a file can still be opened */ });
    return () => { gone = true; };
  }, [job]);

  const take = (next: Building | null | undefined, name: string) => {
    if (!next?.levels || problems(next).length) return setErr(`${name} is not a finished reading, so there is nothing to compare with.`);
    setErr(''); setOther({ b: next, name });
  };
  const fromKept = async (id: string) => {
    const d = kept.find((k) => k.id === id); if (!d) return;
    const s = await fetch(`/api/read-drawing?id=${id}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { building?: Building } | null;
    take(s?.building, d.name);
  };
  const fromFile = async (f?: File) => { if (f) { let r: Building | null = null; try { r = JSON.parse(await f.text()); } catch { /* said below */ } take(r, f.name); } };
  const save = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([workbook(changeTable(b, found!, other!.name))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `${b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'building'}-changes.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  if (!other || !found) {
    const others = kept.filter((k) => k.id !== job);
    return (
      <>
        <p className="hint first">Was this drawing issued before? Choose the earlier issue, and every wall, door and window that is new, gone, moved or resized is listed and shown on the plan.</p>
        {others.length > 0 && (
          <label className="field stack">Earlier issue, from the drawings on this computer
            <select value="" onChange={(e) => fromKept(e.target.value)}>
              <option value="" disabled>Choose a drawing</option>
              {others.map((k) => <option key={k.id} value={k.id}>{k.name}, {new Date(k.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</option>)}
            </select>
          </label>
        )}
        <label className="second filebutton">{others.length ? 'Or open a saved reading (.json)' : 'Open the earlier reading (.json)'}
          <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { fromFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <p className="hint">A saved reading is the file that <b>Download the checked reading</b> gives, under Check.</p>
        {err && <div className="err" role="alert"><p>{err}</p></div>}
      </>
    );
  }
  const n = found.changes.length;
  return (
    <>
      <p className="hint first" role="status"><b>{n ? `${n} ${n === 1 ? 'change' : 'changes'}` : 'No changes'}</b> since {other.name}. Anything under {LEAST * 100} cm is left out: a drawing cannot be read more finely than that. A door that only went along with its wall is not listed.</p>
      {found.notes.map((t) => <p className="hint" key={t}><mark>Note</mark> {t}</p>)}
      {b.levels.map((lv, level) => {
        const here = found.changes.map((c, i) => ({ c, i })).filter(({ c }) => c.level === level);
        if (!here.length) return null;
        return (
          <section className="floor" key={level}>
            <h2>{lv.name}<span>{here.length} {here.length === 1 ? 'change' : 'changes'}</span></h2>
            <ul className="checks" aria-label={`Changes on ${lv.name}`}>
              {here.map(({ c, i }) => <li key={i}><button type="button" aria-pressed={on === i} onClick={() => onPick(i)}><span>{c.text}</span></button></li>)}
            </ul>
          </section>
        );
      })}
      <div className="done">
        {n > 0 && <button type="button" className="second" onClick={save}>Download the list (.xlsx)</button>}
        <p className="hint"><button type="button" className="linkish" onClick={() => setOther(null)}>Compare with another issue</button></p>
      </div>
    </>
  );
}
