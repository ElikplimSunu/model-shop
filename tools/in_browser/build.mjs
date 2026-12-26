// Puts the drawing reader for the browser beside the static copy:  node tools/in_browser/build.mjs   (pnpm run build:static does)
// Our own tools as they are, and Python and its packages as their makers built them for the browser. Each of those is fetched once,
// from the address in files.json, and used only when its SHA-256 is the one written there. The site then serves all of it itself.
//   node tools/in_browser/build.mjs --pin    writes files.json again, after its versions were changed
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '../..'), OUT = path.join(ROOT, 'out/reader'), KEPT = path.join(ROOT, 'node_modules/.cache/reader');
const pins = JSON.parse(readFileSync(path.join(HERE, 'files.json'), 'utf8')), PIN = process.argv.includes('--pin');
const sum = (b) => createHash('sha256').update(b).digest('hex');
const nameOf = (url) => decodeURIComponent(url.split('/').at(-1));

async function bytesOf(f) {
  const kept = path.join(KEPT, f.sha256 ?? '-');
  if (!PIN && existsSync(kept)) { const b = readFileSync(kept); if (sum(b) === f.sha256) return b; }
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(f.url);
      if (!r.ok) throw new Error(`${r.status}`);
      const b = Buffer.from(await r.arrayBuffer());
      if (PIN) f.sha256 = sum(b);
      if (sum(b) !== f.sha256) throw new Error('its SHA-256 is not the one in files.json');
      mkdirSync(KEPT, { recursive: true });
      const part = path.join(KEPT, `${f.sha256}.${process.pid}`);
      writeFileSync(part, b); renameSync(part, path.join(KEPT, f.sha256));
      return b;
    } catch (e) {
      if (i === 3) throw new Error(`${f.url}: ${e.message}`);
      await new Promise((ok) => setTimeout(ok, 2000 * i));
    }
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const list = { packages: pins.packages };
for (const group of ['reader', 'dxf']) {
  const all = await Promise.all(pins[group].map(async (f) => ({ name: nameOf(f.url), bytes: await bytesOf(f) })));
  if (group === 'reader') {
    const tools = readdirSync(path.join(ROOT, 'tools')).filter((f) => /^(read_drawing|read_lines|pdf_walls|scale|levels|schedules|curves|see_text|dxf_sheets)\.py$/.test(f));
    const code = Object.fromEntries([...tools.map((f) => [`tools/${f}`, path.join(ROOT, 'tools', f)]), ['tools/start.py', path.join(HERE, 'start.py')]].map(([to, f]) => [to, readFileSync(f, 'utf8')]));
    code['package.json'] = JSON.stringify({ version: JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version });
    all.push({ name: 'code.json', bytes: Buffer.from(JSON.stringify(code)) });
  }
  for (const { name, bytes } of all) writeFileSync(path.join(OUT, name), bytes);
  // the .mjs files are loaded by the browser itself, as programs
  list[group] = all.filter(({ name }) => !name.endsWith('.mjs')).map(({ name, bytes }) => ({ name, size: bytes.length, sha256: sum(bytes) }));
}
list.version = sum(JSON.stringify(list)).slice(0, 16);
writeFileSync(path.join(OUT, 'worker.mjs'), readFileSync(path.join(HERE, 'worker.mjs')));
writeFileSync(path.join(OUT, 'list.json'), JSON.stringify(list));
if (PIN) writeFileSync(path.join(HERE, 'files.json'), `${JSON.stringify(pins, null, 1)}\n`);
const mb = (g) => (list[g].reduce((n, f) => n + f.size, 0) / 1e6).toFixed(1);
console.log(`The reader for the browser is in out/reader: ${mb('reader')} MB, and ${mb('dxf')} MB more for a DXF`);
