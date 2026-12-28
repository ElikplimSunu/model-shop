'use client';

import { useState } from 'react';
import type { Group } from 'three';
import { asBuilt } from '@/lib/as-built';
import { extents, type Building } from '@/lib/building';
import { beside, upright, type Lie, type Shape } from '@/lib/capture';
import { floorsOf } from '@/lib/edit';
import Metres from './Metres';
import { openCapture } from './openCapture';

/** A capture of the real building that stands in the 3D view: what its file holds, where it stands, and how much it was made larger or smaller. */
export type Held = { id: number; name: string; raw: Float64Array; colors: Uint8Array | null; mesh: Group | null; shape: Shape; turns: number; lie: Lie; scale: number; shown: boolean };
/** Two points clicked in the 3D view, as plan x, plan y and height, and the capture that both lie on. */
export type Tape = { ends: [number, number, number][]; on: number[] };
export const lengthOf = ({ ends: [a, b] }: Tape) => (a && b ? Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) : null);

/** How far to the right everything reaches that stands there already. */
const rightOf = (b: Building, all: Held[]) => Math.max(extents(b).maxX, ...all.map((h) => h.lie.x + (Math.hypot(h.shape.size[0] * Math.cos(h.lie.turn), h.shape.size[1] * Math.sin(h.lie.turn)) * h.scale) / 2));

export default function Captures({ b, floor, all, setAll, model, setModel, tape, onMeasure, onWalk }: {
  b: Building; floor: number; all: Held[]; setAll: (h: Held[]) => void; model: boolean; setModel: (on: boolean) => void; tape: Tape | null; onMeasure: () => void; onWalk: (id: number) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null), [say, setSay] = useState<{ id: number; text: string; bad?: boolean } | null>(null);
  const put = (id: number, next: Partial<Held>) => setAll(all.map((h) => (h.id === id ? { ...h, ...next } : h)));
  const work = (id: number, doing: string, what: () => Promise<void> | void) => {
    setSay(null); setBusy(doing);
    setTimeout(async () => { // after the page has said so
      try { await what(); } catch (e) { setSay({ id, bad: true, text: e instanceof Error ? e.message : 'This file could not be opened.' }); }
      setBusy(null);
    }, 30);
  };
  const open = (file: File, old?: Held) => work(old?.id ?? 0, 'Opening the capture…', async () => {
    const got = await openCapture(file), shape = upright(got.points, got.colors), e = extents(b), id = old?.id ?? Math.max(0, ...all.map((h) => h.id)) + 1;
    const lie = old ? { ...old.lie, up: old.lie.up - old.shape.sink * old.scale + shape.sink } : beside(shape, rightOf(b, all), (e.minY + e.maxY) / 2, e.ground);
    const next: Held = { id, name: file.name, raw: got.points, colors: got.colors, mesh: got.mesh, shape, turns: 0, lie, scale: 1, shown: true };
    setAll(old ? all.map((h) => (h.id === id ? next : h)) : [...all, next]);
    if (old) setSay({ id, text: 'The newer capture stands where the old one stood. Nothing else has changed.' });
  });
  const lay = (h: Held) => work(h.id, 'Looking for its place…', () => {
    const { fit } = asBuilt(b, floor, h.scale === 1 ? h.shape.points : h.shape.points.map((v) => v * h.scale));
    put(h.id, { lie: { x: fit.x, y: fit.y, up: floorsOf(b)[floor], turn: fit.turn }, shown: true }); setModel(false);
    setSay({ id: h.id, text: `It lies on ${b.levels[floor].name}, with ${Math.round(fit.share * 100)}% of its walls on drawn ones. The model is hidden for now: it stands in the same place.` });
  });
  const pick = (words: string, on: (f: File) => void, plain = false) => (
    <label className={plain ? 'linkish filelink' : 'second filebutton'}>{words}
      <input type="file" accept=".glb,.ply,.xyz,.pts,.txt,.csv" className="sr-only" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) on(f); e.target.value = ''; }} />
    </label>
  );
  const note = (id: number) => say?.id === id && (say.bad ? <div className="err" role="alert"><p>{say.text}</p></div> : <p className="hint" role="status">{say.text}</p>);

  return (
    <section className="apart captures">
      <h2>Stand in the real building</h2>
      <p className="hint">Open a 3D capture from a phone, a drone or a scanner. It stands beside the model at its own size, and you can walk through both. It stays in this browser, until you close this page or load it again.</p>
      {all.length > 0 && <label className="check"><input type="checkbox" checked={model} onChange={(e) => setModel(e.target.checked)} />Show the model</label>}
      {all.map((h) => {
        const [w, d, high] = h.shape.size.map((v) => v * h.scale), measured = tape && tape.on.length === 2 && tape.on.every((id) => id === h.id) ? lengthOf(tape) : null;
        const move = (next: Partial<Lie>) => put(h.id, { lie: { ...h.lie, ...next } });
        return (
          <div className="capture" key={h.id}>
            <label className="check"><input type="checkbox" checked={h.shown} onChange={(e) => put(h.id, { shown: e.target.checked })} /><b>{h.name}</b></label>
            <p className="num">{w.toFixed(1)} × {d.toFixed(1)} m, {high.toFixed(1)} m high</p>
            <p className="answers">
              <button type="button" className="second" disabled={!h.shown || !!busy} onClick={() => onWalk(h.id)}>Walk in it</button>
              <button type="button" className="second" disabled={!!busy} title="Finds where it belongs by its walls. For a capture made inside." onClick={() => lay(h)}>Lay it on {b.levels.length > 1 ? b.levels[floor].name : 'the plan'}</button>
            </p>
            <details className="about">
              <summary>Move it, turn it, or check its size</summary>
              <div className="lie">
                <Metres label="Right" least={-9999} value={h.lie.x} onSet={(x) => move({ x })} />
                <Metres label="Up the plan" least={-9999} value={h.lie.y} onSet={(y) => move({ y })} />
                <Metres label="Higher" least={-9999} value={h.lie.up} onSet={(up) => move({ up })} />
                <Turn value={(h.lie.turn * 180) / Math.PI} onSet={(v) => move({ turn: (v * Math.PI) / 180 })} />
              </div>
              {measured ? (
                <div className="lie"><Metres label="On your tape" least={0.1} value={measured} onSet={(v) => put(h.id, { scale: (h.scale * v) / measured, lie: { ...h.lie, up: h.lie.up + h.shape.sink * h.scale * (v / measured - 1) } })} /></div>
              ) : <p>Did you measure anything there with a tape? <button type="button" className="linkish" onClick={onMeasure}>Measure the same thing here</button> and type what the tape said: the capture takes its size from it.</p>}
              <p>Does it lie on its side? <button type="button" className="linkish" disabled={!!busy} onClick={() => work(h.id, 'Turning it…', () => { const turns = (h.turns + 1) % 4, shape = upright(h.raw, h.colors, turns); put(h.id, { turns, shape, lie: { ...h.lie, up: h.lie.up + (shape.sink - h.shape.sink) * h.scale } }); })}>Tip it a quarter turn</button></p>
            </details>
            {note(h.id)}
            <p className="hint">{pick('Replace it with a newer one', (f) => open(f, h), true)} <button type="button" className="linkish" onClick={() => { setAll(all.filter((q) => q.id !== h.id)); if (all.length === 1) setModel(true); }}>Take it out</button></p>
          </div>
        );
      })}
      {pick(busy ?? (all.length ? 'Open another (.glb, .ply or .xyz)' : 'Open a capture (.glb, .ply or .xyz)'), (f) => open(f))}
      {note(0)}
    </section>
  );
}

/** Degrees, anticlockwise as seen from above. */
function Turn({ value, onSet }: { value: number; onSet: (v: number) => void }) {
  const done = (el: HTMLInputElement) => { const v = Number(el.value.replace(',', '.')); if (el.value.trim() && Number.isFinite(v) && Math.abs(v - value) > 0.05) onSet(v); el.value = value.toFixed(1); };
  return <label className="metres" title="Degrees, against the clock as seen from above">Turned<input key={value} type="text" inputMode="text" defaultValue={value.toFixed(1)} onBlur={(e) => done(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') done(e.currentTarget); }} />°</label>;
}
