'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import BuildingViewer from '../components/BuildingViewer';
import DrawingUpload from '../components/DrawingUpload';
import FloorRooms from '../components/FloorRooms';
import SampleDrawing from '../components/SampleDrawing';
import { pretty, problems, SAMPLES, type Building } from '@/lib/building';
import { describe, levelFacts, read } from '@/lib/agent';
import { RULES } from '@/lib/outlines';
import type { Rule } from '@/lib/rooms';
import { OFFLINE, STATIC } from '@/lib/site';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
type Shown = { pick: number; view: string; text: string; good: Building; roof: boolean; hidden: number };

export default function Buildings() {
  const [pick, setPick] = useState(0);
  const [text, setText] = useState(() => pretty(SAMPLES[0]));
  const [good, setGood] = useState<Building>(SAMPLES[0]);
  const [view, setView] = useState('0'); // remounts the viewer for each new building
  const [roof, setRoof] = useState(true);
  const [hidden, setHidden] = useState(0); // top floors hidden
  const [rule, setRule] = useState<Rule>('faces'); // how rooms are measured
  const { issues } = read(text);
  const drawn = view.startsWith('drawing');
  const sampled = view === 'drawing-sample';
  const kept = view.startsWith('drawing-lines-'); // read with no AI because it must not leave this computer

  const choose = (i: number) => { setPick(i); setView(String(i)); setText(pretty(SAMPLES[i])); setGood(SAMPLES[i]); setRoof(true); setHidden(0); };
  const fromDrawing = useCallback((b: Building, id: string) => {
    setPick(-1); setView(`drawing-${id}`); setText(pretty(b)); setRoof(true); setHidden(0);
    if (!problems(b).length) setGood(b);
  }, []);
  const edit = (t: string) => { setText(t); const r = read(t); if (r.b) setGood(r.b); };

  // The assistant (public/site-actions.js) works the page through the object below, with the page's own rules.
  // A model can send several calls in one reply, run with no redraw between them, so the object keeps what is
  // on screen in `now` and updates it at once; after each redraw, `now` is set from the page again.
  const now = useRef<Shown>({ pick: 0, view: '0', text: pretty(SAMPLES[0]), good: SAMPLES[0], roof: true, hidden: 0 });
  useEffect(() => { now.current = { pick, view, text, good, roof, hidden }; });
  const undo = useRef<Shown[]>([]); // what the assistant replaced, newest last
  const dropDrawing = (id: string) => { // a deleted drawing leaves the screen too, and undo cannot bring it back
    undo.current = undo.current.filter((u) => !u.view.endsWith(id));
    if (view.endsWith(id)) choose(0);
  };

  // Each method returns what the assistant sees next, or {ok: false, reason} with nothing changed.
  useEffect(() => {
    const set = (next: Partial<Shown>) => {
      const c = { ...now.current, ...next };
      now.current = c;
      setPick(c.pick); setView(c.view); setText(c.text); setGood(c.good); setRoof(c.roof); setHidden(c.hidden);
      return c;
    };
    // a drawing that must not leave this computer is not shown to the assistant either: its model runs in a cloud
    const state = (c = now.current): Record<string, unknown> => c.view.startsWith('drawing-lines-') ? { private: true, note: 'The building on screen comes from a drawing its owner marked as not leaving this computer, so nothing about it can be read here. Say so.' } : describe(c.good, { roof: c.roof, floors: Math.max(1, c.good.levels.length - c.hidden) },
      { sample: c.pick >= 0 ? SAMPLES[c.pick].name : null, fromDrawing: c.view.startsWith('drawing'), issues: read(c.text).issues });
    const replace = (next: Partial<Shown>) => { undo.current.push(now.current); return state(set(next)); };
    const w = window as unknown as { ModelShop?: object };
    w.ModelShop = {
      page: {
        getState: () => state(),
        showSample: (name: string) => {
          const i = SAMPLES.findIndex((s) => s.name === name);
          if (i < 0) return { ok: false, reason: `There is no sample called "${name}". The samples are: ${SAMPLES.map((s) => s.name).join('; ')}.` };
          return replace({ pick: i, view: String(i), text: pretty(SAMPLES[i]), good: SAMPLES[i], roof: true, hidden: 0 });
        },
        setBuilding: (json: string) => {
          const r = read(json);
          if (!r.b) return { ok: false, reason: `Nothing changed. ${r.issues.join(' ')}` };
          // the same view key, as when the visitor types: the camera stays where they put it
          return replace({ pick: -1, text: pretty(r.b), good: r.b });
        },
        undo: () => {
          const last = undo.current.pop();
          return last ? state(set(last)) : { ok: false, reason: 'There is no change of the assistant\'s left to undo.' };
        },
        setView: ({ roof: on, floors }: { roof?: boolean; floors?: number }) => {
          if (now.current.view.startsWith('drawing-lines-')) return state(); // even a refusal would tell how many floors there are
          const n = now.current.good.levels.length;
          if (floors !== undefined && !(Number.isInteger(floors) && floors >= 1 && floors <= n)) return { ok: false, reason: `floors must be a whole number from 1 to ${n}, the floors this building has.` };
          return state(set({ ...(on !== undefined && { roof: on }), ...(floors !== undefined && { hidden: n - floors }) }));
        },
      },
    };
    return () => { delete w.ModelShop; };
  }, []);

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
          <SampleDrawing shown={sampled} onBuilding={fromDrawing} />
          {STATIC ? (
            <div className="block">
              <h2 className="label"><b>·</b>From a drawing</h2>
              <p className="hint">{OFFLINE}</p>
            </div>
          ) : <DrawingUpload onBuilding={fromDrawing} onDeleted={dropDrawing} />}
          <div className="block">
            <h2 className="label"><b>·</b>Measured</h2>
            <dl className="facts num">
              {levelFacts(good).map((lv, i) => (
                <div key={i}>
                  <dt>{lv.name}</dt>
                  <dd>{lv.area_m2.toFixed(1)} m² · {count(lv.walls, 'wall')} · {count(lv.doors, 'door')} · {count(lv.windows, 'window')} · {lv.height_m.toFixed(2)} m high</dd>
                  <dd><FloorRooms b={good} lv={good.levels[i]} rule={rule} /></dd>
                </div>
              ))}
            </dl>
            <label className="engine"><span>Rooms</span>
              <select value={rule} onChange={(e) => setRule(e.target.value as Rule)}>
                {Object.entries(RULES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <p className="hint">A floor&apos;s own area is measured inside the wall centrelines. A room is a space closed by walls: two names on one room mean an open plan or a missing wall. The .dxf and .geojson files hold one floor&apos;s room outlines, in metres from the building&apos;s own corner. The .ifc download is for Revit: storeys, walls with their thickness, doors, windows, floors, roof, rooms (to the wall faces) and grid lines (both ways). It leaves out furniture, stairs, the parapet, the site and colours.</p>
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
              distance along it, width, height, and sill for windows. <b>rooms</b> (optional): a name, a number, and a point inside the room. <b>grids</b> (optional): grid lines, like {'{ "name": "A", "x": 0 }'}.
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
        <div><dt>Method</dt><dd>{sampled || kept ? 'Read from a drawing\'s lines · no AI · check it' : drawn ? 'Read from a drawing by AI · check it' : 'Built from measurements · no AI'}</dd></div>
        <div><dt>Units</dt><dd>Metres</dd></div>
        <div><dt>Scale</dt><dd>True size</dd></div>
        <div><dt>Drawn</dt><dd suppressHydrationWarning>{new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div>
        <div className="sheet"><dt>Sheet</dt><dd>A-02</dd></div>
      </dl>
    </div>
  );
}
