'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { forget, tab, type Open, type Shown } from '../tab';
import { TitleBlock } from '../components/Sheet';
import BuildingViewer, { type Hands } from '../components/BuildingViewer';
import Captures, { type Held, type Tape } from '../components/Captures';
import DrawingUpload, { type Older } from '../components/DrawingUpload';
import ScanCheck, { keyOf, OpenScan, type Scan } from '../components/ScanCheck';
import Changes, { type Other } from '../components/Changes';
import CheckList, { openCount } from '../components/CheckList';
import Handover from '../components/Handover';
import { type Picked } from '../components/FloorPlan';
import FloorRooms, { Outlines } from '../components/FloorRooms';
import ReadHere, { type Here } from '../components/ReadHere';
import SampleDrawing from '../components/SampleDrawing';
import { bringAsked, byName } from '../components/objects';
import { useObjects } from '../workshop';
import { FIRST, pretty, problems, SAMPLES, type Building, type Fixture } from '@/lib/building';
import { readCodes, type Codes } from '@/lib/codes';
import { asBuilt, takeOver } from '@/lib/as-built';
import { compare, type Change, type Comparison } from '@/lib/compare';
import { answer, change as withChanges, checks as toLookAt, describe, levelFacts, PRIVATE, progress, read, type Reading } from '@/lib/agent';
import { drawnFor, goingTo, type Plan } from '@/lib/drawn';
import { exists, type Part } from '@/lib/edit';
import { furnish } from '@/lib/furnish';
import { EXTRAS, KINDS, type Extra, type Kind } from '@/lib/ifc';
import { fromLink, planLink } from '@/lib/link';
import { RULES } from '@/lib/outlines';
import type { Rule } from '@/lib/rooms';
import { BASE, home, STATIC } from '@/lib/site';
import { filesFrom } from '@/lib/save';
import { toView } from '@/lib/to-view';
import { choose as chooseSurface, type Side } from '@/lib/surfaces';
import { stamp } from '@/lib/when';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function Buildings() {
  const [was] = useState(() => tab.open); // what was open here before another page of the app was
  const [pick, setPick] = useState(was?.pick ?? FIRST);
  const [text, setText] = useState(() => was?.text ?? pretty(SAMPLES[FIRST]));
  const [good, setGood] = useState<Building>(was?.good ?? SAMPLES[FIRST]);
  const [view, setView] = useState(was?.view ?? String(FIRST)); // remounts the viewer for each new building
  const [roof, setRoof] = useState(was?.roof ?? true);
  const [hidden, setHidden] = useState(was?.hidden ?? 0); // top floors hidden
  const [rule, setRule] = useState<Rule>(was?.rule ?? 'faces'); // how rooms are measured
  const [plan, setPlan] = useState<number | null>(null); // the floor shown from above; null: the 3D view
  const [picked, setPicked] = useState<Picked>(null); // the room marked on the plan and in the list
  const [side, setSide] = useState<Open['side']>(was?.side ?? 'rooms'); // which panel is open beside the view
  const [onSheet, setOnSheet] = useState(false); // from above: the drawing itself rather than the plan
  const [part, setPart] = useState<Part | null>(null); // the wall, door or window that is picked
  const [past, setPast] = useState<Open['past']>(was?.past ?? []); // before each correction, newest last
  const [saved, setSaved] = useState(was?.saved ?? '');
  const [mayKeep, setMayKeep] = useState(was?.mayKeep ?? true); // false: this person may look at the project, but not change it
  const [old, setOld] = useState<Older | null>(was?.old ?? null); // an earlier version is on screen, and nothing about it is saved yet
  const [without, setWithout] = useState<Extra[]>(was?.without ?? ['site']); // what the .ifc file leaves out: the ground, unless it is asked for, because most projects have their own
  const [schema, setSchema] = useState<Kind>(was?.schema ?? 'IFC2X3');
  const [codes, setCodesNow] = useState<Codes | null>(null); // classification codes for the .ifc file and the COBie tables
  const setCodes = (c: Codes | null) => { setCodesNow(c); try { if (c) localStorage.setItem('codes', JSON.stringify(c)); else localStorage.removeItem('codes'); } catch { /* storage blocked: they last for this visit */ } };
  useEffect(() => { // an office uses the same codes from job to job
    // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is read after hydration; a lazy initial state would not match the server render
    try { setCodesNow(readCodes(JSON.parse(localStorage.getItem('codes') ?? 'null'))); } catch { /* none kept */ }
  }, []);
  const [other, setOther] = useState<Other | null>(was?.other ?? null); // the earlier issue this one is compared with
  const [scan, setScan] = useState<Scan | null>(was?.scan ?? null); // a scan of the real floor, laid on this drawing
  const [change, setChange] = useState<number | null>(null); // the change that is picked
  const [held, setHeld] = useState<Held[]>(was?.held ?? []); // captures of the real building that stand beside this one
  const [model, setModel] = useState(was?.model ?? true); // false: only the captures are shown
  const [tape, setTape] = useState<Tape | null>(null); // measuring in 3D, and what was clicked
  const [tour, setTour] = useState(false); // the finished clinic was asked for: into it, once its view is there
  const hands = useRef<Hands>(null);
  const floor = plan === null ? null : Math.min(plan, good.levels.length - 1);
  const pickRow = (p: Picked) => { // picked in the list: show it on its floor's plan
    setPicked(p);
    if (p) { setPlan(p.level); toView(); }
  };
  const { issues } = read(text);
  const drawn = view.startsWith('drawing');
  const sampled = view.startsWith('drawing-sample'), folder = `${BASE}/samples/clinic-drawing${view === 'drawing-sample-2' ? '-2' : ''}`;
  const [here, setHere] = useState<Record<string, Here>>(was?.here ?? {}); // what this tab has read itself, in the public copy: it lasts as long as the page
  useEffect(() => { tab.open = { pick, view, text, good, roof, hidden, rule, side, past, saved, mayKeep, old, without, schema, other, scan, held, model, here }; });
  const own = here[view.replace('drawing-lines-', '')];
  const kept = view.startsWith('drawing-lines-'); // read with no AI because it must not leave this computer

  const fresh = () => { setHeld([]); setModel(true); setTape(null); setOld(null); setOther(null); setScan(null); setChange(null); setPart(null); setPast([]); setSaved(''); setOnSheet(false); setPicked(null); };
  const choose = (i: number) => { fresh(); if (side === 'check' || side === 'changes') setSide('rooms'); setPick(i); setView(String(i)); setText(pretty(SAMPLES[i])); setGood(SAMPLES[i]); setRoof(true); setHidden(0); };
  const fromDrawing = useCallback((b: Building, id: string, older?: Older, mine = true) => {
    setMayKeep(mine);
    setHeld([]); setModel(true); setTape(null);
    setOld(older ?? null); setOther(null); setScan(null); setChange(null); setPart(null); setPast([]); setSaved(''); setPicked(null); setPlan(null);
    setPick(-1); setView(`drawing-${id}`); setText(pretty(b)); setRoof(true); setHidden(0);
    if (b.levels?.some((lv) => lv?.sheet)) setSide('check');
    if (!problems(b).length) setGood(b);
  }, []);
  const edit = (t: string) => { setText(t); const r = read(t); if (r.b) { setGood(r.b); clearTimeout(typing.current); if (job) typing.current = window.setTimeout(keep, 800, r.b); } };

  useEffect(() => { filesFrom(!STATIC && view.startsWith('drawing') && !view.startsWith('drawing-sample') ? view.replace(/^drawing-(lines-)?/, '') : ''); return () => filesFrom(''); }, [view]);

  // Corrections on the drawing. A reading's own folder keeps the corrected building beside what was read; the sample has no folder, nor has what a tab read itself.
  const job = drawn && !sampled && !STATIC ? view.replace(/^drawing-(lines-)?/, '') : '', typing = useRef(0), queue = useRef(Promise.resolve());
  const keep = (b: Building) => { // one after another, so an older one can never land on top of a newer one
    clearTimeout(typing.current); setOld(null);
    if (!job || !mayKeep) { setSaved('Your corrections last until you close this page or load it again.'); return; }
    queue.current = queue.current.then(async () => {
      const r = await fetch(`/api/read-drawing?id=${job}&action=save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).catch(() => null);
      setSaved(r?.ok ? 'Your corrections are saved with the drawing on this computer.' : (await r?.json().catch(() => null))?.error ?? 'Not saved: the app did not answer. Download the reading to keep your corrections.');
    });
  };
  const fix = (b: Building) => { setPast((p) => [...p, { text, good }]); setText(pretty(b)); setGood(b); keep(b); };
  const undoFix = () => { const last = past.at(-1)!; setPast(past.slice(0, -1)); setText(last.text); setGood(last.good); keep(last.good); };
  const startAgain = async () => { // an ordinary correction, so Undo brings the corrected one back
    const b = own ? own.building : await fetch(sampled ? `${folder}/building.json` : `/api/read-drawing?id=${job}&file=read`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() as Promise<Building> : null)).catch(() => null);
    if (b) { setPart(null); fix(b); } else setSaved('The first reading could not be opened.');
  };
  const pickPart = (p: Part) => {
    setPart(p); setPlan(p.level); setOnSheet(true); setPicked(null);
    toView();
  };
  const checks = drawn && good.levels.some((lv) => lv.sheet), open = checks ? openCount(good) : 0;
  const real = useMemo(() => { // what the scan says of the model as it is now: a wall that was corrected is no longer on the list
    if (!scan || !good.levels[scan.level]) return null;
    try { const r = asBuilt(good, scan.level, scan.points, scan.least, scan.way); return { ...r, found: r.found.filter((f) => !scan.left.includes(keyOf(f))) }; }
    catch (e) { return e instanceof Error ? e.message : 'This scan could not be laid on the plan.'; }
  }, [scan, good]);
  const found = useMemo(() => (scan ? (real && typeof real === 'object' ? { changes: real.found as Change[], notes: real.notes } : null) : other ? compare(other.b, good) : null), [scan, real, other, good]);
  const openScan = (s: Scan | null) => { setScan(s); setChange(null); if (s && s !== scan) { setPlan(s.level); setPicked(null); setPart(null); setOnSheet(false); if (!scan) toView(); } };
  const showChange = (list: Comparison, i: number | null) => { // on its floor's plan, where the old place and the new one are drawn
    setChange(i); setPicked(null); setPart(null); setOnSheet(false);
    if (list.changes.length) { setPlan(list.changes[i ?? 0].level); toView(); }
  };
  const compareWith = (o: Other | null, b = good) => { setOther(o); if (o) showChange(compare(o.b, b), null); else setChange(null); };
  const tabs = { rooms: 'Rooms', ...(checks && { check: open ? `Check, ${open} left` : 'Check', changes: 'Changes' }), files: 'Files', numbers: issues.length ? `Numbers, ${issues.length} to fix` : 'Numbers' };

  // The assistant (public/site-actions.js) works the page through the object below, with the page's own rules.
  // A model can send several calls in one reply, run with no redraw between them, so the object keeps what is
  // on screen in `now` and updates it at once; after each redraw, `now` is set from the page again.
  const now = useRef<Shown>({ pick: FIRST, view: String(FIRST), text: pretty(SAMPLES[FIRST]), good: SAMPLES[FIRST], roof: true, hidden: 0 });
  const shop = useObjects(), objects = useRef(shop); // what the visitor made or opened on the Objects page
  // with the redraw and not after it: a call in between would build on what was there before the last one
  useLayoutEffect(() => { now.current = { pick, view, text, good, roof, hidden }; objects.current = shop; });
  const panel = useRef<{ r: Reading; id: string } | null>(null); // the drawing in the upload panel, and how far it is
  const [said, setSaid] = useState(tab.said), tell = useCallback((s: NonNullable<typeof said>) => { tab.said = s; setSaid(s); }, []); // the rooms in words that the building on screen was drawn from
  const [broken, setBroken] = useState<string | null>(null), came = useRef(false); // what is wrong with the link somebody opened; whether one is in the address
  useEffect(() => {
    const open = async () => {
      const got = await fromLink(location.hash);
      if (!got) return;
      came.current = true;
      setBroken(got.reason ?? null);
      if (got.b) { fromDrawing(got.b, ''); if (got.ask) tell({ text: pretty(got.b), ask: got.ask, notes: got.notes ?? [] }); setView(`link-${location.hash.slice(-24)}`); setSide('rooms'); }
    };
    void open();
    window.addEventListener('hashchange', open); // another one, put into the address of this tab
    return () => window.removeEventListener('hashchange', open);
  }, [fromDrawing, tell]);
  useEffect(() => { // another building is chosen: loaded again, the page must not go back to the one of the link
    if (view.startsWith('link-') || !came.current) return;
    came.current = false;
    history.replaceState(history.state, '', location.pathname + location.search);
  }, [view]);
  const onStatus = useCallback((r: Reading | null, id: string | null) => { panel.current = id ? { r: r ?? {}, id } : null; }, []);
  const dropDrawing = (id: string) => { // a deleted drawing leaves the screen too, and undo cannot bring it back
    forget(id);
    if (view.endsWith(id)) choose(FIRST);
  };

  // Each method returns what the assistant sees next, or {ok: false, reason} with nothing changed.
  useEffect(() => {
    const set = (next: Partial<Shown>) => {
      const was = now.current, c = { ...was, ...next };
      now.current = c;
      if (c.view !== was.view) setPast([]); else if (c.text !== was.text) setPast((p) => [...p, { text: was.text, good: was.good }]); // the visitor's own Undo goes back over it too
      setPick(c.pick); setView(c.view); setText(c.text); setGood(c.good); setRoof(c.roof); setHidden(c.hidden);
      return c;
    };
    // a drawing that must not leave this computer is not shown to the assistant either: its model runs in a cloud
    const state = (c = now.current, ask: { numbers?: boolean; floor?: number } = {}): Record<string, unknown> => c.view.startsWith('drawing-lines-') ? { private: true, note: 'The building on screen comes from a drawing its owner marked as not leaving this computer, so nothing about it can be read here. Say so.' } : ({ ...(tab.said?.text === c.text && { drawn_from: tab.said.ask }), ...describe(c.good, { roof: c.roof, floors: Math.max(1, c.good.levels.length - c.hidden) },
      { sample: c.pick >= 0 ? SAMPLES[c.pick].name : null, fromDrawing: c.view.startsWith('drawing'), issues: read(c.text).issues, objects: [...byName(objects.current?.runs ?? []).keys()] }, ask) });
    const replace = (next: Partial<Shown>) => { tab.undo.push(now.current); return state(set(next)); };
    // the same view key, as when the visitor types: the camera stays where they put it
    const take = (r: ReturnType<typeof read>) => (r.b ? replace({ pick: -1, text: pretty(r.b), good: r.b }) : { ok: false, reason: `Nothing changed. ${r.issues.join(' ')}` });
    let refused = false; // the last plan in words
    const w = window as unknown as { ModelShop?: object };
    w.ModelShop = {
      page: {
        getState: (ask: { numbers?: boolean; floor?: number } = {}) => state(now.current, ask),
        getReading: () => { // tells and never starts anything: a reading by a cloud model costs money
          const c = now.current, p = panel.current;
          return {
            on_screen: c.view.startsWith('drawing-lines-') ? PRIVATE : toLookAt(c.good),
            upload_panel: p ? { ...progress(p.r), is_the_building_on_screen: c.view === `drawing-${p.id}` || c.view === `drawing-lines-${p.id}` } : { state: 'empty', note: STATIC ? 'In this public copy a drawing is read inside the visitor\'s own browser, and nothing about it can be seen here. There are two sample drawings to look at.' : 'No drawing is open there. The visitor can choose one under Open a drawing, where the page says what is sent and what it costs.' },
          };
        },
        showSample: (name: string) => {
          const i = SAMPLES.findIndex((s) => s.name === name);
          if (i < 0) return { ok: false, reason: `There is no sample called "${name}". The samples are: ${SAMPLES.map((s) => s.name).join('; ')}.` };
          return replace({ pick: i, view: String(i), text: pretty(SAMPLES[i]), good: SAMPLES[i], roof: true, hidden: 0 });
        },
        drawRooms: (wanted: Plan) => {
          const { b, issues, notes, plan: { asked, ...ask } } = drawnFor(wanted, refused); // the words are for this once: whoever then wants one bedroom less may have it
          refused = !b;
          if (!b) return { ok: false, reason: `Nothing changed. ${issues.join(' ')}` };
          tab.undo.push(now.current);
          const text = pretty(b);
          tell({ text, ask, notes });
          flushSync(() => { // at once: the way is asked of the 3D view of the new building
            set({ pick: -1, view: `said-${tab.undo.length}-${b.name}`, text, good: b, roof: false, hidden: 0 }); // open from above: the rooms are what was asked for
            setPlan(null); setPicked(null); setPart(null);
          });
          const to = goingTo(asked, b), way = to ? hands.current?.walkTo(to) : undefined, link = planLink(ask, home());
          dispatchEvent(new CustomEvent('modelshop:link', { detail: link })); // for the line under the answer (public/site.js)
          return { ok: true, name: b.name, floors: levelFacts(b), assumed: notes, ...(way?.ok ? { shown: 'from inside, on foot', way: { to, ...way, ok: undefined } } : { shown: 'in 3D beside this chat, with the roof off' }), answer_to_give: answer(b, link) };
        },
        setBuilding: (json: string) => take(read(json)),
        changeNumbers: (changes: { at: string; to: number }[]) => (now.current.view.startsWith('drawing-lines-') ? state() : take(withChanges(now.current.good, changes))), // a refusal would tell what is in it
        undo: () => {
          const last = tab.undo.pop();
          return last ? state(set(last)) : { ok: false, reason: 'There is no change of the assistant\'s left to undo.' };
        },
        setView: ({ roof: on, floors, imagined }: { roof?: boolean; floors?: number; imagined?: boolean }) => {
          if (now.current.view.startsWith('drawing-lines-')) return state(); // even a refusal would tell how many floors there are
          const n = now.current.good.levels.length;
          if (floors !== undefined && !(Number.isInteger(floors) && floors >= 1 && floors <= n)) return { ok: false, reason: `floors must be a whole number from 1 to ${n}, the floors this building has.` };
          const { view: shown } = state(set({ ...(on !== undefined && { roof: on }), ...(floors !== undefined && { hidden: n - floors }) }));
          if (imagined === undefined) return { view: shown }; // nothing else changed
          if (imagined) flushSync(() => setPlan(null));
          return hands.current?.imagine(imagined).then((r) => ({ view: shown, ...r })) ?? { ok: false, reason: 'The 3D view is not there yet.' };
        },
        setSurface: (ask: { room: string; side: Side; surface: string; all?: boolean }) => {
          if (now.current.view.startsWith('drawing-lines-')) return state(); // whether a room is there would tell what is in it
          const { b, rooms, now: is, reason } = chooseSurface(now.current.good, ask);
          if (!b) return { ok: false, reason: `Nothing changed. ${reason}` };
          tab.undo.push(now.current);
          set({ pick: -1, text: pretty(b), good: b });
          return { ok: true, side: ask.side, surface: is, rooms: rooms.length > 12 ? `${rooms.length} rooms` : rooms };
        },
        furnish: ({ take_out: out, height_m: high, ...ask }: { room: string; thing: string; count?: number; take_out?: boolean; height_m?: number }) => {
          const put = (own?: Fixture | string) => {
            if (now.current.view.startsWith('drawing-lines-')) return state(); // whether a room is there would tell what is in it
            const { b, reason, ...did } = typeof own === 'string' ? { reason: own } : furnish(now.current.good, { ...ask, out }, own);
            if (!b) return { ok: false, reason: `Nothing changed. ${reason}` };
            tab.undo.push(now.current);
            set({ pick: -1, text: pretty(b), good: b });
            return { ok: true, ...did, ...(did.done! < (ask.count ?? 1) && { note: out ? 'There were no more of them.' : 'There was no room for more of them.' }) };
          };
          const shop = objects.current, run = !out && shop && [...byName(shop.runs)].find(([name]) => name.toLowerCase() === ask.thing.trim().toLowerCase())?.[1];
          return run ? bringAsked(run, high, shop.setMetres).catch((e: Error) => e.message).then(put) : put();
        },
        takeTo: (place: string) => {
          if (now.current.view.startsWith('drawing-lines-')) return state(); // whether a room is there would tell what is in it
          flushSync(() => setPlan(null)); // at once: a building shown a moment ago may not be drawn yet, and the way would be asked of the one before it
          return hands.current?.walkTo(place) ?? { ok: false, reason: 'The 3D view is not there yet.' };
        },
      },
    };
    return () => { delete w.ModelShop; };
  }, [tell]);

  const method = sampled || kept ? 'Read from a drawing\'s lines · no AI · check it' : drawn ? 'Read from a drawing by AI · check it' : view.startsWith('said-') ? 'Drawn by the assistant from your words · check it' : view.startsWith('link-') ? 'From a link that somebody sent · check it' : `${pick < 0 ? 'Built' : 'An example, built'} from measurements · no AI`;
  return (
    <div className="shop">
      <main className="bench builds">
        <div className="intro">
          <p>Turn a building&apos;s floor plans into the building: in 3D at true size, with every room, wall, door and window measured, ready for {STATIC ? 'Excel' : 'Revit, Excel'} and energy programs.</p>
          {broken && !view.startsWith('link-') && <div className="err" role="alert"><p>{broken}</p></div>}
          <a className="second" href="#open">Open a drawing</a>{/* on a phone, where that is far down the page */}
        </div>
        <aside className="rail left" id="open" aria-label="Open a building">
          {STATIC ? <ReadHere onBuilding={(b, id, sheets) => { setHere((h) => ({ ...h, [id]: { building: b, sheets } })); fromDrawing(b, `lines-${id}`); toView(); }} /> : <DrawingUpload onBuilding={fromDrawing} onDeleted={dropDrawing} onStatus={onStatus} />}
          <SampleDrawing shown={!sampled ? null : view === 'drawing-sample-2' ? 2 : 1} onBuilding={(b, id) => { fromDrawing(b, id); toView(); }}
            onSecond={(first, second) => { fromDrawing(second, 'sample-2'); compareWith({ b: first, name: 'the first issue' }, second); setSide('changes'); }}
            onTour={(b) => { fresh(); setSide('rooms'); setPick(-1); setView('clinic'); setText(pretty(b)); setGood(b); setRoof(true); setHidden(0); setPlan(null); setTour(true); toView(); }} />
          <div className="block">
            <h2>Examples<span>from numbers</span></h2>
            <ul className="examples">
              {SAMPLES.map((s, i) => <li key={s.name}><button type="button" aria-pressed={pick === i} onClick={() => { choose(i); toView(); }}>{s.name}</button></li>)}
            </ul>
          </div>
        </aside>

        <BuildingViewer ref={hands} key={view} tour={tour} onTour={() => setTour(false)} real={{ all: held, model, tape, setTape }} b={good} roof={roof} setRoof={setRoof} hidden={hidden} setHidden={setHidden}
          without={without} schema={schema} codes={codes} stays={kept} comparing={found && { changes: found.changes, on: change === null ? undefined : found.changes[change], ...(scan && real && typeof real === 'object' && { dots: real.dots, level: scan.level }) }}
          rule={rule} plan={floor} setPlan={(n) => { setPlan(n); if (n !== picked?.level) setPicked(null); }} picked={picked} setPicked={(p) => { setPicked(p); if (p) setPart(null); }}
          onChange={(b) => { if (checks) fix(b); else { setPast((p) => [...p, { text, good }]); edit(pretty(b)); } }} undo={past.length ? undoFix : null}
          onFiles={() => { flushSync(() => setSide('files')); document.getElementById('tab-files')?.scrollIntoView({ block: 'center' }); }} // at once: a page that moves a moment later moves under the finger
          reading={!checks ? null : {
            src: (n) => (own ? own.sheets[n] : sampled ? `${folder}/sheet-${n}.jpg` : `/api/read-drawing?id=${job}&file=sheet-${n}.jpg`),
            onSheet, setOnSheet, part: exists(good, part) ? part : null, setPart: (p) => { setPart(p); if (p) setPicked(null); }, onEdit: fix, undo: past.length ? undoFix : null,
          }} />

        <aside className="rail right" aria-label="What was measured">
          <div className="block head">
            <p className="label"><b>03</b>Measured</p>
            <h1>{good.name}</h1>
            <p>{method}</p>
            {old && <p className="older"><mark>Version {old.n} of {old.of}</mark> from {stamp(old.at)}. Looking changes nothing. {mayKeep && <button type="button" className="linkish" onClick={() => { setPast((p) => [...p, { text, good }]); keep(good); }}>Make it the newest again</button>}</p>}
            {job && !mayKeep && <p className="older">You may look at this project, not change it. What you change here is not kept.</p>}
            <div className="tabs" role="tablist">
              {(Object.keys(tabs) as (keyof typeof tabs)[]).map((t) => (
                <button key={t} type="button" role="tab" id={`tab-${t}`} aria-controls={`panel-${t}`} aria-selected={side === t} onClick={() => setSide(t)}>{tabs[t]}</button>
              ))}
            </div>
          </div>

          <div className="block" role="tabpanel" id="panel-rooms" aria-labelledby="tab-rooms" hidden={side !== 'rooms'}>
            <label className="field">Measure rooms
              <select value={rule} onChange={(e) => setRule(e.target.value as Rule)}>
                {Object.entries(RULES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {levelFacts(good).map((lv, i) => (
              <section className="floor" key={i}>
                <h2>{lv.name}<span className="num">{lv.area_m2.toFixed(1)} m²</span></h2>
                <p>{count(lv.walls, 'wall')}, {count(lv.doors, 'door')}, {count(lv.windows, 'window')}, {lv.height_m.toFixed(2)} m high</p>
                <FloorRooms b={good} level={i} rule={rule} open={good.levels.length < 4 || i === 0} picked={picked} onPick={pickRow} />
              </section>
            ))}
            {said?.text === text && <details className="about" open={view.startsWith('link-')}><summary>What was assumed</summary><ul>{said.notes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
          </div>

          {checks && (
            <div className="block" role="tabpanel" id="panel-check" aria-labelledby="tab-check" hidden={side !== 'check'}>
              <CheckList b={good} part={part} onPick={pickPart} saved={saved} onStartAgain={startAgain} onEdit={fix} />
            </div>
          )}

          {checks && (
            <div className="block" role="tabpanel" id="panel-changes" aria-labelledby="tab-changes" hidden={side !== 'changes'}>
              {scan && real ? (
                <ScanCheck b={good} scan={scan} setScan={openScan} result={real} on={change} onPick={(i) => (i === null ? setChange(null) : showChange(found!, i))} onTake={(f) => { setChange(null); fix(takeOver(good, f)); }} onUndo={past.length ? undoFix : null} />
              ) : <>
                <Changes key={view} b={good} job={job} other={other} setOther={compareWith} found={found} on={change} onPick={(i) => showChange(found!, i)} />
                {!other && <OpenScan key={`scan ${view} ${floor}`} b={good} floor={floor ?? 0} onScan={openScan}
                  trial={view === 'drawing-sample' ? () => fetch(`${folder}-2/building.json`).then((r) => (r.ok ? r.json() as Promise<Building> : null)).catch(() => null) : null} />}
              </>}
              <Captures key={`captures ${view}`} b={good} floor={floor ?? 0} all={held} setAll={setHeld} model={model} setModel={setModel} tape={tape}
                onMeasure={() => { setPlan(null); setTape({ ends: [], on: [] }); toView(); }} onWalk={(id) => { hands.current?.walkIn(id); toView(); }} />
            </div>
          )}

          <div className="block" role="tabpanel" id="panel-files" aria-labelledby="tab-files" hidden={side !== 'files'}>
            <p className="lede-s">The files themselves are under <b>Download</b>, over the view. Here is what goes into them.</p>
            <h2>Room outlines</h2>
            <ul className="outlines">{good.levels.map((lv, i) => <Outlines key={i} b={good} level={i} rule={rule} />)}</ul>
            {!STATIC && (
              <details className="about">
                <summary>What goes into the .ifc file</summary>
                <p>Always: storeys, walls, doors, windows, floors, roof, rooms and grid lines. Also, where this building has them:</p>
                {(Object.keys(EXTRAS) as Extra[]).map((x) => (
                  <label className="check" key={x}><input type="checkbox" checked={!without.includes(x)} onChange={(e) => setWithout(e.target.checked ? without.filter((o) => o !== x) : [...without, x])} />{EXTRAS[x]}</label>
                ))}
                <fieldset>
                  <legend>Which kind of .ifc file</legend>
                  {(Object.keys(KINDS) as Kind[]).map((k) => (
                    <label className="check" key={k}><input type="radio" name="schema" checked={schema === k} onChange={() => setSchema(k)} />{KINDS[k]}</label>
                  ))}
                </fieldset>
                <p>Furniture is plain boxes at the right place and size. A model of your own has its own shape, simplified and in one colour, as long as this browser still has its file. What furniture is made of, and most colours, are this app&apos;s choice, not the drawing&apos;s.</p>
              </details>
            )}
            <Handover b={good} codes={codes} setCodes={setCodes} without={without} schema={schema} />
            <details className="about">
              <summary>What the areas and files mean</summary>
              <p>A floor&apos;s own area is measured inside the wall centrelines. A room is a space closed by walls: two names on one room mean an open plan or a missing wall.</p>
              <p>The .dxf and .geojson files hold one floor&apos;s room outlines, in metres from the building&apos;s own corner. The .ifc file is for Revit and other building programs: storeys, walls with their thickness, doors, windows, floors, roof, rooms (to the wall faces) and grid lines (both ways), and what is ticked under What goes into the .ifc file.</p>
              <p>The .gbxml file is for energy programs. In it a room reaches to the middle of its walls and from floor to floor, so that neighbours touch. It says nothing about what walls and glass are made of, because the drawing does not: set that in your energy program. Say where north is on the plan first.</p>
              <p>The .xlsx file is a spreadsheet of quantities: floors, rooms, surfaces, walls by type, doors, windows and furniture. It states the rule for each number, and where on which sheet each part was drawn.</p>
            </details>
          </div>

          <div className="block grow" role="tabpanel" id="panel-numbers" aria-labelledby="tab-numbers" hidden={side !== 'numbers'}>
            <p className="hint">Everything on this page comes from these numbers, in metres. Change one and the building follows.</p>
            {issues.length > 0 && (
              <div className="err" role="alert">
                <p>Showing the last version that worked. To fix:</p>
                <ul>{issues.map((m) => <li key={m}>{m}</li>)}</ul>
              </div>
            )}
            <textarea className="spec mono" spellCheck={false} value={text} onChange={(e) => { if (!checks) setPast([]); edit(e.target.value); }}
              onPaste={(e) => { // a pasted building is laid out one item per line; anything that is not JSON pastes as usual
                const ta = e.currentTarget, next = ta.value.slice(0, ta.selectionStart) + e.clipboardData.getData('text') + ta.value.slice(ta.selectionEnd);
                try { const b = JSON.parse(next) as Building; e.preventDefault(); if (!checks) setPast([]); edit(pretty(b)); } catch { /* not whole JSON yet: let it paste */ }
              }}
              aria-label="The building as numbers" aria-describedby="spec-help" />
            <details className="about">
              <summary>What each part means</summary>
              <p id="spec-help">
                <b>outline</b>: wall centrelines, corner by corner. <b>sides</b>: a thickness for each outside wall, when they differ. <b>walls</b>: inside walls, each with an optional third number for its own thickness. <b>openings</b>: wall number (outline sides from 0, then inside walls),
                distance along it, width, height, and sill for windows. A door can also say how it opens: <b>door</b> (single, double, sliding or folding), <b>hinge</b> (the jamb nearer the wall&apos;s start or end) and <b>opens</b> (to the left or right of the wall, seen from its start); <b>tag</b> is its mark on the drawing. <b>rooms</b> (optional): a name, a number, and a point inside the room. <b>grids</b> (optional): grid lines, like {'{ "name": "A", "x": 0 }'}. <b>north</b> (optional): degrees clockwise from up the plan. <b>fixtures</b> (optional): furniture and fittings, each with its middle, its width and depth, and how far it is turned (<b>rot</b>, in degrees); one that stands on another has <b>up</b>, its height above the floor; a model of your own also has a <b>name</b>, its height <b>h</b> and its <b>file</b>&apos;s fingerprint. <b>finishes</b> (optional): the floor, wall and ceiling that were chosen: in a floor, for the room around a point; after the floors, for all rooms of a kind.
              </p>
            </details>
          </div>
        </aside>
      </main>
      <TitleBlock sheet="A-01" of={[['Project', good.name], ['Method', method], ['Units', 'Metres'], ['Scale', 'True size']]} />
    </div>
  );
}
