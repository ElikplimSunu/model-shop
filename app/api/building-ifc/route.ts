import { readFile } from 'node:fs/promises';
import { own } from '@/lib/guard';
import { asked, withIfc } from '@/lib/ifc-file';

// A building's numbers to an .ifc file, with tools/to_ifc.py (IfcOpenShell, run by uv). Free, on this Mac.
// POST  ?without=furniture,site  the parts of lib/ifc.ts to leave out
//       &schema=IFC4           the Reference View, for viewers and checks; without it IFC2X3, for Revit
//       body: the building as JSON, or {building, codes, shapes} with classification codes (lib/codes.ts) and the shapes of one's own models (lib/ifc-shape.ts)  ->  the .ifc file, or { error } in plain words
export const dynamic = 'force-dynamic';

export const POST = own(async (req: Request) => {
  const what = await asked(req);
  return what instanceof Response ? what : withIfc(what, async (file, name) => new Response(await readFile(file), {
    headers: { 'Content-Type': 'application/x-step', 'Content-Disposition': `attachment; filename="${name}.ifc"` },
  }));
});
