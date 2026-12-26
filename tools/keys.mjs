// Access keys for other programs (docs/API.md):
//   node tools/keys.mjs add "Site office" [--drawings 50] [--requests 120] [--dollars 0]
//   node tools/keys.mjs list
//   node tools/keys.mjs remove "Site office"
// --drawings: most a day. --requests: most a minute. --dollars: most that AI readings may cost in 30 days; 0 means no AI.
// Only a fingerprint of each key is kept, in .drawings/keys.json, so a key is shown once, when it is made.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.drawings', 'keys.json');
let keys = [];
try { keys = JSON.parse(readFileSync(FILE, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; } // a damaged file is not written over
const save = () => { mkdirSync(path.dirname(FILE), { recursive: true }); writeFileSync(`${FILE}.new`, JSON.stringify(keys, null, 1), { mode: 0o600 }); renameSync(`${FILE}.new`, FILE); };
const stop = (why) => { console.error(why); process.exit(1); };

const [what, name, ...rest] = process.argv.slice(2);
if (what === 'add') {
  if (!name || name.startsWith('--')) stop('Give the key a name: node tools/keys.mjs add "Site office"');
  if (keys.some((k) => k.name === name)) stop(`There is already a key named ${name}.`);
  const limits = { drawings: 50, requests: 120, dollars: 0 };
  for (let i = 0; i < rest.length; i += 2) {
    const which = rest[i].replace(/^--/, ''), n = Number(rest[i + 1]);
    if (!Object.hasOwn(limits, which) || !(n >= 0) || rest[i + 1] === '') stop(`Not a limit: ${rest[i]} ${rest[i + 1] ?? ''}`);
    limits[which] = n;
  }
  const key = `ms_${randomBytes(32).toString('base64url')}`;
  keys.push({ name, hash: createHash('sha256').update(key).digest('hex'), made: new Date().toISOString().slice(0, 10), ...limits });
  save();
  console.log(key); // alone on standard output, so a script can take it
  console.error(`Keep it now: it is not shown again. ${limits.drawings} drawings a day, ${limits.requests} requests a minute, ${limits.dollars ? `AI readings up to $${limits.dollars} in 30 days` : 'no AI readings'}.`);
} else if (what === 'list') {
  for (const k of keys) console.log(`${k.name}: made ${k.made}, ${k.drawings} drawings a day, ${k.requests} requests a minute, $${k.dollars} of AI in 30 days`);
  if (!keys.length) console.log('No keys: other programs cannot use the API.');
} else if (what === 'remove') {
  if (!keys.some((k) => k.name === name)) stop(`There is no key named ${name ?? ''}.`);
  keys = keys.filter((k) => k.name !== name);
  save();
  console.log(`${name} can no longer be used. Its drawings stay until they are deleted on the page.`);
} else stop('node tools/keys.mjs add "name" | list | remove "name"');
