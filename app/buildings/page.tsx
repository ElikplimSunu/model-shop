'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import BuildingViewer from '../components/BuildingViewer';
import DrawingUpload from '../components/DrawingUpload';
import { pretty, problems, SAMPLES, type Building } from '@/lib/building';
import { describe, levelFacts, read } from '@/lib/agent';
import { OFFLINE, STATIC } from '@/lib/site';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
type Shown = { pick: number; view: string; text: string; good: Building };

export default function Buildings() {
  const [pick, setPick] = useState(0);
  const [text, setText] = useState(() => pretty(SAMPLES[0]));
  const [good, setGood] = useState<Building>(SAMPLES[0]);
  const [view, setView] = useState('0'); // remounts the viewer for each new building
  const [roof, setRoof] = useState(true);
  const [hidden, setHidden] = useState(0); // top floors hidden
  const undo = useRef<Shown[]>([]); // the buildings the assistant replaced, newest last
  const { issues } = read(text);
  const drawn = view.startsWith('drawing');

  const show = ({ pick: p, view: v, text: t, good: g }: Shown) => { setPick(p); setView(v); setText(t); setGood(g); };
  const fresh = () => { setRoof(true); setHidden(0); }; // a new building starts whole
  const choose = (i: number) => { show({ pick: i, view: String(i), text: pretty(SAMPLES[i]), good: SAMPLES[i] }); fresh(); };
  const fromDrawing = useCallback((b: Building, id: string) => {
    setPick(-1); setView(`drawing-${id}`); setText(pretty(b)); setRoof(true); setHidden(0);
    if (!problems(b).length) setGood(b);
  }, []);
  const edit = (t: string) => { setText(t); const r = read(t); if (r.b) setGood(r.b); };

  // The assistant (public/site-actions.js) works the page through this object, with the page's own rules.
  // Each method returns what the assistant sees next, or {ok: false, reason} with nothing changed.
  useEffect(() => {
    const now: Shown = { pick, view, text, good };
    const state = (g: Building, page: Partial<Shown> = {}, look = { roof, floors: g.levels.length - hidden }) => {
      const p = { ...now, ...page, good: g };
      return describe(g, look, { sample: p.pick >= 0 ? SAMPLES[p.pick].name : null, fromDrawing: p.view.startsWith('drawing'), issues: read(p.text).issues });
    };
    const replace = (next: Shown) => { undo.current.push(now); show(next); return next; };
    const w = window as unknown as { ModelShop?: object };
    w.ModelShop = {
      page: {
        getState: () => state(good),
        showSample: (name: string) => {
          const i = SAMPLES.findIndex((s) => s.name === name);
          if (i < 0) return { ok: false, reason: `There is no sample called "${name}". The samples are: ${SAMPLES.map((s) => s.name).join('; ')}.` };
          fresh();
          return state(SAMPLES[i], replace({ pick: i, view: String(i), text: pretty(SAMPLES[i]), good: SAMPLES[i] }), { roof: true, floors: SAMPLES[i].levels.length });
        },
        setBuilding: (json: string) => {
          const r = read(json);
          if (!r.b) return { ok: false, reason: `Nothing changed. ${r.issues.join(' ')}` };
          // same view key, as when the visitor types: the camera stays where they put it
          return state(r.b, replace({ pick: -1, view, text: pretty(r.b), good: r.b }), { roof, floors: Math.max(1, r.b.levels.length - hidden) });
        },
        undo: () => {
          const last = undo.current.pop();
          if (!last) return { ok: false, reason: 'There is no change of the assistant\'s left to undo.' };
          show(last);
          return state(last.good, last);
        },
        setView: ({ roof: on, floors }: { roof?: boolean; floors?: number }) => {
          const n = good.levels.length;
          if (floors !== undefined && !(Number.isInteger(floors) && floors >= 1 && floors <= n)) return { ok: false, reason: `floors must be a whole number from 1 to ${n}, the floors this building has.` };
          if (on !== undefined) setRoof(on);
          if (floors !== undefined) setHidden(n - floors);
          return state(good, {}, { roof: on ?? roof, floors: floors ?? n - hidden });
        },
      },
    };
    return () => { delete w.ModelShop; };
  });

  return (
    <div className="shop">
      <main className="bench builds">
        <aside className="rail left">
          <div className="block">
            <h2 className="label"><b>01</b>Building<span className="aside">built from numbers</span></h2>
            <p className="lede-s">A building is made from its measurements, not guessed by an AI, so every wall, door and window sits exactly where the numbers put it.</p>
            <ul className="examples">
              {SAMPLES.map((s, i) => (
                <li key={s.name}>
                  <button type="button" aria-pressed={pick === i} onClick={() => choose(i)}><span>{String(i + 1).padStart(2, '0')}</span>{s.name}</button>
                </li>
              ))}
            </ul>
          </div>
          {STATIC ? (
            <div className="block">
              <h2 className="label"><b>·</b>From a drawing</h2>
              <p className="hint">{OFFLINE}</p>
            </div>
          ) : <DrawingUpload onBuilding={fromDrawing} />}
          <div className="block">
            <h2 className="label"><b>·</b>Measured</h2>
            <dl className="facts num">
              {levelFacts(good).map((lv) => (
                <div key={lv.name}>
                  <dt>{lv.name}</dt>
                  <dd>{lv.area_m2.toFixed(1)} m² · {count(lv.walls, 'wall')} · {count(lv.doors, 'door')} · {count(lv.windows, 'window')} · {lv.height_m.toFixed(2)} m high</dd>
                </div>
              ))}
            </dl>
            <p className="hint">Area is measured inside the wall centrelines. The .ifc download is for Revit: storeys, walls with their thickness, doors, windows, floors, roof and grid lines (both ways). It leaves out furniture, stairs, the parapet, the site and colours.</p>
          </div>
        </aside>

        <BuildingViewer key={view} b={good} roof={roof} setRoof={setRoof} hidden={hidden} setHidden={setHidden} />

        <aside className="rail right">
          <div className="block grow">
            <h2 className="label"><b>03</b>Numbers<span className="aside">metres</span></h2>
            <textarea className="spec mono" spellCheck={false} value={text} onChange={(e) => edit(e.target.value)}
              onPaste={(e) => { // a pasted building is laid out one item per line; anything that is not JSON pastes as usual
                const ta = e.currentTarget, next = ta.value.slice(0, ta.selectionStart) + e.clipboardData.getData('text') + ta.value.slice(ta.selectionEnd);
                try { const b = JSON.parse(next) as Building; e.preventDefault(); edit(pretty(b)); } catch { /* not whole JSON yet: let it paste */ }
              }}
              aria-label="The building as numbers" aria-describedby="spec-help" />
            <p id="spec-help" className="hint">
              <b>outline</b>: wall centrelines, corner by corner. <b>walls</b>: inside walls, each with an optional third number for its own thickness. <b>openings</b>: wall number (outline sides from 0, then inside walls),
              distance along it, width, height, and sill for windows. <b>grids</b> (optional): grid lines, like {'{ "name": "A", "x": 0 }'}.
            </p>
            {issues.length > 0 && (
              <div className="err" role="alert" style={{ marginTop: 12 }}>
                <p>Showing the last version that worked. To fix:</p>
                <ul>{issues.map((m) => <li key={m}>{m}</li>)}</ul>
              </div>
            )}
          </div>
        </aside>
      </main>

      <dl className="titleblock">
        <div><dt>Project</dt><dd>{drawn ? good.name : 'Model Shop'}</dd></div>
        <div><dt>Method</dt><dd>{drawn ? 'Read from a drawing by Claude · check it' : 'Built from measurements · no AI'}</dd></div>
        <div><dt>Units</dt><dd>Metres</dd></div>
        <div><dt>Scale</dt><dd>True size</dd></div>
        <div><dt>Drawn</dt><dd suppressHydrationWarning>{new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div>
        <div className="sheet"><dt>Sheet</dt><dd>A-02</dd></div>
      </dl>
    </div>
  );
}
