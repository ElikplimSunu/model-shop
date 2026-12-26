'use client';

import { useId, useState } from 'react';
import type { Building } from '@/lib/building';
import { cobie } from '@/lib/cobie';
import { PARTS, roomNames, startCodes, SYSTEMS, titleOf, type Codes, type PartKind, type System } from '@/lib/codes';
import type { Extra } from '@/lib/ifc';
import { BASE, STATIC } from '@/lib/site';
import { workbook } from '@/lib/xlsx';

type Need = { says: string; failed: number; first: { class: string; name: string; id: string | null; why: string }[] };
type Checked = { title: string; version: string; specs: { name: string; about: string | null; result: 'met' | 'not met' | 'other version'; applies: number; note?: string; needs: Need[] }[] };
const WORD = { met: 'met', 'not met': 'not met', 'other version': 'not checked' };

/** What a large owner asks for with the model: a classification code on every part, COBie tables, and a check against their own IDS file. */
export default function Handover({ b, codes, setCodes, without }: { b: Building; codes: Codes | null; setCodes: (c: Codes | null) => void; without: Extra[] }) {
  const [by, setBy] = useState('');
  const [checked, setChecked] = useState<{ file: string; of: string; r: Checked } | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const list = useId(), sys = codes && SYSTEMS[codes.system], names = codes ? roomNames(b) : [];
  const own = 'Not in our short list'; // it may well be right
  const asked = JSON.stringify([b, codes, without]); // a check speaks for these numbers and codes only

  const check = async (file: File) => {
    setBusy(true); setErr(''); setChecked(null);
    try {
      if (file.size > 2e6) throw new Error('This file is over 2 MB, far more than an IDS file needs.');
      const res = await fetch(`/api/check-ids?without=${without.join()}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ building: b, codes, ids: await file.text() }) });
      const r = await res.json().catch(() => null) as Checked & { error?: string } | null;
      if (!res.ok || !r) throw new Error(r?.error ?? `The check answered ${res.status}.`);
      setChecked({ file: file.name, of: asked, r });
    } catch (e) { setErr(e instanceof Error ? e.message : 'The check did not run.'); }
    setBusy(false);
  };
  const save = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([workbook(cobie(b, codes, by, new Date()))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `${b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'building'}-cobie.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const specs = checked?.r.specs ?? [], unmet = specs.filter((s) => s.result === 'not met').length, skipped = specs.filter((s) => s.result === 'other version').length;

  return (
    <details className="about handover">
      <summary>Codes and handover</summary>
      <label className="field">Codes from
        <select value={codes?.system ?? ''} onChange={(e) => setCodes(e.target.value ? startCodes(e.target.value as System) : null)}>
          <option value="">None</option>
          {(Object.keys(SYSTEMS) as System[]).map((s) => <option key={s} value={s}>{SYSTEMS[s].name}</option>)}
        </select>
      </label>
      {!codes || !sys ? <p>Some owners want a standard code on every wall, door, window, slab and room. Pick their system to add them to the {STATIC ? 'COBie tables' : '.ifc file and the COBie tables'}.</p> : <>
        <p>{STATIC ? 'They go into the COBie tables.' : 'They go on each part in the .ifc file, and into the COBie tables.'} {codes.system === 'uniclass' ? 'We filled in the usual codes, but not for rooms. Your client\'s own list decides, so check them against it, or on' : 'Type the codes from your client\'s own list, or from'} <a href={sys.url} target="_blank" rel="noreferrer">the {sys.name} site</a>. Leave one empty for no code.</p>
        <datalist id={list}>{sys.rooms.map((c) => <option key={c} value={c}>{sys.titles[c]}</option>)}</datalist>
        <div className="codes">
          {(Object.keys(PARTS) as PartKind[]).map((k) => (
            <label key={k}><span>{PARTS[k]}</span>
              <input aria-label={`Code for ${PARTS[k].toLowerCase()}`} value={codes[k]} list={k === 'room' ? list : undefined} spellCheck={false} maxLength={60} placeholder="No code" onChange={(e) => setCodes({ ...codes, [k]: e.target.value })} />
              {codes[k] && sys.rooms.length > 0 && <small>{titleOf(codes, codes[k].trim()) ?? own}</small>}
            </label>
          ))}
        </div>
        {names.length > 0 && (
          <details>
            <summary>A code by room name</summary>
            <p>It comes before the code for all rooms.</p>
            <div className="codes">
              {names.map((n) => (
                <label key={n}><span>{n}</span>
                  <input aria-label={`Code for ${n}`} value={codes.rooms[n] ?? ''} list={list} spellCheck={false} maxLength={60} placeholder={codes.room || 'No code'} onChange={(e) => setCodes({ ...codes, rooms: { ...codes.rooms, [n]: e.target.value } })} />
                  {codes.rooms[n] && sys.rooms.length > 0 && <small>{titleOf(codes, codes.rooms[n].trim()) ?? own}</small>}
                </label>
              ))}
            </div>
          </details>
        )}
      </>}

      <h3>COBie tables</h3>
      <p>Floors, rooms, door and window types, and every door and window, in the sheets COBie 2.4 lays down. What a drawing does not say, such as the maker or the warranty, is marked n/a for others to fill in.</p>
      <div className="codes"><label><span>Your email</span><input type="email" aria-label="Your email, for the COBie tables" value={by} onChange={(e) => setBy(e.target.value)} placeholder="n/a" autoComplete="email" maxLength={200} /><small>COBie names who made each row. It goes into the file only.</small></label></div>
      <button type="button" className="second" onClick={save}>Download the COBie tables</button>

      {!STATIC && <>
        <h3>A buyer&apos;s own requirements</h3>
        <p>An IDS file lists what a buyer wants in the .ifc file. Choose one to see what this building&apos;s file meets. The check runs on this computer. No file yet? Try <a href={`${BASE}/samples/codes.ids`} download>our example</a>, which asks for Uniclass codes.</p>
        <label className="second pick" data-busy={busy || undefined}>{busy ? 'Checking…' : 'Choose an IDS file'}
          <input type="file" accept=".ids,.xml,application/xml,text/xml" className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) check(f); e.target.value = ''; }} />
        </label>
        {err && <div className="err" role="alert"><p>{err}</p></div>}
        {checked && (
          <div role="status" className="wanted">
            <p><b>{unmet ? `${unmet} of ${specs.length} ${specs.length === 1 ? 'requirement' : 'requirements'} ${unmet === 1 ? 'is' : 'are'} not met.` : skipped === specs.length ? 'Nothing was checked.' : skipped ? `All that could be checked are met. ${skipped} of ${specs.length} could not be.` : specs.length === 1 ? 'The requirement is met.' : `All ${specs.length} requirements are met.`}</b> {checked.r.title}, from {checked.file}.</p>
            {checked.of !== asked && <p><mark>Out of date</mark> The building, its codes or what goes into the file have changed since. Check again.</p>}
            <ul>
              {specs.map((s, i) => (
                <li key={i} data-result={s.result}>
                  <span>{s.name}</span><span>{WORD[s.result]}</span>
                  <small>{s.note ?? `${s.applies} checked.`}</small>
                  {s.needs.filter((n) => n.failed).map((n, j) => (
                    <details key={j}><summary>{n.failed} without it</summary>
                      <p>{n.says}</p>
                      <ul>{n.first.map((x, k) => <li key={k}>{x.name}: {x.why.replace(/^The entity/, 'it')}</li>)}</ul>
                      {n.failed > n.first.length && <p>And {n.failed - n.first.length} more.</p>}
                    </details>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        )}
      </>}
    </details>
  );
}
