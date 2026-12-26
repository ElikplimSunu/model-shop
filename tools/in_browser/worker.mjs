// The drawing reader in a tab of the public copy (app/components/ReadHere.tsx talks to this). build.mjs puts it beside its files.
// Everything it needs is fetched before the drawing is opened, and then it lets go of the network: it works with the internet off.
import { loadPyodide } from './pyodide.mjs';

const get = fetch.bind(self), here = new URL('.', import.meta.url);
const say = (what) => self.postMessage(what);
const TYPES = { wasm: 'application/wasm', json: 'application/json' };
let py, read, list;

/** The files, from the last visit where the browser kept them. */
async function files(group) {
  const kept = await self.caches?.open(`reader-${list.version}`).catch(() => null), all = list[group];
  const total = all.reduce((n, f) => n + f.size, 0), got = {};
  let have = 0;
  await Promise.all(all.map(async ({ name, size }) => {
    const url = new URL(name, here).href, old = await kept?.match(url);
    if (old) { got[name] = new Uint8Array(await old.arrayBuffer()); have += size; say({ fetched: have, total }); return; }
    const r = await get(url);
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const reader = r.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, at); at += value.length; have += value.length;
      say({ fetched: have, total });
    }
    if (at !== size) throw new Error(`${name}: ${at} of ${size} bytes came`);
    got[name] = bytes;
    await kept?.put(url, new Response(bytes)).catch(() => { /* no room: it is fetched again next time */ });
  }));
  return got;
}
const unpack = (got) => { for (const [name, bytes] of Object.entries(got)) if (name.endsWith('.whl')) py.unpackArchive(bytes, 'wheel', { extractDir: list.packages }); };

async function start() {
  if (py) return;
  list = await get(new URL('list.json', here), { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(`list.json: ${r.status}`); return r.json(); });
  for (const k of await self.caches?.keys().catch(() => []) ?? []) if (k.startsWith('reader-') && k !== `reader-${list.version}`) caches.delete(k);
  const got = await files('reader');
  say({ starting: true });
  self.fetch = async (u) => { // Pyodide asks for its own parts by address
    const name = new URL(u.url ?? u, here).pathname.split('/').at(-1);
    if (!got[name]) throw new TypeError(`${name} is not among the reader's files`);
    return new Response(got[name], { headers: { 'Content-Type': TYPES[name.split('.').at(-1)] ?? 'application/octet-stream' } });
  };
  const p = await loadPyodide({ indexURL: here.href });
  py = p; unpack(got);
  py.FS.mkdirTree('/app/tools');
  for (const [name, text] of Object.entries(JSON.parse(new TextDecoder().decode(got['code.json'])))) py.FS.writeFile(`/app/${name}`, text);
  py.runPython(`import sys; sys.path.insert(0, '/app/tools'); import start`);
  read = py.pyimport('start');
  for (const way of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'importScripts']) self[way] = undefined;
}

let dxf = false;
self.onmessage = async ({ data: { file, kind } }) => {
  try {
    await start();
    if (kind === 'dxf' && !dxf) { unpack(await files('dxf')); dxf = true; }
  } catch (e) { say({ failed: 'start', why: String(e?.message ?? e).slice(0, 300) }); return; }
  if (!file) { say({ ready: true }); return; }
  try {
    say({ reading: true });
    const job = '/job';
    py.FS.mkdirTree(job);
    py.FS.chdir(job);
    py.FS.writeFile(`${job}/input.${kind}`, new Uint8Array(await file.arrayBuffer()));
    const { status, building } = JSON.parse(read.read(job, (s) => say({ status: JSON.parse(s) })));
    const sheets = Object.fromEntries((building?.levels ?? []).flatMap((lv) => (lv.sheet ? [[lv.sheet.picture, new Blob([py.FS.readFile(`${job}/sheet-${lv.sheet.picture}.jpg`)], { type: 'image/jpeg' })]] : [])));
    py.FS.chdir('/');
    read.forget(job);
    say({ done: true, status, building, sheets });
  } catch (e) { say({ failed: 'read', why: String(e?.message ?? e).slice(0, 300) }); } // what is left of Python is not to be used again
};
