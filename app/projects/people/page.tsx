'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAccount } from '../../account';
import { atLeast, ROLES, type Role } from '@/lib/roles';
import { stamp } from '@/lib/when';

type Person = { id: string; name: string; role: Role | 'none'; seen?: number; fixed: boolean; dollars: number | null; spent: number };
const API = '/api/auth/people';

/** Everyone who may use this app, for its administrators. */
export default function People() {
  const account = useAccount(), [all, setAll] = useState<Person[] | null>(null), [err, setErr] = useState(''), [sure, setSure] = useState('');
  const local = account ? !account.signIn : null;
  useEffect(() => {
    if (local !== false) return;
    fetch(API, { cache: 'no-store' }).then(async (r) => { const d = await r.json(); if (r.ok) setAll(d.people); else setErr(d.error); }).catch(() => setErr('The app did not answer.'));
  }, [local]);
  const give = async (person: string, role: Person['role'] | 'removed') => {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person, role }) }).catch(() => null), d = await r?.json().catch(() => null);
    setErr(r?.ok ? '' : d?.error ?? 'The app did not answer.'); setSure('');
    if (r?.ok) setAll(d.people);
    return !!r?.ok;
  };
  const limit = async (p: Person, field: HTMLInputElement) => {
    const said = field.value.trim(), dollars = said === '' ? null : Number(said);
    if (dollars === p.dollars) return;
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person: p.id, dollars }) }).catch(() => null), d = await r?.json().catch(() => null);
    setErr(r?.ok ? '' : d?.error ?? 'The app did not answer.');
    if (r?.ok) setAll(d.people); else field.value = String(p.dollars ?? '');
  };
  return (
    <main className="kept alone">
      <p className="back"><Link href="/projects">Projects</Link></p>
      <header><h1>People and roles</h1></header>
      {err && <div className="err" role="alert"><p>{err}</p></div>}
      {local && <p className="hint">Nobody signs in to this copy of the app, so whoever is at this computer may do everything. The README says how to turn on sign-in with your organization&apos;s accounts.</p>}
      {all && (
        <>
          <dl className="roles">
            <dt>View</dt><dd>sees the projects they are added to</dd>
            <dt>Edit</dt><dd>may also send in drawings, and spend on AI and the GPU</dd>
            <dt>Admin</dt><dd>may do everything in every project, sees the history and gives roles</dd>
          </dl>
          <p className="hint">A limit is the most someone may spend on AI and the GPU in 30 days. Leave it empty for no limit. Reading with no AI is free.</p>
          <ul className="people">
            {all.map((p) => (
              <li key={p.id}>
                <span><b>{p.name}</b><small>{p.name !== p.id && `${p.id}, `}{p.seen ? `last signed in ${stamp(p.seen)}` : 'has not signed in yet'}</small></span>
                {p.fixed ? <span className="given">Admin, by the app&apos;s settings</span> : (
                  <>
                    <span className="field"><select aria-label={`Role of ${p.name}`} value={p.role} onChange={(e) => give(p.id, e.target.value as Person['role'])}>
                      <option value="none">No access</option>{(Object.keys(ROLES) as Role[]).map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
                    </select></span>
                    <button type="button" className="linkish" aria-label={sure === p.id ? `Remove ${p.name} from every project` : `Remove ${p.name}`} onClick={() => (sure === p.id ? give(p.id, 'removed') : setSure(p.id))}>{sure === p.id ? 'Remove from every project' : 'Remove'}</button>
                  </>
                )}
                {(atLeast(p.role, 'edit') || p.spent > 0) && (
                  <span className="limit">
                    <label>Limit $ <input key={p.dollars ?? ''} type="number" min={0} max={100000} step="any" inputMode="decimal" placeholder="none" defaultValue={p.dollars ?? ''} aria-label={`Spending limit of ${p.name} in dollars`} onBlur={(e) => limit(p, e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
                    <span>${p.spent.toFixed(2)} spent in 30 days</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <form className="adding" onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget, d = new FormData(f); if (await give(String(d.get('person')), d.get('role') as Role)) f.reset(); }}>
            <h2>Give someone a role before they first sign in</h2>
            <input type="email" name="person" required aria-label="Their email address" placeholder="Their email address" maxLength={200} />
            <span className="field"><select name="role" aria-label="Their role" defaultValue="edit">{(Object.keys(ROLES) as Role[]).map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}</select></span>
            <button type="submit">Add</button>
          </form>
        </>
      )}
    </main>
  );
}
