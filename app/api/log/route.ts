import { existsSync } from 'node:fs';
import { at, ID, nameOf } from '@/lib/drawings';
import { own } from '@/lib/guard';
import { csv, lines, note } from '@/lib/log';
import { may, projectOf, versionsOf } from '@/lib/projects';

// The log of who did what: lib/log.ts. For administrators.
// GET                  { lines, broken, total }: the newest 500, with the names the drawings have now (those are not in the log itself)
// GET  ?as=csv         all of it, for a spreadsheet, or ?as=jsonl as it is kept
// POST { drawing, file }   the page made a file of this building in the browser, and the person has it now
export const dynamic = 'force-dynamic';
const FILES = ['glb', 'ifc', 'xlsx', 'gbxml', 'dxf', 'geojson', 'json', 'changes.xlsx', 'cobie.xlsx'];

export const GET = own(async (request: Request) => {
  const as = new URL(request.url).searchParams.get('as'), { all, broken } = lines();
  if (as) {
    const text = as === 'csv' ? csv(all) : all.map((l) => JSON.stringify(l)).join('\n') + '\n';
    return new Response(text, { headers: { 'Content-Type': as === 'csv' ? 'text/csv; charset=utf-8' : 'application/jsonl', 'Content-Disposition': `attachment; filename="model-shop-history.${as === 'csv' ? 'csv' : 'jsonl'}"`, 'Cache-Control': 'no-store' } });
  }
  const shown = all.slice(-500).reverse().map((l) => ({ ...l, name: l.drawing && existsSync(at(l.drawing)) ? nameOf(l.drawing) : undefined }));
  return Response.json({ lines: shown, broken, total: all.length }, { headers: { 'Cache-Control': 'no-store' } });
}, 'admin');

export const POST = own(async (request: Request, me) => {
  const d = await request.json().catch(() => null) as { drawing?: unknown; file?: unknown } | null;
  if (typeof d?.drawing !== 'string' || !ID.test(d.drawing) || !existsSync(at(d.drawing)) || !may(me, d.drawing) || !FILES.includes(String(d.file))) return Response.json({ error: 'Unknown drawing or file.' }, { status: 400 });
  note(me, 'downloaded', { drawing: d.drawing, project: projectOf(d.drawing), version: versionsOf(d.drawing).at(-1)?.n, file: String(d.file) });
  return Response.json({ ok: true });
});
