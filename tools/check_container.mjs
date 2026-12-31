// Checks the container (Dockerfile) with its network shut off, from inside it:
//   docker run -d --rm --name shop --network none model-shop
//   docker exec -i shop node --input-type=module < tools/check_container.mjs
// The app answers, a drawing set is uploaded and read, the building comes back as an .ifc file, and nothing could have been fetched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const APP = 'http://127.0.0.1:3000', wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const get = (path, init) => fetch(APP + path, { redirect: 'manual', ...init });
for (let i = 0; ; i++) { try { await get('/how-it-works'); break; } catch (e) { if (i > 60) throw e; await wait(500); } }

await assert.rejects(fetch('https://pypi.org'), 'this container has a network: start it with --network none');
assert.ok(process.getuid() !== 0, 'the app runs as root');
const keys = Object.keys(process.env).filter((k) => /ANTHROPIC|MODAL|NVIDIA|HF_|API_KEY|TOKEN|SECRET/.test(k));
assert.deepEqual(keys, []);
console.log('ok  started with no network, no keys and no root rights');

assert.equal((await get('/objects')).headers.get('location'), '/');
const page = await (await get('/')).text();
const links = [...page.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
assert.ok(links.includes('/how-it-works') && links.includes('/projects') && !links.includes('/objects'), links.join(' '));
assert.deepEqual(await (await get('/api/read-drawing')).json(), { readers: [] });
for (const route of ['generate-image', 'generate-model']) assert.equal((await get(`/api/${route}`, { method: 'POST', body: '{}' })).status, 404, `${route} is still there`);
console.log('ok  opens on Buildings, Objects is left out, and no AI is offered');

// what is not free for paid use, or would bind whoever hands this on (LICENCES.md)
const restricted = execFileSync('sh', ['-c', "find / -xdev \\( -iname '*nvdiffra*' -o -iname '*nvdiffre*' -o -iname '*cgal*' -o -iname '*hunyuan*' -o -iname '*gaussian*' -o -name '*_modal.py' \\) 2>/dev/null || true"], { encoding: 'utf8' }).trim();
assert.equal(restricted, '', 'restricted parts are in the image');
assert.ok(readFileSync('/app/LICENCES.md', 'utf8').includes('## Buildings'));
console.log('ok  no restricted part is in it, and the licence list is');

const form = new FormData();
form.append('file', new File([readFileSync('/app/public/samples/clinic-drawing/input.pdf')], 'clinic.pdf', { type: 'application/pdf' }));
form.append('here', '1');
const { id, error } = await (await get('/api/read-drawing', { method: 'POST', body: form })).json();
assert.ok(id, error);
let s = {};
for (let i = 0; i < 240 && !s.done; i++) {
  s = await (await get(`/api/read-drawing?id=${id}`)).json();
  if (s.stage === 'confirm' && !s.asked) { await get(`/api/read-drawing?id=${id}&action=go`, { method: 'POST', body: JSON.stringify({ floors: s.floors.map((_, k) => k) }) }); s.asked = true; }
  await wait(500);
}
assert.ok(s.done && !s.error && s.building, `${s.error}\n${s.log?.join('\n')}`);
const known = JSON.parse(readFileSync('/app/public/samples/clinic-drawing/building.json', 'utf8'));
assert.deepEqual(s.building.levels, known.levels);
const held = readFileSync(`/app/.drawings/${id}/log.txt`, 'utf8').match(/Shut in by (.*)/)?.[1];
console.log(`ok  the demo set is read, the same as in the repository. The reader was held by: ${held ?? 'not said'}`);
assert.ok(held && held !== 'limits only', 'the reader was not shut in');

const ifc = await get('/api/building-ifc', { method: 'POST', body: JSON.stringify(s.building) });
assert.equal(ifc.status, 200, ifc.status === 200 ? '' : await ifc.text());
assert.match(await ifc.text(), /^ISO-10303-21;[^]*IFCSPACE\(/);
const wanted = await get('/api/check-ids', { method: 'POST', body: JSON.stringify({ building: s.building, codes: null, ids: readFileSync('/app/public/samples/codes.ids', 'utf8') }) });
assert.deepEqual((await wanted.json()).specs?.map((r) => r.result), Array(6).fill('not met')); // it has no codes
const key = execFileSync('node', ['tools/keys.mjs', 'add', 'check'], { encoding: 'utf8', stdio: 'pipe', cwd: '/app' }).trim();
assert.equal((await get('/api/v1/drawings', { headers: { Authorization: `Bearer ${key}` } })).status, 200);
assert.equal((await get('/api/v1/drawings')).status, 401);
assert.equal((await get(`/api/read-drawing?id=${id}`, { method: 'DELETE' })).status, 200);
console.log('ok  its .ifc file is written and checked against an IDS file, an access key lets another program in, and the drawing is deleted again');
