// A named person accepting a reading, and the one-page report that goes with it.
import { wallsOf, type Building, type Level, type Mark } from './building.ts';
import { assumedOn, ends, nameOf, toCheck, why } from './edit.ts';
import { doubtOf } from './outlines.ts';
import { roomsOf } from './rooms.ts';

export type Accepted = { by: string; on: string; app: string; version: string };

/** A short name for exactly these numbers: change anything and it is another one. It tells versions apart; it is no signature. */
export function versionOf(b: Building): string {
  const text = JSON.stringify({ ...b, accepted: undefined, checked: undefined });
  let [p, q] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    p = Math.imul(p ^ c, 2654435761); q = Math.imul(q ^ c, 1597334677);
  }
  p = Math.imul(p ^ (p >>> 16), 2246822507) ^ Math.imul(q ^ (q >>> 13), 3266489909);
  q = Math.imul(q ^ (q >>> 16), 2246822507) ^ Math.imul(p ^ (p >>> 13), 3266489909);
  return [q, p].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('').slice(0, 12);
}
export const accept = (b: Building, by: string, app: string, day = new Date()): Building => {
  const { accepted: _, ...rest } = b; // eslint-disable-line @typescript-eslint/no-unused-vars -- an earlier acceptance makes way
  return { ...rest, accepted: { by: by.trim().slice(0, 120), on: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`, app, version: versionOf(b) } };
};
/** Who accepted these very numbers; null when nobody did, or when they have changed since. */
export const standing = (b: Building) => (b.accepted && b.accepted.version === versionOf(b) ? b.accepted : null);

type Row = { what: string; all: number; checked: number; you: number; sure: number; open: number; tag: number };
const HOW = (m?: Partial<Mark>): keyof Omit<Row, 'what' | 'all'> | null => !m?.from ? null : m.from === 'you' ? 'you' : m.checked ? 'checked' : !m.sure ? 'open' : m.from === 'tag' ? 'tag' : 'sure';
/** How each floor's parts were found, counted. */
export function tally(lv: Level): Row[] {
  const walls = wallsOf(lv), openings = lv.openings ?? [];
  const row = (what: string, marks: (Partial<Mark> | undefined)[]): Row => {
    const r = { what, all: marks.length, checked: 0, you: 0, sure: 0, open: 0, tag: 0 };
    marks.forEach((m) => { const k = HOW(m); if (k) r[k]++; });
    return r;
  };
  return [row('Walls', walls.map((w) => w.mark)), row('Doors', openings.filter((o) => o.kind !== 'window')), row('Windows', openings.filter((o) => o.kind === 'window'))];
}

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const day = (iso: string) => { const d = new Date(`${iso}T12:00:00`); return Number.isNaN(+d) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); };

/** The report, as a page of its own that prints on one sheet for a few floors. It gives counts, and no accuracy: that was not measured for this drawing. */
export function report(b: Building): string {
  const ok = standing(b), s = b.source, rows = b.levels.map(tally), sum = (k: keyof Row) => rows.flat().reduce((n, r) => n + (r[k] as number), 0), doubts = b.levels.flatMap((lv, i) => toCheck(lv, i).map((p) => ({ lv, p }))), open = doubts.length;
  const cell = (n: number) => `<td>${n || '–'}</td>`;
  const table = b.levels.map((lv, i) => rows[i].map((r, j) => `<tr>${j ? '' : `<th rowspan="3" scope="rowgroup">${esc(lv.name)}${lv.sheet ? `<small>page ${esc(lv.sheet.page)}${lv.sheet.name ? `, sheet ${esc(lv.sheet.name)}` : ''}</small>` : ''}</th>`}<th scope="row">${r.what}</th>${[r.all, r.sure, r.tag, r.checked, r.you, r.open].map(cell).join('')}</tr>`).join('')).join('');
  const list = doubts.slice(0, 12).map(({ lv, p }) => { const { from, to } = ends(lv, p); return `<li>${esc(lv.name)}: ${esc(nameOf(lv, p).replace(/^./, (c) => c.toLowerCase()))}, ${Math.hypot(to[0] - from[0], to[1] - from[1]).toFixed(2)} m. ${esc(why(lv, p))}</li>`; }).join('');
  const heights = b.levels.map((lv) => [lv.name, assumedOn(lv)]).filter(([, t]) => t).map(([name, t]) => `<li>${esc(name)}: ${esc(t.replace(/^./, (c) => c.toLowerCase()))}</li>`).join('');
  const rooms = b.levels.map((lv) => { const list = roomsOf(b, lv); return `<tr><th scope="row">${esc(lv.name)}</th><td>${list.length}</td><td>${list.reduce((n, r) => n + r.area, 0).toFixed(1)} m²</td><td>${list.filter((r) => doubtOf(b, lv, r)).length || '–'}</td></tr>`; }).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(b.name)}: how it was read</title><style>
@page{margin:16mm}body{max-width:176mm;margin:32px auto;padding:0 20px;font:14px/1.5 Archivo,"Helvetica Neue",Arial,sans-serif;color:#161817;background:#fff}
h1{margin:0;font-size:26px;line-height:1.2;letter-spacing:-.01em}h2{margin:26px 0 6px;font-size:16px}p{margin:6px 0}dl{display:grid;grid-template-columns:auto 1fr;gap:2px 18px;margin:14px 0}dt{color:#5b6360}dd{margin:0;overflow-wrap:anywhere}
.verdict{margin:18px 0;padding:12px 16px;border:1.5px solid #161817}.verdict b{font-size:17px}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{padding:4px 8px 4px 0;border-bottom:1px solid #d5dad7;text-align:right;vertical-align:top;font-weight:400}
thead th:nth-child(n+3),.rooms th:nth-child(n+2){text-align:right}thead th{color:#5b6360;font-size:12.5px;vertical-align:bottom}th[scope=row],th[scope=rowgroup],th:first-child,thead th:nth-child(2){text-align:left}th[scope=rowgroup]{font-weight:600}ul{margin:6px 0;padding-left:18px}small{display:block;font-weight:400;color:#5b6360}</style>
<h1>${esc(b.name)}</h1><p>How this building was read from its drawing, and what was checked.</p>
<div class="verdict">${ok ? `<b>Accepted by ${esc(ok.by)}, ${esc(day(ok.on))}</b><p>For version ${esc(ok.version)} only. Any later change to the building withdraws it.</p>`
    : b.accepted ? `<b>Not accepted as it is now</b><p>${esc(b.accepted.by)} accepted version ${esc(b.accepted.version)} on ${esc(day(b.accepted.on))}. The building has changed since.</p>`
    : '<b>Not accepted by anyone yet</b><p>Use it as a draft.</p>'}</div>
<dl><dt>Version</dt><dd>${esc(versionOf(b))}</dd>${s ? `<dt>Read</dt><dd>${esc(day(s.read))}, by Model Shop ${esc(s.app)}, ${s.ai ? 'with an AI model, and from the drawing\'s own lines' : 'from the drawing\'s own lines, with no AI'}</dd><dt>Drawing file</dt><dd>SHA-256 ${esc(s.file)}</dd>` : ''}</dl>
<h2>How each part was found</h2><table><thead><tr><th scope="col">Floor</th><th scope="col"></th><th scope="col">All</th><th scope="col">Read, with a second sign</th><th scope="col">Placed from a tag</th><th scope="col">Checked by a person</th><th scope="col">Drawn by a person</th><th scope="col">Still in doubt</th></tr></thead><tbody>${table}</tbody></table>
<p>${sum('checked') + sum('you')} of ${sum('all')} parts were looked at or drawn by a person. ${open ? `${open} ${open === 1 ? 'is' : 'are'} still in doubt.` : 'None is still marked in doubt.'}</p>${open ? `<ul>${list}${open > 12 ? `<li>and ${open - 12} more, listed in the app</li>` : ''}</ul>` : ''}
${heights && `<h2>Heights that were assumed</h2><ul>${heights}</ul>`}
<h2>Rooms</h2><table class="rooms"><thead><tr><th scope="col">Floor</th><th scope="col">Rooms</th><th scope="col">Area inside the walls</th><th scope="col">To check</th></tr></thead><tbody>${rooms}</tbody></table>
<h2>How accurate is it?</h2><p>That was not measured for this drawing, so no figure is given. A second sign in the drawing (hatching, a door's swing, a tag) makes a part more likely to be right, and is no proof. Something missed by the reader is not counted here: only a look at the drawing finds it. Parts a person deleted are not counted either.</p></html>`;
}
