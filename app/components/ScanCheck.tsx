'use client';

import { useState } from 'react';
import type { AsBuilt, Found } from '@/lib/as-built';
import { readPoints } from '@/lib/as-built';
import type { Building } from '@/lib/building';
import { changeTable } from '@/lib/compare';
import { pretendCloud } from '@/lib/pretend-cloud';
import { download, slug } from '@/lib/save';
import { workbook } from '@/lib/xlsx';

/** A scan of the real floor, laid on the drawing: which floor, from how many metres a wall counts as moved, which way round it lies, and what was looked at and left as drawn. */
export type Scan = { points: Float64Array; name: string; level: number; least: number; way: number; left: string[] };
export const keyOf = (f: Found) => `${f.what} ${[f.was, f.now].map((l) => l && [...l.from, ...l.to].map((v) => v.toFixed(1)).join()).join(' ')}`;

/** The start of it, under the choice of an earlier issue. `trial`: a building to make a scan of, for a reader who has none at hand. */
export function OpenScan({ b, floor, trial, onScan }: { b: Building; floor: number; trial: (() => Promise<Building | null>) | null; onScan: (s: Scan) => void }) {
  const [level, setLevel] = useState(floor);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const work = (name: string, points: () => Promise<Float64Array | null>) => {
    setErr(''); setBusy(true);
    setTimeout(async () => { // after the button has said so
      try { const p = await points(); if (p) onScan({ points: p, name, level, least: 0.05, way: 0, left: [] }); else setErr('The made-up scan did not load. Check the connection and try again.'); }
      catch (e) { setErr(e instanceof Error ? e.message : 'This file could not be read.'); }
      setBusy(false);
    }, 30);
  };
  return (
    <section className="apart">
      <h2>Or check it against the real building</h2>
      <p className="hint">Open a scan of one floor, from a phone or a laser scanner. It is laid on the plan, and every wall that stands elsewhere, is missing or was never drawn is listed. The scan stays in this browser.</p>
      {b.levels.length > 1 && (
        <label className="field stack">Floor that was scanned
          <select value={level} onChange={(e) => setLevel(+e.target.value)}>{b.levels.map((lv, i) => <option key={i} value={i}>{lv.name}</option>)}</select>
        </label>
      )}
      <label className="second filebutton">{busy ? 'Reading the scan…' : 'Open a scan (.ply or .xyz)'}
        <input type="file" accept=".ply,.xyz,.pts,.txt,.csv" className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) work(f.name, async () => readPoints(await f.arrayBuffer())); e.target.value = ''; }} />
      </label>
      {trial && <p className="hint">No scan at hand? <button type="button" className="linkish" disabled={busy} onClick={() => work('a made-up scan', async () => { const real = await trial(); return real && pretendCloud(real, level, { turn: 0.6, by: [20, -7] }); })}>Try it with a made-up one</button>, of this clinic with one wall built in another place.</p>}
      <p className="hint">Scan every room with its walls up to the ceiling, and save it as a point cloud. Tried on three laser scans of a real building, each of part of a floor, and on made-up ones. A scan made with a phone has not been tried yet.</p>
      {err && <div className="err" role="alert"><p>{err}</p></div>}
    </section>
  );
}

/** What the scan says, one difference at a time: take it into the model, or leave the model as drawn. */
export default function ScanCheck({ b, scan, setScan, result, on, onPick, onTake, onUndo }: {
  b: Building; scan: Scan; setScan: (s: Scan | null) => void; result: AsBuilt | string; on: number | null; onPick: (i: number | null) => void; onTake: (f: Found) => void; onUndo: (() => void) | null;
}) {
  const other = <button type="button" className="linkish" onClick={() => setScan(null)}>Close this scan</button>;
  if (typeof result === 'string') return <><div className="err first" role="alert"><p>{result}</p></div><p className="hint">{other}</p></>;
  const n = result.found.length, lv = b.levels[scan.level], share = Math.round(result.fit.share * 100);
  const save = () => download([workbook(changeTable(b, { changes: result.found, notes: result.notes }, scan.name, scan.least))], slug(b.name), 'as-built.xlsx');
  return (
    <>
      <p className="hint first" role="status"><b>{n ? `${n} ${n === 1 ? 'wall differs' : 'walls differ'}` : 'No wall differs'}</b> between the drawing of {lv.name} and {scan.name}. {result.checked} of {result.seen} walls could be checked, and {share}% of what stands in the scan lies on a drawn wall.</p>
      <label className="field">Count a wall as moved from
        <select value={scan.least} onChange={(e) => { onPick(null); setScan({ ...scan, least: +e.target.value }); }}>{[0.03, 0.05, 0.1].map((v) => <option key={v} value={v}>{Math.round(v * 100)} cm</option>)}</select>
      </label>
      {result.notes.map((t) => <p className="hint" key={t}><mark>Note</mark> {t}</p>)}
      {n > 0 && (
        <ul className="checks" aria-label="Walls that differ">
          {result.found.map((f, i) => (
            <li key={keyOf(f)}>
              <button type="button" aria-pressed={on === i} onClick={() => onPick(i)}><span>{f.text}</span></button>
              {on === i && <p className="answers">
                <button type="button" className="second" onClick={() => onTake(f)}>{f.what === 'added' ? 'Add it to the model' : f.what === 'removed' ? 'Take it out of the model' : 'Move it in the model'}</button>
                <button type="button" className="second" onClick={() => { onPick(null); setScan({ ...scan, left: [...scan.left, keyOf(f)] }); }}>Leave as drawn</button>
              </p>}
            </li>
          ))}
        </ul>
      )}
      <div className="done">
        {n > 0 && <button type="button" className="second" onClick={save}>Download the list (.xlsx)</button>}
        {(result.alike || scan.way > 0) && <p className="hint">Does it lie in the wrong place, or the wrong way round? <button type="button" className="linkish" onClick={() => { onPick(null); setScan({ ...scan, way: scan.way + 1, left: [] }); }}>Try the next place</button></p>}
        {onUndo && <p className="hint"><button type="button" className="linkish" onClick={onUndo}>Undo the last correction</button></p>}
        {scan.left.length > 0 && <p className="hint">{scan.left.length} left as drawn. <button type="button" className="linkish" onClick={() => { onPick(null); setScan({ ...scan, left: [] }); }}>Show {scan.left.length === 1 ? 'it' : 'them'} again</button></p>}
        <p className="hint">{other}</p>
      </div>
    </>
  );
}
