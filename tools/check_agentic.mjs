// The Open Agentic Web Challenge's own check of a site, on our static copy as GitHub Pages serves it:
//   pnpm build:static && node tools/check_agentic.mjs
// It reads the published files and then uses the page as a visitor would, in Chrome, with a script in place of a model.
// Their repository is fetched at one fixed commit, so that a change of theirs never turns our checks red by itself.
// CHROME=/path/to/chrome picks the browser. It must be able to start with its sandbox on, so not as root.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const THEIRS = 'https://github.com/cognizant-ai-labs/agentic-web', AT = 'e6dff3da8360aa374c775ca04c8e79b584e14475'; // 31 December 2026
const OUT = path.join(import.meta.dirname, '..', 'out'), BASE = '/model-shop/';
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', wasm: 'application/wasm', jpg: 'image/jpeg', png: 'image/png' };
if (!existsSync(OUT)) { console.error('There is no out/ yet: run pnpm build:static first.'); process.exit(2); }

const repo = path.join(tmpdir(), `agentic-web-${AT.slice(0, 12)}`);
if (!existsSync(path.join(repo, '.git'))) execFileSync('git', ['init', '-q', repo]);
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
if (!existsSync(path.join(repo, 'conformance'))) { git('fetch', '-q', '--depth', '1', THEIRS, AT); git('checkout', '-q', 'FETCH_HEAD'); }

const server = createServer((q, r) => {
  const at = decodeURIComponent(new URL(q.url, 'http://here').pathname), file = path.join(OUT, at.slice(BASE.length), at.endsWith('/') ? 'index.html' : '');
  const there = at.startsWith(BASE) && file.startsWith(OUT) && existsSync(file) && statSync(file).isFile();
  r.writeHead(there ? 200 : 404, { 'Access-Control-Allow-Origin': '*', 'Content-Type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream' }).end(there ? readFileSync(file) : '');
}).listen(0, '127.0.0.1', () => {
  const site = `http://127.0.0.1:${server.address().port}${BASE}`;
  spawn(process.execPath, [path.join(repo, 'conformance/check_site.mjs'), site, '--local-site', '--scripted-only', ...process.argv.slice(2)], { stdio: 'inherit' })
    .on('exit', (code) => process.exit(code ?? 1));
});
