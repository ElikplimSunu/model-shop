// Reads the app's .ifc files with a second program, web-ifc, which shares nothing with the library that writes them (tools/check_ifc.py uses that one).
//
//     node tools/read_ifc.mjs
//
// The app's samples and the demo clinic, as IFC2X3 and as IFC4: web-ifc must read each without a complaint, find every wall, door, window and room, make each
// storey's walls the size the numbers say, and find the same amount of wall, floor and glass in both kinds of file. Needs pnpm install and uv. Free, no network after that.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as WebIFC from 'web-ifc';
import { extents, SAMPLES } from '../lib/building.ts';
import { forIfc, KINDS } from '../lib/ifc.ts';

const run = promisify(execFile), root = path.join(import.meta.dirname, '..'), said = [];
const api = new WebIFC.IfcAPI();
for (const k of ['log', 'warn', 'error', 'info']) { const own = console[k]; console[k] = (...a) => (String(a[0]).startsWith('[WEB-IFC]') ? said.push(a.join(' ')) : own(...a)); }
await api.Init();

/** What web-ifc makes of a file: how many of each kind it can show, how much of each there is in m³, and the box round the storeys' walls and slabs. */
function look(bytes) {
  const m = api.OpenModel(bytes), seen = {}, volume = {}, box = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  api.StreamAllMeshes(m, (mesh) => {
    const line = api.GetLine(m, mesh.expressID), kind = api.GetNameFromTypeCode(line.type).replace('StandardCase', '').replace('IfcFurnishingElement', 'IfcFurniture').replace('IfcFlowTerminal', 'IfcSanitaryTerminal').replace('IfcGeographicElement', 'IfcSite'); // the newer kind has names of its own for some parts
    seen[kind] = (seen[kind] ?? 0) + 1;
    for (let i = 0; i < mesh.geometries.size(); i++) {
      const part = mesh.geometries.get(i), g = api.GetGeometry(m, part.geometryExpressID), T = part.flatTransformation;
      const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize()), at = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize()), P = [];
      for (let k = 0; k < v.length; k += 6) P.push([0, 1, 2].map((r) => T[r] * v[k] + T[4 + r] * v[k + 1] + T[8 + r] * v[k + 2] + T[12 + r]));
      if (kind === 'IfcWall' && /^(Ex|In)terior/.test(line.Name.value)) for (const p of P) p.forEach((c, r) => { box[0][r] = Math.min(box[0][r], c); box[1][r] = Math.max(box[1][r], c); });
      let sum = 0;
      for (let k = 0; k < at.length; k += 3) { const [a, b, c] = [P[at[k]], P[at[k + 1]], P[at[k + 2]]]; sum += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
      volume[kind] = (volume[kind] ?? 0) + Math.abs(sum);
    }
  });
  const rooms = api.GetLineIDsWithType(m, WebIFC.IFCSPACE).size(), schema = api.GetModelSchema(m);
  api.CloseModel(m);
  return { seen, volume, size: box[1].map((c, i) => c - box[0][i]), rooms, schema };
}

const dir = await mkdtemp(path.join(os.tmpdir(), 'model-shop-read-'));
try {
  const buildings = [...SAMPLES, JSON.parse(await readFile(path.join(root, 'public/samples/clinic.json'), 'utf8'))];
  const files = await Promise.all(buildings.map(async (b, i) => {
    const given = forIfc(b, [], null), json = path.join(dir, `${i}.json`);
    await writeFile(json, JSON.stringify(given));
    return [given, await Promise.all(Object.keys(KINDS).map(async (kind) => { const out = path.join(dir, `${i}-${kind}.ifc`); await run(process.env.UV_BIN ?? 'uv', ['run', '--quiet', path.join(root, 'tools/to_ifc.py'), json, out, kind]); return [kind, out]; }))];
  }));
  for (const [b, kinds] of files) {
    const got = [];
    for (const [kind, file] of kinds) {
      said.length = 0;
      const r = look(await readFile(file)), openings = b.levels.flatMap((l) => l.openings ?? []), doors = openings.filter((o) => o.kind === 'door' || o.sill === undefined).length;
      assert.deepEqual(said, [], `${kind} ${b.name}`);
      assert.equal(r.schema, kind);
      assert.deepEqual([r.seen.IfcDoor, r.seen.IfcWindow, r.rooms], [doors, openings.length - doors, b.levels.reduce((n, l) => n + l.spaces.length, 0)], `${kind} ${b.name}`);
      const { width, depth } = extents(b), tall = b.levels.reduce((h, l) => h + l.height, 0) + (b.slab ?? 0.2) * (b.levels.length - 1); // web-ifc's y is up; a wall ends at the middle of the wall it meets
      assert.ok(Math.abs(r.size[1] - tall) < 1e-3 && r.size[0] <= width + 0.02 && r.size[0] > width - 0.3 && r.size[2] <= depth + 0.02 && r.size[2] > depth - 0.3, `${kind} ${b.name}: ${r.size} is not ${[width, tall, depth]}`);
      got.push(r);
    }
    const [two, four] = got;
    assert.deepEqual(two.seen, four.seen, b.name);
    for (const k of Object.keys(two.volume)) assert.ok(Math.abs(two.volume[k] - four.volume[k]) <= 2e-3 * two.volume[k], `${b.name}: ${k} ${two.volume[k]} and ${four.volume[k]} m³`);
    console.log(`ok  ${b.name}: ${four.seen.IfcWall} walls of ${four.volume.IfcWall.toFixed(2)} m³ with ${four.seen.IfcDoor} doors and ${four.seen.IfcWindow} windows, the same in both kinds of file`);
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
