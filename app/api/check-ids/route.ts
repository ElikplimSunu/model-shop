import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { own } from '@/lib/guard';
import { asked, withIfc } from '@/lib/ifc-file';

// The building's .ifc file against a buyer's own requirements, an IDS file, with tools/check_ids.py (IfcTester). Free, on this Mac.
// POST  ?without=…&schema=…  as for the .ifc file
//       body: {building, codes, ids: the text of the IDS file}  ->  {title, version, specs: [{name, result, applies, needs: [{says, failed, first}]}]}, or { error }
export const dynamic = 'force-dynamic';

export const POST = own(async (req: Request) => {
  const what = await asked(req);
  if (what instanceof Response) return what;
  if (!what.ids.trim()) return Response.json({ error: 'There is no IDS file in this request, or it is empty.' }, { status: 400 });
  return withIfc(what, async (file, _name, run, dir) => {
    await writeFile(path.join(dir, 'wanted.ids'), what.ids);
    const r = JSON.parse(await run('check_ids.py', file, 'wanted.ids', '--json')) as { error?: string };
    return Response.json(r, { status: r.error ? 400 : 200 });
  });
});
