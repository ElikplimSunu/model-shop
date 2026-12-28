'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import AddDrawings, { useAdding, type Wrong } from '../components/AddDrawings';
import { DOING, size, turn, UNREAD, wasSent } from '../components/DrawingUpload';
import { AccountMenu, useAccount } from '../account';
import { forget } from '../tab';
import type { Building } from '@/lib/building';
import { atLeast, ROLES, type Role } from '@/lib/roles';
import type { Drawing, Project, Version } from '@/lib/projects';
import { tablesOf } from '@/lib/quantities';
import { OFFLINE, STATIC } from '@/lib/site';
import { download } from '@/lib/save';
import { stamp } from '@/lib/when';
import { workbook } from '@/lib/xlsx';

const API = '/api/projects', DRAWINGS = '/api/read-drawing';
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const ask = async (url: string, init?: RequestInit): Promise<{ ok: boolean; d: Record<string, unknown> | null }> => { const r = await fetch(url, { cache: 'no-store', ...init }).catch(() => null); return { ok: !!r?.ok, d: await r?.json().catch(() => null) ?? null }; };
const post = (what: object) => ask(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(what) });
const whyOf = (d: Record<string, unknown> | null) => String(d?.error ?? 'The app did not answer.');

/** How a reading stands, in a line. */
function standing(d: Drawing) {
  if (d.state === 'waiting') return turn(d.place);
  if (d.state !== 'read') return DOING[d.state];
  return `${count(d.floors ?? 0, 'floor')}, ${d.accepted ? `accepted by ${d.accepted}` : d.open ? `${d.open} to check` : 'nothing stands out'}`;
}

/** One building's versions, newest first. */
function Versions({ d }: { d: Drawing }) {
  const [list, setList] = useState<Version[] | null>(null);
  useEffect(() => { let gone = false; ask(`${API}?id=${d.id}`).then(({ d: got }) => { if (!gone && got?.versions) setList(got.versions as Version[]); }); return () => { gone = true; }; }, [d.id, d.versions]);
  return (
    <ol className="versions" aria-label={`Versions of ${d.name}`}>
      {(list ?? []).slice().reverse().map((v, i) => (
        <li key={v.n}>
          <span className="num">{v.n}</span>
          <span>{v.what}<small>{stamp(v.at)}</small></span>
          <Link href={`/buildings?drawing=${d.id}${i ? `&version=${v.n}` : ''}`} aria-label={`Open version ${v.n} of ${d.name}`}>Open</Link>
        </li>
      ))}
    </ol>
  );
}

function Row({ d, role = 'admin', others, onChange, onError }: { d: Drawing; role?: Role; others: Project[]; onChange: () => void; onError: (why: string) => void }) {
  const [open, setOpen] = useState<'versions' | 'files' | 'more' | null>(null), [busy, setBusy] = useState('');
  const read = d.state === 'read', show = (what: 'versions' | 'files' | 'more') => setOpen(open === what ? null : what);
  const name = d.name.replace(/\.(pdf|dxf)$/i, '');
  const file = async (kind: 'ifc' | 'xlsx' | 'json') => {
    setBusy(kind); onError('');
    try {
      const got = await fetch(`${DRAWINGS}?id=${d.id}`, { cache: 'no-store' }).then((r) => r.json()) as { building?: Building };
      if (!got.building) throw new Error('Its building could not be opened.');
      if (kind === 'json') download(JSON.stringify(got.building, null, 1), name, 'json', d.id);
      else if (kind === 'xlsx') download([workbook(tablesOf(got.building))], name, 'xlsx', d.id);
      else {
        const r = await fetch('/api/building-ifc?without=site', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ building: got.building, shapes: got.building.levels.some((lv) => lv.fixtures?.some((f) => f.kind === 'model')) ? await (await import('../components/Models')).shapesFor(got.building) : {} }) });
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? 'The .ifc could not be made.');
        download(await r.blob(), name, 'ifc', d.id);
      }
    } catch (e) { onError(`${d.name}: ${(e as Error).message}`); }
    setBusy('');
  };
  const doing = async (call: Promise<{ ok: boolean; d: Record<string, unknown> | null }>) => { setBusy('x'); const { ok, d: got } = await call; setBusy(''); onError(ok ? '' : `${d.name}: ${whyOf(got)}`); onChange(); };
  return (
    <li className="drawn" data-state={d.state}>
      {read ? /* eslint-disable-next-line @next/next/no-img-element -- a private picture from this computer, which must not pass through an image service */
        <img src={`${DRAWINGS}?id=${d.id}&file=sheet-${d.picture ?? 0}.jpg`} alt="" loading="lazy" width={96} height={72} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : <span className="blank" aria-hidden="true" />}
      <div>
        <h3>{read || d.state === 'asks' ? <Link href={`/buildings?drawing=${d.id}`}>{d.name}</Link> : d.name}</h3>
        <p><span className={d.open && !d.accepted ? 'todo' : undefined}>{standing(d)}</span> · {d.last && d.versions > 1 ? `changed ${stamp(d.last.at)}` : `added ${stamp(d.at)}`}</p>
        <div className="acts">
          {read && <button type="button" aria-expanded={open === 'versions'} onClick={() => show('versions')}>{count(d.versions, 'version')}</button>}
          {read && <button type="button" aria-expanded={open === 'files'} onClick={() => show('files')}>Download</button>}
          {!UNREAD.includes(d.state) && role === 'admin' && <button type="button" aria-expanded={open === 'more'} aria-label={`More for ${d.name}: move or delete`} onClick={() => show('more')}>More</button>}
          {d.state === 'asks' && role !== 'view' && <Link href={`/buildings?drawing=${d.id}`}>Choose its floors</Link>}
          {UNREAD.includes(d.state) && role !== 'view' && <button type="button" disabled={!!busy} onClick={() => doing(ask(`${DRAWINGS}?id=${d.id}&action=cancel`, { method: 'POST' }))}>Cancel</button>}
        </div>
        {open === 'versions' && <Versions d={d} />}
        {open === 'files' && (
          <div className="files">
            {(['ifc', 'xlsx', 'json'] as const).map((k) => <button key={k} type="button" disabled={!!busy} aria-label={`Download ${d.name} as .${k}`} onClick={() => file(k)}>{busy === k ? 'Making it…' : `.${k}`}</button>)}
            <a href={`${DRAWINGS}?id=${d.id}&file=drawing`}>The drawing, {size(d.source ?? 0)}</a>
          </div>
        )}
        {open === 'more' && (
          <div className="more">
            <label className="field">Belongs to
              <select value="" disabled={!!busy} onChange={(e) => { setOpen(null); doing(post({ drawing: d.id, project: e.target.value === 'own' ? null : e.target.value })); }}>
                <option value="" disabled>Choose another project</option>
                {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value="own">A project of its own</option>
              </select>
            </label>
            <p className="hint">{wasSent(d)}</p>
            <button type="button" className="second bad" disabled={!!busy} onClick={() => { forget(d.id); doing(ask(`${DRAWINGS}?id=${d.id}`, { method: 'DELETE' })); }}>Delete for good</button>
            <p className="hint">Deleting takes the drawing, its building and {d.versions > 1 ? `all ${d.versions} versions` : 'every file made from it'} off this computer ({size(d.bytes)}). It cannot be undone.{!d.lines && ' It does not reach what was already sent.'}</p>
          </div>
        )}
      </div>
    </li>
  );
}

/** Who else is in a project, for those who run it. */
function People({ p, onChange, onError }: { p: Project; onChange: () => void; onError: (why: string) => void }) {
  const [open, setOpen] = useState(false), all = Object.entries(p.people ?? {});
  const give = async (person: string, role: Role | null) => { const { ok, d } = await post({ project: p.id, person, role }); onError(ok ? '' : `${p.name}: ${whyOf(d)}`); onChange(); return ok; };
  const roles = (Object.keys(ROLES) as Role[]).map((r) => <option key={r} value={r}>{ROLES[r]}</option>);
  return (
    <div className="sharing">
      <button type="button" className="linkish" aria-expanded={open} aria-label={`People in ${p.name}`} onClick={() => setOpen(!open)}>{all.length ? count(all.length, 'person').replace('persons', 'people') : 'Shared with nobody'}</button>
      {open && (
        <>
          <p className="hint">View may look and download, Edit may correct and accept, Admin may also delete and add people. Administrators of the app see every project. Someone new also needs a role in the app itself, which an administrator gives.</p>
          <ul className="people">
            {all.map(([id, role]) => (
              <li key={id}><span>{id}</span>
                <span className="field"><select aria-label={`Role of ${id} in ${p.name}`} value={role} onChange={(e) => give(id, e.target.value as Role)}>{roles}</select></span>
                <button type="button" className="linkish" aria-label={`Take ${id} out of ${p.name}`} onClick={() => give(id, null)}>Take out</button>
              </li>
            ))}
          </ul>
          <form className="adding" onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget, d = new FormData(f); if (await give(String(d.get('person')), d.get('role') as Role)) f.reset(); }}>
            <input type="email" name="person" required aria-label={`Email address of someone to add to ${p.name}`} placeholder="Their email address" maxLength={200} />
            <span className="field"><select name="role" aria-label="Their role" defaultValue="view">{roles}</select></span>
            <button type="submit">Add</button>
          </form>
        </>
      )}
    </div>
  );
}

function Name({ p, onChange }: { p: Project; onChange: () => void }) {
  const [on, setOn] = useState(false);
  if (!on) return <h2>{p.name}{p.role !== 'view' && <button type="button" className="linkish" aria-label={`Rename ${p.name}`} onClick={() => setOn(true)}>Rename</button>}</h2>;
  return (
    <form className="naming" onSubmit={async (e) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name')).trim(); if (name && name !== p.name) await post({ project: p.id, name }); setOn(false); onChange(); }}>
      <input name="name" aria-label={`A name for ${p.name}`} defaultValue={p.name} maxLength={120} autoFocus onKeyDown={(e) => { if (e.key === 'Escape') setOn(false); }} />
      <button type="submit">Save</button><button type="button" onClick={() => setOn(false)}>Cancel</button>
    </form>
  );
}

export default function Projects() {
  const [list, setList] = useState<Project[] | null>(null);
  const [wrong, setWrong] = useState<Wrong[]>([]); // files that were turned away
  const [err, setErr] = useState('');
  const me = useAccount()?.me, adds = !me || atLeast(me.role, 'edit');
  const [find, setFind] = useState('');
  const [round, setRound] = useState(0);
  const look = useCallback(() => setRound((n) => n + 1), []);
  const adding = useAdding((_, w) => { setWrong(w); look(); }, true), { sending } = adding;

  useEffect(() => {
    if (STATIC) return;
    let gone = false, timer = 0;
    const get = async () => {
      const { d } = await ask(API);
      if (gone) return;
      const got = d?.projects as Project[] | undefined;
      if (got) setList(got);
      if (!got || got.some((p) => p.drawings.some((x) => UNREAD.includes(x.state)))) timer = window.setTimeout(get, 3000);
    };
    get();
    return () => { gone = true; clearTimeout(timer); };
  }, [round, sending]);

  if (STATIC) return <main className="how"><header><h1>Projects</h1><p className="lede">{OFFLINE}</p></header></main>;
  const all = list?.flatMap((p) => p.drawings) ?? [], failed = all.filter((d) => d.state === 'failed'), going = all.filter((d) => ['waiting', 'reading'].includes(d.state)).length;
  const words = find.trim().toLowerCase(), shown = (list ?? []).filter((p) => !words || [p.name, ...p.drawings.map((d) => d.name)].some((t) => t.toLowerCase().includes(words)));
  const again = async (id: string) => { const { ok, d } = await ask(`${DRAWINGS}?id=${id}&action=again`, { method: 'POST' }); setErr(ok ? '' : whyOf(d)); look(); };
  return (
    <div className="shop">
      <main className="bench shelf" data-alone={!adds || undefined}>
        <section className="kept">
          <header>
            <h1>Projects</h1><AccountMenu />
            {all.length > 0 && <p role="status">{count(list!.length, 'building')} from {count(all.length, 'drawing')}{going > 0 && `, ${going} still to be read`}</p>}
            {all.length > 0 && me?.role === 'admin' && <Link className="act" href="/projects/history">History</Link>}
            {(list?.length ?? 0) > 5 && <input type="search" aria-label="Find a project" placeholder="Find a project" value={find} onChange={(e) => setFind(e.target.value)} />}
          </header>
          {err && <div className="err" role="alert"><p>{err}</p></div>}
          {(failed.length > 0 || wrong.length > 0) && (
            <section className="failed" aria-labelledby="failed">
              <h2 id="failed">{failed.length + wrong.length} could not be read</h2>
              <ul>
                {wrong.map((w, i) => <li key={i}><b>{w.name}</b><p>{w.why}</p></li>)}
                {failed.map((d) => <li key={d.id}><b>{d.name}</b><p>{d.why}</p><button type="button" className="linkish" aria-label={`Read ${d.name} again`} onClick={() => again(d.id)}>Read it again</button></li>)}
              </ul>
              {wrong.length > 0 && <button type="button" className="linkish" onClick={() => setWrong([])}>Hide the {wrong.length === 1 ? 'file' : `${wrong.length} files`} that {wrong.length === 1 ? 'was' : 'were'} turned away</button>}
            </section>
          )}
          {list && !list.length && !adds && <div className="none"><h2>No projects yet</h2><p>You see a project here once someone who runs it adds you.</p></div>}
          {list && !list.length && adds && <div className="none"><h2>No buildings yet</h2><p>Add a drawing set and its building appears here, with every correction you make kept as a version you can go back to.</p></div>}
          {words && !shown.length && <p className="hint">No project or drawing is called that.</p>}
          {shown.map((p) => (
            <div key={p.id} className="project" role="group" aria-label={p.name}>{/* not a section: two projects may have the same name, and the landmarks of a page may not */}
              <Name p={p} onChange={look} />
              {p.people && <People p={p} onChange={look} onError={setErr} />}
              <ul>{p.drawings.map((d) => <Row key={d.id} d={d} role={p.role} others={list!.filter((x) => x.id !== p.id && x.role !== 'view')} onChange={look} onError={setErr} />)}</ul>
            </div>
          ))}
        </section>
        {adds && <aside className="rail" aria-label="Add drawings"><div className="block"><h2>Add drawings<span>{adding.here ? 'no AI' : 'read by AI'}</span></h2><AddDrawings {...adding} /></div></aside>}
      </main>
    </div>
  );
}
