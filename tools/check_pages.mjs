// Every page in a real browser, as a person uses it:  pnpm run build && node tools/check_pages.mjs
// The copy for static hosting:                       pnpm run build:static && node tools/check_pages.mjs static
// One check again, by words from its name: node tools/check_pages.mjs "sample mug"
// In another browser: BROWSER=firefox (or webkit, which is Safari's engine) before the same command.
// Free, and nothing leaves this computer: small servers here stand in for the AI model, the GPU and the picture maker.
// The first time: pnpm exec playwright install chromium (or firefox, or webkit). Pictures of a page that fails go to test-results/.
import axe from 'axe-core';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import * as playwright from 'playwright';
import { floorsOf } from '../lib/edit.ts';
import { stands, takeOut } from '../lib/furnish.ts';
import { free, placeOf, sight, STEP } from '../lib/walk.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), STATIC = process.argv[2] === 'static', ONLY = process.argv[STATIC ? 3 : 2] ?? '', BROWSER = process.env.BROWSER || 'chromium';
const read = (f) => readFileSync(path.join(ROOT, f));
const tmp = mkdtempSync(path.join(tmpdir(), 'pages-')), PDF = path.join(tmp, `page check ${process.pid}.pdf`); // its own name: a person's drawings may be in the same list
const listen = (handler) => new Promise((ok) => { const s = createServer(handler).listen(0, '127.0.0.1', () => ok([s, `http://127.0.0.1:${s.address().port}`])); });
const sent = []; // what the GPU's stand-in was given
const stop = [];
/** A picture in warmer colours, line for line the same: what a painter who keeps to the building sends back. With `squares`, small ones all over it, as no room of ours has. Of a .png as a browser writes it: eight bits a colour, row by row. */
function warmer(png, squares) {
  const parts = [], has = {};
  for (let i = 8; i < png.length;) { const n = png.readUInt32BE(i), t = png.toString('latin1', i + 4, i + 8), d = png.subarray(i + 8, i + 8 + n); if (t === 'IHDR') Object.assign(has, { w: d.readUInt32BE(0), h: d.readUInt32BE(4), k: d[9] === 6 ? 4 : 3 }); if (t === 'IDAT') parts.push(d); i += n + 12; }
  const { w, h, k } = has, raw = inflateSync(Buffer.concat(parts)), row = w * k, out = Buffer.alloc((row + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0, f = raw[y * (row + 1)]; x < row; x++) {
    const o = y * (row + 1) + 1 + x, a = x < k ? 0 : raw[o - k], b = y ? raw[o - row - 1] : 0, c = x < k || !y ? 0 : raw[o - row - 1 - k], g = a + b - c, [p, q, r] = [Math.abs(g - a), Math.abs(g - b), Math.abs(g - c)];
    raw[o] += [0, a, b, (a + b) >> 1, p <= q && p <= r ? a : q <= r ? b : c][f];
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < row; x++) { const o = y * (row + 1) + 1 + x; out[o] = raw[o] * [1, 0.85, 0.6, 1][x % k] - (squares && x % k === 0 && ((y >> 2) + (Math.floor(x / k) >> 2)) % 2 ? 24 : 0); }
  return pngOf(w, h, k, out);
}
function pngOf(w, h, k, rows) {
  const part = (t, d) => { const b = Buffer.alloc(d.length + 12); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, d.length + 8)), d.length + 8); return b; }, head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = k === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('IDAT', deflateSync(rows)), part('IEND', Buffer.alloc(0))]);
}
const painted = []; // what the painter's stand-in was asked
/** It keeps to the building, but for the first try of a room's second picture, and for whoever wants a grey room: then it paints something else altogether. */
const paint = (q, r) => { const body = []; q.on('data', (d) => body.push(d)); q.on('end', async () => {
  const f = await new Response(Buffer.concat(body), { headers: { 'Content-Type': q.headers['content-type'] } }).formData(), one = { prompt: f.get('prompt'), seed: Number(f.get('seed')), size: f.get('size') }, own = Buffer.from(await f.get('image').arrayBuffer());
  painted.push(one);
  const other = one.seed === 8 || /grey room/.test(one.prompt), made = other ? pngOf(64, 64, 3, Buffer.alloc(193 * 64, 0)) : warmer(own, /squared paper/.test(one.prompt));
  setTimeout(() => r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ b64_json: made.toString('base64') }] })), 150);
}); };
process.on('exit', () => { for (const f of stop) f(); rmSync(tmp, { recursive: true, force: true }); });

async function app() {
  if (STATIC) {
    const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf', glb: 'model/gltf-binary', txt: 'text/plain', woff2: 'font/woff2' };
    const [s, at] = await listen((q, r) => { // as GitHub Pages serves it: files under the folder's name, and nothing else
      const p = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.join(ROOT, 'out', p.replace(/^\/model-shop/, ''), p.endsWith('/') ? 'index.html' : '');
      const there = p.startsWith('/model-shop/') && existsSync(f) && statSync(f).isFile();
      r.writeHead(there ? 200 : 404, { 'Content-Type': TYPES[path.extname(f).slice(1)] ?? 'application/octet-stream', 'Access-Control-Allow-Origin': '*' }).end(there ? readFileSync(f) : '');
    });
    stop.push(() => s.close());
    return `${at}/model-shop`;
  }
  const model = spawn('uv', ['run', '--quiet', 'tools/test_models.py', '--serve', PDF], { cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'] });
  stop.push(() => model.kill());
  const ai = await new Promise((ok, no) => { model.stdout.once('data', (d) => ok(String(d).trim())); model.once('exit', () => no(new Error('the stand-in model did not start'))); });
  const [gpu, made] = await listen((q, r) => { const body = []; q.on('data', (d) => body.push(d)); q.on('end', () => { sent.push({ url: q.url, type: q.headers['content-type'], body: Buffer.concat(body) }); }); q.on('end', () => setTimeout(() => r.end(read(q.url === '/picture' ? 'public/samples/mug.jpg' : 'public/samples/mug.glb')), 400)); });
  stop.push(() => gpu.close());
  const [painter, look] = await listen(paint);
  stop.push(() => painter.close());
  // set here, so what is in .env.local is not used and nothing can cost money
  return start(ROOT, { ANTHROPIC_API_KEY: '', NVIDIA_API_KEY: '', HF_TOKEN: '', MODAL_TRELLIS_KEY: 'x', MODAL_TRELLIS_URL: `${made}/model`, MODAL_TRELLIS1_URL: `${made}/model`, MODAL_HUNYUAN_URL: `${made}/model`, MODAL_ZIMAGE_URL: `${made}/picture`, LOOK_URL: look, LOOK_KEY: '',
      DRAWINGS_AT_ONCE: '2', DRAWING_MODELS: ['sort', 'walls', 'furniture'].map((w) => `${w}=${ai}`).join(',') });
}

const freePort = async () => { const [s, at] = await listen(() => {}); await new Promise((ok) => s.close(ok)); return at; };
async function start(cwd, env, at) {
  at ??= await freePort();
  const next = spawn(process.execPath, [path.join(ROOT, 'node_modules/next/dist/bin/next'), 'start', ROOT, '-H', '127.0.0.1', '-p', new URL(at).port], { cwd, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...env } });
  stop.push(() => next.kill());
  for (let i = 0; ; i++) { try { await fetch(at); return at; } catch (e) { if (i > 100) throw e; await new Promise((ok) => setTimeout(ok, 200)); } }
}

/** A second copy of the app where people sign in, with a small identity provider that vouches for whoever `idp.who` is. Its drawings are kept in a folder of its own. */
async function office() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }), b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), idp = { who: 'ama' }, asked = {};
  const [s, issuer] = await listen((q, r) => {
    const u = new URL(q.url, 'http://x'), send = (o) => r.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(o)), now = Math.floor(Date.now() / 1000);
    q.resume();
    if (u.pathname === '/go') { asked.nonce = u.searchParams.get('nonce'); return r.writeHead(302, { Location: `${u.searchParams.get('redirect_uri')}?code=c&state=${encodeURIComponent(u.searchParams.get('state'))}` }).end(); }
    if (u.pathname === '/keys') return send({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] });
    if (u.pathname !== '/token') return send({ issuer, authorization_endpoint: `${issuer}/go`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] });
    const t = `${b64({ alg: 'RS256', kid: 'k' })}.${b64({ iss: issuer, aud: 'shop', iat: now, exp: now + 300, nonce: asked.nonce, sub: idp.who, email: `${idp.who}@office.example`, name: { ama: 'Ama Boateng', kofi: 'Kofi Mensah' }[idp.who] })}`;
    send({ access_token: 'a', token_type: 'Bearer', id_token: `${t}.${createSign('RSA-SHA256').update(t).sign(privateKey, 'base64url')}` });
  });
  stop.push(() => s.close());
  const home = path.join(tmp, 'office'), url = await freePort();
  mkdirSync(home);
  for (const f of ['tools', 'public', 'package.json']) symlinkSync(path.join(ROOT, f), path.join(home, f));
  await start(home, { ANTHROPIC_API_KEY: '', NVIDIA_API_KEY: '', HF_TOKEN: '', DRAWING_MODELS: '', LOOK_URL: '', OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'shop', OIDC_CLIENT_SECRET: 's', SAML_ENTRY_POINT: '', SAML_CERT: '', MODEL_SHOP_URL: url, MODEL_SHOP_ADMINS: 'ama@office.example' }, url);
  return { idp, url };
}

/** What is wrong with how a page is laid out: too small, too faint, under something else, or wider than the screen. */
const layout = (inside) => {
  const wrong = [], phone = innerWidth < 900;
  const light = ([r, g, b]) => { const f = [r, g, b].map((v) => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const px = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
  const behind = (e) => { for (; e; e = e.parentElement) { const c = px(getComputedStyle(e).backgroundColor); if (c[3] > 250) return c; } return [255, 255, 255]; };
  const say = (e) => `<${e.tagName.toLowerCase()}> "${(e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 40)}"`;
  for (const e of document.querySelectorAll(`${inside} *`)) {
    if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.closest('.sr-only, canvas, svg')) continue;
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) {
      if (parseFloat(s.fontSize) < 12) wrong.push(`${say(e)} is ${s.fontSize}`);
      const a = light(px(s.color)), b = light(behind(e)), k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (k < 4.5 && !e.closest(':disabled')) wrong.push(`${say(e)} is faint: ${k.toFixed(1)} to 1`);
    }
    if (!e.matches('button, a, select, summary')) continue;
    if (!e.matches('.linkish, p a, li a, td a') && r.height < (phone ? 43.5 : 31.5)) wrong.push(`${say(e)} is ${Math.round(r.height)} px high`);
    const x = r.x + r.width / 2, y = r.y + r.height / 2, hides = (a) => { const box = a.getBoundingClientRect(); return y > box.bottom - 1 || y < box.top + 1 || (!!(a = a.parentElement?.closest('.rail, section')) && hides(a)); }, held = e.closest('.rail, section'); // a floor's own section lies in a panel that scrolls. Half a button at its very edge is scrolled away too: a point there counts as the next pixel's
    if (y < 0 || y > innerHeight || (held && hides(held))) continue;
    const top = document.elementFromPoint(x, y);
    if (top && !e.contains(top) && !top.contains(e) && !(top.closest('.bar, .assistant:not([open]), .assistant > summary') && scrollY)) wrong.push(`${say(e)} is under ${say(top)}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) wrong.push(`the page is ${document.documentElement.scrollWidth} px wide on a ${innerWidth} px screen`);
  return wrong;
};

/** What keeps a page from people who use it with a screen reader or by the keys: the rules of WCAG 2.2, levels A and AA, that a program can check, and good practice. One is left out: the assistant's own program puts an aside in its box. */
const barriers = async (p, inside) => {
  if (!await p.evaluate(() => 'axe' in window)) await p.evaluate(axe.source);
  return p.evaluate(async (on) => (await window.axe.run(on, { resultTypes: ['violations'], rules: { 'landmark-complementary-is-top-level': { enabled: false } } })).violations.flatMap((v) => v.nodes.map((n) => `${v.help}: ${n.html.slice(0, 120)}`)), inside);
};

/** When every colour that is changing has changed: a colour halfway is nobody's choice, and while a 3D picture is being drawn without a graphics card it can stay halfway for seconds. */
const coloured = () => Promise.race([Promise.allSettled(document.getAnimations().filter((a) => a.transitionProperty?.includes('color')).map((a) => a.finished)), new Promise((ok) => setTimeout(ok, 10_000))]).then(() => {});

/** A page as it stands is laid out well and says what it is to everyone. What is wrong must stay wrong. */
const fits = async (p, what, inside = 'body') => {
  for (const [look, name] of [[() => p.evaluate(layout, inside), 'the layout'], [() => barriers(p, inside), 'for a screen reader or the keys']]) {
    let wrong;
    for (let i = 0; i < 5; i++) { await p.waitForTimeout(i ? 500 : 300); await p.evaluate(coloured); wrong = await look(); if (!wrong.length) break; }
    assert.deepEqual(wrong, [], `${name}, ${what}`);
  }
};

const at = await app();
// Without a graphics card Chrome draws in 3D by a program of its own, SwiftShader. On Linux it takes Mesa's here, as the other two do: that is five to twenty times as fast. Where Mesa is not installed Chrome goes back to its own
const DRAW = process.platform === 'linux' ? ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'];
const open = () => playwright[BROWSER].launch({ chromium: { args: DRAW }, firefox: { headless: false, firefoxUserPrefs: { 'webgl.force-enabled': true } } }[BROWSER]); // Firefox draws in 3D only in a window; with no screen, start this with xvfb-run
/** Where the lengths of two of the clinic's walls are written in the view, which shows from where the building is seen. Read once the same is so in ten frames, however long a computer takes over one. */
const seen = (p) => p.evaluate(async () => {
  const at = () => { const v = document.querySelector('.view canvas').getBoundingClientRect(); return JSON.stringify(['18.25 m', '8.25 m'].map((t) => { const r = [...document.querySelectorAll('.dim-label')].find((e) => e.textContent.trim() === t)?.getBoundingClientRect(); return r && [Math.round(r.x - v.x), Math.round(r.y - v.y)]; })); };
  await new Promise((done) => { setTimeout(done, 500); });
  for (let was = '', same = 0, k = 0; k < 600; k++) { await new Promise(requestAnimationFrame); const now = at(); same = now === was && !now.includes('null') ? same + 1 : 0; was = now; if (same === 10) return JSON.parse(now); }
  throw Error('the lengths on the walls do not come to rest');
});
const SIZES = { desktop: [1440, 900], laptop: [1100, 800], low: [1280, 640], phone: [390, 844] };
let failed = 0;
const gone = new Set(); // drawings one check deleted: another, open on the same list, may still have been asking for their pictures

const slow = () => { const draw = requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => setTimeout(() => draw(f), 200); window.cancelAnimationFrame = clearTimeout; };

const LEFT = /^Assistant startup failed| due to access control checks/; // all but Chrome's engine report what was still coming in when a page is left; that the assistant loads is a check of its own

/** One check in a browser of its own: windows of one browser wait for each other, as Chrome draws all of them in one place. Any error the page reports fails it too, but for the answer `refused` that it asks for itself. */
async function check(name, work, { size = 'desktop', colorScheme = 'light', still = true, refused = 0 } = {}) {
  if (!name.includes(ONLY)) return;
  const [width, height] = SIZES[size];
  const browser = await open(), w = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion: still ? 'reduce' : 'no-preference', hasTouch: size === 'phone', acceptDownloads: true });
  // 3D without a graphics card is slow, so the page draws five times a second here, not sixty
  await w.addInitScript(slow);
  const p = await w.newPage(), errors = [], heard = [], start = Date.now(), took = () => `${Math.round((Date.now() - start) / 1000)} s`;
  p.setDefaultTimeout(90_000);
  for (const way of ['goto', 'reload']) { const go = p[way].bind(p); p[way] = async (...to) => { await go(...to); await p.waitForFunction(() => Object.keys(document.querySelector('main') ?? {}).some((k) => k.startsWith('__react'))); }; } // the page is there before its buttons work
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { heard.push(`${took()} ${m.type()}: ${m.text().slice(0, 200)}`); if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`); });
  p.on('request', (r) => { if (r.method() === 'DELETE') gone.add(new URL(r.url()).searchParams.get('id')); });
  const drop = p.request.delete.bind(p.request); // the same when a check clears up after itself, which the page does not see
  p.request.delete = (url, ...more) => { gone.add(new URL(url).searchParams.get('id')); return drop(url, ...more); };
  p.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  const button = (n) => p.getByRole('button', { name: n, exact: typeof n === 'string' });
  const tidy = (what, inside) => fits(p, what, inside);
  const sample = async () => { await button('Try the sample drawing').click(); await p.getByRole('tab', { name: /^Check/, selected: true }).waitFor(); await p.waitForTimeout(400); }; // it turns to Check by itself, and on a phone the page then moves to the view
  /** A file for another program is in the menu over the view, the others have a button where they are spoken of. */
  const download = async (n) => { if (/(Revit|Excel|Energy|3D) \\?\./.test(n)) await p.locator('.menu > summary').click(); const [d] = await Promise.all([p.waitForEvent('download'), button(n).click()]); return { name: d.suggestedFilename(), data: readFileSync(await d.path()) }; };
  const wrong = () => [...new Set(errors)].filter((e) => !(refused && e.includes(`${refused}`)) && !(e.includes('404') && [...gone].some((id) => id && e.includes(`id=${id}&file=sheet-`))) && !(BROWSER !== 'chromium' && LEFT.test(e)));
  try {
    await work(p, { button, tidy, download, sample });
    if (wrong().length) throw new Error('the page reported errors');
    console.log(`ok  ${name} (${took()})`);
  } catch (e) {
    failed++;
    mkdirSync(path.join(ROOT, 'test-results'), { recursive: true });
    const shot = path.join('test-results', `${name.replace(/\W+/g, '-')}.png`);
    const said = await Promise.race([p.evaluate(() => `The page says: ${[...document.querySelectorAll('h1, h2, h3, [role=alert], [role=status], [aria-selected=true]')].map((x) => x.textContent.trim().slice(0, 60)).join(' | ')}`), p.waitForTimeout(5000).then(() => 'The page no longer answers.')]).catch((x) => x.message);
    await p.screenshot({ path: path.join(ROOT, shot), timeout: 5000 }).catch(() => {});
    console.log(`FAILED  ${name} after ${took()} (${shot})\n${e.message}\nat line ${[...`${e.stack}`.matchAll(/check_pages\.mjs:(\d+)/g)].map((m) => m[1]).join(', ')}\n${wrong().slice(0, 5).join('\n')}\n${said}\n${heard.slice(-6).join('\n')}`);
  }
  await browser.close();
}

const numbers = (p) => p.getByRole('textbox', { name: 'The building as numbers' });

/**
 * A page with the assistant open and a stand-in for the visitor's own model, which answers with `says`, one after another:
 * { tool: [name, arguments] } calls an action, { text } is what it says. `ask` sends a message and gives the line under the nth answer.
 */
async function standIn(p, page, says) {
  const sent = [];
  await p.route('https://model.test/**', (r) => {
    const head = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: head });
    if (!r.request().url().endsWith('/chat/completions')) return r.fulfill({ headers: head, json: { data: [{ id: 'stand-in' }] } });
    sent.push(r.request().postDataJSON());
    const { tool, text = '' } = says[sent.length - 1];
    const line = { model: 'stand-in', choices: [{ index: 0, finish_reason: tool ? 'tool_calls' : 'stop', delta: { role: 'assistant', content: text, ...(tool && { tool_calls: [{ index: 0, id: `call-${sent.length}`, type: 'function', function: { name: tool[0], arguments: JSON.stringify(tool[1]) } }] }) } }] };
    return r.fulfill({ headers: head, contentType: 'text/event-stream', body: `data: ${JSON.stringify(line)}\n\ndata: [DONE]\n\n` });
  });
  await p.goto(`${at}${page}`);
  await p.locator('.assistant > summary').click();
  await p.getByText('Advanced settings (optional)').click();
  await p.locator('#ns-key').fill('stand-in');
  await p.locator('#ns-router').fill('https://model.test/v1');
  await p.locator('#ns-model').fill('stand-in');
  await Promise.all([p.waitForEvent('load'), p.locator('#ns-apply').click()]); // it keeps the setup and starts the page again
  await p.getByText('Assistant connected').waitFor({ state: 'attached' });
  await p.locator('#ns-input').waitFor(); // the panel is still open: the next thing one wants is to ask
  return { sent, ask: async (words, nth) => { await p.locator('#ns-input').fill(words); await p.locator('#ns-input').press('Enter'); const line = p.locator('.assistant-receipt').nth(nth); await line.waitFor(); return line.textContent(); } };
}

const drawn = (p) => p.waitForFunction(() => { const c = document.querySelector('.view canvas'); return c && c.width > 300; });

/** Waits until that many seconds are filmed, or until the page says `or`. A picture can take a second on a slow computer, so what counts is that the film goes on: each second of it has its own time. */
const filmed = async (said, seconds, or) => {
  for (let s = 1; s <= seconds; s++) await said.getByText(new RegExp(`${or ? `^${or}|` : ''}^Filming[a-z ]*: 0:(${Array.from({ length: 60 - s }, (_, i) => `${s + i}`.padStart(2, '0')).join('|')})`)).waitFor();
};

/** Has a film made, opens it as whoever gets it would, and looks at a few pictures of it. */
async function filmOf(p, what, stop) { // `stop`: from which second on one has seen enough; a quick browser may be past it before anybody looks
  const panel = p.getByRole('group', { name: 'Film' }), said = panel.getByRole('status');
  await panel.getByRole('combobox').selectOption({ label: what });
  const start = () => panel.getByRole('button', { name: 'Start filming' }).click(), saved = (press) => Promise.all([p.waitForEvent('download'), press()]).then(([d]) => d);
  let d;
  if (stop) { await start(); await said.getByText(/^Filming: 0:0\d of \d:\d\d\. The view walks by itself; leave this page open\.$/).waitFor(); await filmed(said, stop); d = await saved(() => panel.getByRole('button', { name: 'Stop here and save' }).click()); }
  else { // all of it, less than 20 seconds
    const comes = new Promise((ok) => p.once('download', ok));
    await start(); await filmed(said, 20, 'The film is saved: '); d = await Promise.race([comes, p.waitForTimeout(30_000)]); assert.ok(d, 'the film is handed over');
  }
  await said.getByText(/^The film is saved: /).waitFor();
  const [, min, sec] = (await said.textContent()).match(/(\d+):(\d\d) long/), file = await d.path();
  const long = await p.evaluate(async (file) => { // the browser that made it plays it
    const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(file), (c) => c.charCodeAt(0))], { type: 'video/mp4' }));
    await new Promise((ok, no) => { v.addEventListener('loadeddata', ok, { once: true }); v.addEventListener('error', () => no(new Error(`The film does not open: ${v.error?.message}`)), { once: true }); });
    return v.duration;
  }, readFileSync(file).toString('base64'));
  return { name: d.suggestedFilename(), said: min * 60 + +sec, plays: long, ...JSON.parse(execFileSync('uv', ['run', '--quiet', 'tools/read_film.py', file], { cwd: ROOT })) }; // what is in it is read by FFmpeg: Safari's engine without a screen draws nothing of a video on a canvas
}

/** The page of the drawing takes its size from the view a moment after it opens. */
const settled = async (p) => { const at = async () => JSON.stringify(await p.locator('.sheet image').boundingBox()); for (let was = '', same = 0; same < 3;) { const now = await at(); same = now === was ? same + 1 : 0; was = now; await p.waitForTimeout(150); } };

const looks = Object.keys(SIZES).flatMap((size) => (size === 'low' ? ['light'] : ['light', 'dark']).map((colorScheme) => () => check(`each page fits, ${size}, ${colorScheme}`, async (p, { button, tidy, sample }) => {
  for (const [page, title] of [['/', 'Buildings'], ['/buildings/', 'Buildings'], ['/objects/', 'Objects'], ...(STATIC ? [] : [['/projects/', 'Projects'], ['/projects/history/', 'Projects']]), ['/how-it-works/', 'How it works']]) {
    await p.goto(at + page);
    await p.locator(`nav [aria-current="page"]`, { hasText: title }).waitFor();
    assert.equal(await p.locator('h1').count(), 1);
    await tidy(title);
  }
  await p.goto(`${at}/buildings/`);
  await sample();
  await p.waitForFunction(() => { const r = document.querySelector('.view').getBoundingClientRect(); return r.top < innerHeight / 2 && r.bottom > innerHeight / 2; }, null, { timeout: 5000 }).catch(() => assert.fail('the view does not come on to the screen after a building is chosen')); // it glides there
  await button('Plan').click();
  await p.locator('.plan [data-room]').first().waitFor();
  await tidy('the plan');
  const under = await p.evaluate(() => [...document.querySelectorAll('.plan .axis circle')].map((c) => c.getBoundingClientRect().top).sort((a, b) => a - b)[0] - document.querySelector('.crops .label').getBoundingClientRect().bottom);
  assert.ok(under > 0, `the plan lies ${-under} px over the name of the sheet`);
  assert.equal(await p.locator('.dim-label:visible').count(), 0, 'lengths of the 3D view lie on the plan');
  for (const tab of ['Rooms', 'Check', 'Changes', 'Files', 'Numbers']) { await p.getByRole('tab', { name: tab }).click(); await tidy(tab); }
  await button('Drawing').click();
  await p.locator('.sheet image').waitFor();
  await tidy('the drawing');
  assert.equal(await p.locator('.dim-label:visible').count(), 0, 'lengths of the 3D view lie on the drawing');
}, { size, colorScheme })));

/** Walks from point to point as a person does, turning with the mouse. Gives where one stood on the way. */
async function stroll(p, points) {
  const view = p.locator('.view canvas'), box = await view.boundingBox(), mid = [box.x + box.width / 2, box.y + box.height / 2], been = [];
  const spot = async () => { const [x, y, feet] = (await view.getAttribute('data-spot')).split(',').map(Number); return { at: [x, y], feet }; }, look = async () => Number(await view.getAttribute('data-look'));
  for (const [x, y] of points) {
    for (let i = 0; ; i++) {
      const s = await spot(), far = Math.hypot(x - s.at[0], y - s.at[1]);
      been.push(s);
      if (far < 0.3) break;
      assert.ok(i < 60, `stuck at ${s.at}, ${s.feet} up, on the way to ${x}, ${y}`);
      const turn = Math.atan2(y - s.at[1], x - s.at[0]) - await look(), by = Math.atan2(Math.sin(turn), Math.cos(turn)) * box.height / 2.4;
      for (let left = by; Math.abs(left) > 4;) { const d = Math.sign(left) * Math.min(Math.abs(left), 300); await p.mouse.move(...mid); await p.mouse.down(); await p.mouse.move(mid[0] + d, mid[1]); await p.mouse.up(); left -= d; }
      await p.keyboard.down('ArrowUp'); await p.waitForTimeout(Math.min(1500, far / 1.6 * 700)); await p.keyboard.up('ArrowUp'); await p.waitForTimeout(250);
    }
  }
  return been;
}

const checks = [
  // the route: from the waiting room by the corridor and the stairs to the office above
  () => check('a walk through the clinic with the keys, in by a door and up the stairs, crosses no wall', async (p, { button, tidy }) => {
    await p.goto(`${at}/buildings/`);
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(String(read('public/samples/clinic.json')));
    await button('Walk').click();
    await p.getByText('Walk with the arrow keys').waitFor(); await p.locator('.view canvas[data-spot]').waitFor();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: 'G01 Waiting room' });
    // a tap that is over before the next picture is a step all the same
    const from = await p.locator('.view canvas').getAttribute('data-spot');
    await p.evaluate(() => { for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code: 'ArrowUp' })); });
    await p.waitForFunction((was) => document.querySelector('.view canvas').dataset.spot !== was, from, { timeout: 5000 }).catch(() => assert.fail('a short tap on a key is lost'));
    const been = await stroll(p, [[5, 5.2], [7.5, 5.2], [7.5, 6.75], [6.9, 7.1], [6.9, 11], [8.15, 11], [8.15, 7.1], [7.5, 6.8], [7.5, 5.2], [5, 5.2]]);
    assert.ok(Math.abs(been.at(-1).feet - 3.2) < 0.01, `the walk ended ${been.at(-1).feet} m up`);
    await p.getByRole('status').filter({ hasText: '201 Open office, First floor' }).waitFor();
    const clinic = placeOf(JSON.parse(read('public/samples/clinic.json')));
    for (const s of been) assert.ok(free(clinic, s), `${s.at}, ${s.feet} up, is in a wall`);
    await tidy('walking');
    await button('3D').click();
    await p.getByText('Grid: 1 m squares').waitFor();
  }, { still: false }),

  () => check('the view takes the mouse, fills the screen and listens to a game controller', async (p, { button, tidy }) => {
    await p.addInitScript(() => {
      window.pads = [null]; navigator.getGamepads = () => window.pads; // a controller of our own
      window.addEventListener('mousemove', (e) => { if (e.isTrusted && document.pointerLockElement) e.stopImmediatePropagation(); }, true); // and a mouse of our own: a browser without a window sends each move there and back again, some of it late
    });
    if (BROWSER === 'webkit') await p.addInitScript(() => { // Safari hands a page the mouse, but its engine without a window never does: here that part is played
      let has = null; const give = (to) => { has = to; document.dispatchEvent(new Event('pointerlockchange')); };
      Object.defineProperty(document, 'pointerLockElement', { get: () => has });
      Element.prototype.requestPointerLock = function () { give(this); }; document.exitPointerLock = () => give(null);
    });
    await p.goto(`${at}/buildings/`);
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(String(read('public/samples/clinic.json')));
    await button('Walk').click();
    const view = p.locator('.view canvas'), status = p.locator('.sizes').first(), now = async () => { const [x, y] = (await view.getAttribute('data-spot')).split(',').map(Number); return { x, y, look: Number(await view.getAttribute('data-look')), tilt: Number(await view.getAttribute('data-tilt')) }; };
    const until = (what, was) => p.waitForFunction(([k, v]) => document.querySelector('.view canvas').dataset[k] !== v, [what, was]);
    await status.getByText('Click the view to look with the mouse').waitFor(); await view.and(p.locator('[data-spot]')).waitFor();
    const box = await view.boundingBox(), mid = [box.x + box.width / 2, box.y + box.height / 2];

    // a click hands it the mouse: moving it looks round with no button held
    await p.mouse.click(...mid);
    await status.getByText('Esc gives the mouse back').waitFor();
    assert.equal(await button('Walk forward').count(), 0); // nothing can be pressed without a pointer
    const move = (x, y) => p.evaluate(([movementX, movementY]) => { document.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY })); }, [x, y]);
    await move(5, 0); await p.waitForTimeout(500);
    const from = await now();
    await move(100, 50);
    await until('look', from.look.toFixed(3)); await p.waitForTimeout(400);
    const to = await now();
    assert.ok(to.look < from.look - 0.1 && to.tilt < from.tilt - 0.05, `right and down: from ${from.look}, ${from.tilt} to ${to.look}, ${to.tilt}`);

    // the whole screen, by the key and by the button
    await p.keyboard.press('f');
    await p.waitForFunction(() => { const r = document.querySelector('.stage').getBoundingClientRect(); return r.width >= innerWidth && r.height >= innerHeight; });
    await p.evaluate(() => document.exitPointerLock());
    await button('Leave full screen').waitFor();
    await tidy('walking on the whole screen', '.stage');
    await button('Leave full screen').click();
    await p.waitForFunction(() => document.querySelector('.stage').getBoundingClientRect().height < innerHeight && !document.fullscreenElement);

    // a controller: a stick half pushed is a slower walk, and the shoulder button is the next room
    const hold = (axes, on = []) => p.evaluate(([axes, on]) => { window.pads[0] = { connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: on.includes(i) })) }; }, [axes, on]);
    await hold([0, 0, 0, 0]);
    await p.evaluate(() => window.dispatchEvent(new Event('gamepadconnected')));
    await status.getByText('the left stick walks').waitFor();
    const rest = await now();
    await hold([0.05, -0.08, 0, 0]); await p.waitForTimeout(900);
    assert.deepEqual(await now(), rest); // a stick that does not lie quite in the middle
    await hold([0, -1, 0, 0]); await until('spot', await view.getAttribute('data-spot')); await p.waitForTimeout(600); await hold([0, 0, 0, 0]); await p.waitForTimeout(400);
    const on = await now(), far = [on.x - rest.x, on.y - rest.y];
    assert.ok(Math.hypot(...far) > 0.2 && Math.abs(Math.atan2(far[1], far[0]) - Math.atan2(Math.sin(rest.look), Math.cos(rest.look))) < 0.6, `it walked ${far} looking ${rest.look}`);
    await hold([0, 0, 1, 0]); await p.waitForFunction((l) => Number(document.querySelector('.view canvas').dataset.look) < l - 0.2, on.look); await hold([0, 0, 0, 0]);
    const rooms = p.getByRole('combobox', { name: 'Stand in' }), room = Number(await rooms.inputValue());
    await hold([0, 0, 0, 0], [5]); await p.waitForFunction((r) => Number(document.querySelector('.viewbar .field select').value) === r + 1, room); await hold([0, 0, 0, 0]); await p.waitForTimeout(400);
    await hold([0, 0, 0, 0], [4]); await p.waitForFunction((r) => Number(document.querySelector('.viewbar .field select').value) === r, room); await hold([0, 0, 0, 0]); await p.waitForTimeout(400);
    await hold([0, 0, 0, 0], [1]); await p.getByText('Grid: 1 m squares').waitFor(); // B leaves
  }, { still: false }),

  () => check('inside, what one looks at is named, a room is found and walked to, and the map shows where one is', async (p, { button, tidy }) => {
    await p.goto(`${at}/buildings/`);
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(String(read('public/samples/clinic.json')));
    await button('Walk').click();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: 'G01 Waiting room' });
    await p.locator('.aim').getByText('Door D1 to the outside').waitFor(); // it looks at the front door from the middle of the room
    await p.locator('.aim').getByText('1.80 m wide, 2.40 m high').waitFor();

    const find = p.getByRole('combobox', { name: 'Find' }), trip = p.locator('.trip'), view = p.locator('.view canvas');
    await find.fill('swimming pool'); await find.press('Enter');
    await p.getByRole('alert').getByText('Nothing here is called swimming pool').waitFor();
    await find.fill('consulting 1'); await find.press('Enter');
    await trip.getByText('to G02 Consulting 1').waitFor();
    const left = async () => Number((await trip.locator('.num').textContent()).match(/\d+/)[0]), from = await left();
    assert.ok(from >= 5 && from <= 12, `${from} m from the waiting room to consulting 1`);
    assert.equal(await p.locator('.map .way').count(), 1);
    await tidy('finding a room', '.view');
    // it turned to the first arrow, so walking straight on is walking the way
    await p.keyboard.down('ArrowUp');
    await p.waitForFunction((m) => { const n = document.querySelector('.trip .num'); return n && Number(n.textContent.match(/\d+/)[0]) <= m - 2; }, from);
    await p.keyboard.up('ArrowUp');
    await button('Stand there').click();
    await p.locator('.sizes').getByText('G02 Consulting 1, Ground floor').waitFor();
    await find.waitFor();

    // a click on the map stands you there: the lower left of it is the waiting room
    const spot = () => view.getAttribute('data-spot'), map = p.getByRole('img', { name: 'Map of Ground floor' }), { width, height } = await map.boundingBox();
    await map.click({ position: { x: width * 0.2, y: height * 0.55 } });
    await p.locator('.sizes').getByText('G01 Waiting room, Ground floor').waitFor();
    await p.waitForFunction(() => Number(document.querySelector('.view canvas').dataset.spot.split(',')[0]) < 6); // the name comes first, the picture after it; and the one from consulting 1, nine metres along, may still be on its way

    // up the stairs, with nothing in the way: the assistant asks for the same thing
    const said = await p.evaluate(() => window.ModelShop.page.takeTo('open office'));
    assert.ok(said.ok && said.say === `The arrows on the floor lead from Waiting room to 201 Open office. Walk ${said.metres} m.` && said.floor === 'First floor' && said.metres > 14 && said.metres < 26, JSON.stringify(said));
    await trip.getByText('to 201 Open office').waitFor();
    assert.equal(await p.evaluate(() => window.ModelShop.page.takeTo('ballroom').ok), false);
    await p.waitForTimeout(500);
    const was = await spot();
    await button('Stop').click(); await find.waitFor();
    assert.equal(await spot(), was);
  }, { still: false }),

  () => check('a headset is put on: point and be there, walk, turn, go from room to room, and no wall is walked through', async (p, { button }) => {
    // the headset is played by Meta's own stand-in for one (iwer): it moves a head and two hands, and draws on the page what the glasses would show
    await p.goto(`${at}/buildings/`);
    await button('Walk').waitFor(); await p.waitForTimeout(300);
    assert.equal(await button('Enter VR').count(), 0, 'no headset, no button');
    await p.addInitScript(String(read('node_modules/iwer/build/iwer.min.js')));
    await p.addInitScript(() => {
      window.vr = new IWER.XRDevice(IWER.metaQuest3); window.vr.installRuntime({ forceInstall: true });
      window.draws = 0; // how many things are drawn: that is what a headset has to work for
      for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const P = WebGL2RenderingContext.prototype, own = P[k]; P[k] = function (...a) { window.draws++; return own.apply(this, a); }; }
      window.hand = (which, [x, y, z], turn, down) => { const c = window.vr.controllers[which], [a, b] = [-down / 2, turn / 2]; c.position.set(x, y, z); c.quaternion.set(Math.cos(b) * Math.sin(a), Math.sin(b) * Math.cos(a), -Math.sin(b) * Math.sin(a), Math.cos(b) * Math.cos(a)); }; // turned to the left, then down, in radians
    });
    await p.reload();
    await p.getByRole('tab', { name: 'Numbers' }).click();
    const clinic = JSON.parse(read('public/samples/clinic.json')), place = placeOf(clinic);
    await numbers(p).fill(JSON.stringify(clinic));
    await button('Walk').click();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: 'G01 Waiting room' });
    const view = p.locator('canvas[data-spot]'), where = p.locator('.sizes [role=status]');
    await where.getByText('G01 Waiting room').waitFor();
    const now = async () => { const d = await view.evaluate((e) => ({ ...e.dataset })), [x, y, feet] = d.spot.split(',').map(Number); return { at: [x, y], feet, look: Number(d.look), vr: d.vr }; };
    const frames = (n = 3) => p.evaluate((k) => new Promise((ok) => { const next = () => (k-- > 0 ? window.vr.activeSession.requestAnimationFrame(next) : ok()); next(); }), n);
    const apart = (a, b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]);
    const start = await now();
    await button('Enter VR').click();
    await p.locator('canvas[data-vr="on"]').waitFor(); await frames();
    const on = await now();
    assert.ok(apart(on, start) < 0.01 && Math.abs(on.look - start.look) < 0.01, `it starts where one stood: ${JSON.stringify([start, on])}`);

    // the hand is 1.2 m up and straight in front of the head, pointing 45 degrees down: 1.2 m ahead of it is the floor
    const pull = async (which = 'right') => { await p.evaluate((w) => window.vr.controllers[w].updateButtonValue('trigger', 1), which); await frames(); await p.evaluate((w) => window.vr.controllers[w].updateButtonValue('trigger', 0), which); await frames(); };
    await p.evaluate(() => window.hand('right', [0, 1.2, 0], 0, Math.PI / 4)); await frames(); await pull();
    const went = await now(), far = apart(went, on), way = Math.atan2(went.at[1] - on.at[1], went.at[0] - on.at[0]);
    assert.ok(Math.abs(far - 1.2) < 0.02 && Math.abs(Math.cos(way - on.look) - 1) < 0.001 && went.feet === on.feet && Math.abs(went.look - on.look) < 0.001, `1.2 m ahead: ${JSON.stringify([on, went])}`);
    await p.evaluate(() => window.hand('right', [0, 1.2, 0], 0, -0.6)); await frames(); await pull();
    assert.ok(apart(await now(), went) < 0.001, 'nobody jumps to the ceiling');

    const draws = await p.evaluate(() => new Promise((ok) => { let k = 0, from; const next = () => { if (!k) from = window.draws; if (k++ === 10) ok((window.draws - from) / 10); else window.vr.activeSession.requestAnimationFrame(next); }; next(); }));
    assert.ok(draws > 5 && draws < 120, `${draws} things drawn for each picture of the clinic`);

    // turning goes in steps of 30 degrees, one for each push
    const push = async (which, x, y, ms) => { await p.evaluate(([w, a, b]) => window.vr.controllers[w].updateAxes('thumbstick', a, b), [which, x, y]); if (ms) await p.waitForTimeout(ms); await frames(); };
    await push('right', 1, 0, 400); await push('right', 0, 0);
    const turned = await now();
    assert.ok(Math.abs(went.look - turned.look - Math.PI / 6) < 0.001 && apart(turned, went) < 0.001, `one step to the right: ${went.look - turned.look}`);

    // the left stick walks: straight on until something is in the way, and never into it
    let last = turned;
    await push('left', 0, -1);
    for (let i = 0; i < 12; i++) { await p.waitForTimeout(200); const s = await now(); assert.ok(free(place, s), `walked into something at ${s.at}`); assert.ok(Math.abs(s.feet - last.feet) <= STEP * 3); last = s; }
    await push('left', 0, 0);
    assert.ok(apart(last, turned) > 0.4, `walked ${apart(last, turned)} m`);

    // A is the next room, B the one before
    const tap = async (b) => {
      const was = await where.textContent();
      await p.evaluate((n) => window.vr.controllers.right.updateButtonValue(n, 1), b); await frames(); await p.evaluate((n) => window.vr.controllers.right.updateButtonValue(n, 0), b); await frames();
      await p.waitForFunction((w) => document.querySelector('.sizes [role=status]').textContent !== w, was); // how soon depends on how fast this computer draws two eyes without a graphics card
      return where.textContent();
    };
    const [one, two, again] = [await tap('a-button'), await tap('a-button'), await tap('b-button')];
    assert.ok(one !== two && again === one, `from room to room and back: ${[one, two, again]}`);

    // real steps: a small one counts, and in a wall it goes dark
    const before = await now(), head = (x, z) => p.evaluate(([a, b]) => window.vr.position.set(a, 1.6, b), [x, z]);
    await head(0, -0.3); await frames();
    assert.ok(Math.abs(apart(await now(), before) - 0.3) < 0.01, 'a step of 30 cm');
    const here = await now(), [near, a] = [0, 1, 2, 3].map((k) => [sight(place, here, here.look + (k * Math.PI) / 2, 30, 1.6), (k * Math.PI) / 2]).sort((p, q) => p[0] - q[0])[0]; // the wall that is nearest
    for (let far = 0; far < near + 0.6; far += 0.3) { await head(-Math.sin(a) * far, -0.3 - Math.cos(a) * far); await frames(1); assert.ok(free(place, await now())); }
    await frames();
    assert.equal((await now()).vr, 'dark', 'a head in a wall sees nothing');
    await push('left', 0, 1, 300); await push('left', 0, 0); // the stick brings one out of it
    assert.equal((await now()).vr, 'on');

    const end = await now();
    await p.evaluate(() => window.vr.activeSession.end()); await p.locator('.view canvas[data-spot]:not([data-vr])').waitFor();
    await p.waitForTimeout(200);
    assert.ok(apart(await now(), end) < 0.01, 'without the headset one stands where one was');
    await p.evaluate(() => { navigator.xr.requestSession = async () => { throw new Error('The headset is in use.'); }; });
    await button('Enter VR').click();
    await p.getByRole('alert').getByText('The headset did not start. The headset is in use.').waitFor();
  }, { still: false }),

  ...['desktop', 'phone'].map((size) => () => check(`the surfaces of a room are chosen, for it alone and for all of its kind, and go into the files, ${size}`, async (p, { button, tidy, download }) => {
    await p.goto(`${at}/buildings/`);
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(String(read('public/samples/clinic.json')));
    await button('Walk').click();
    const stand = p.getByRole('combobox', { name: 'Stand in' }), has = async () => JSON.parse(await numbers(p).inputValue()), side = (n) => p.getByRole('group', { name: /^Surfaces of / }).getByRole('combobox', { name: n }), shows = (n) => side(n).evaluate((e) => e.selectedOptions[0].textContent);
    await stand.selectOption({ label: '201 Open office' });
    await button('Surfaces').click();
    await p.getByRole('group', { name: 'Surfaces of 201 Open office' }).waitFor();
    assert.deepEqual([await shows('Floor'), await shows('Walls'), await shows('Ceiling')], ['Carpet, grey (assumed)', 'Paint, white (assumed)', 'Ceiling tiles (assumed)']);
    await p.getByText('Assumed: usual for offices and meeting rooms. The drawing does not say.').waitFor();
    await tidy('choosing surfaces', '.view');
    /** How red against blue the whole picture of the room is: wood is, grey carpet is not. */
    const warmth = async () => { await p.waitForTimeout(700); const png = (await p.locator('.view canvas').screenshot()).toString('base64'); return p.evaluate(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), g = c.getContext('2d'); g.drawImage(i, 0, 0, 64, 64); const a = g.getImageData(0, 0, 64, 64).data; let sum = 0; for (let k = 0; k < a.length; k += 4) sum += a[k] - a[k + 2]; return sum / (a.length / 4); }, png); };
    const grey = await warmth();
    await side('Floor').selectOption({ label: 'Oak boards' });
    const oak = await warmth();
    assert.ok(oak > grey + 3, `boards are seen on the floor: ${grey} before, ${oak} after`);
    let b = await has();
    assert.deepEqual([b.levels[1].finishes.map((f) => f.floor), b.levels[0].finishes, b.finishes], [['oak'], undefined, undefined]);
    await stand.selectOption({ label: '204 Meeting room' });
    assert.equal(await shows('Floor'), 'Carpet, grey (assumed)', 'the meeting room is as it was');
    await p.getByRole('checkbox', { name: 'For all offices and meeting rooms' }).check();
    await side('Floor').selectOption({ label: 'Stone tiles, dark' });
    b = await has();
    assert.deepEqual([b.levels[1].finishes, b.finishes], [undefined, { work: { floor: 'slate' } }]);
    await stand.selectOption({ label: '201 Open office' });
    assert.equal(await shows('Floor'), 'Stone tiles, dark');

    // on the plan too, for the room that is picked there
    await button('Plan').click();
    await p.getByRole('combobox', { name: 'Floor', exact: true }).selectOption({ label: 'First floor' });
    await p.getByRole('tab', { name: 'Rooms' }).click();
    await p.locator('.rooms').getByRole('button', { name: /Kitchen/ }).click();
    await p.getByRole('group', { name: 'Surfaces of 207 Kitchen' }).waitFor();
    await p.waitForTimeout(400); // on a phone the page then moves to the view, and a click just then would miss
    await p.getByRole('checkbox', { name: 'For all kitchens' }).uncheck();
    await side('Walls').selectOption({ label: 'Brick' });
    await tidy('surfaces on the plan', '.view');
    await button('3D').click();
    const glb = (await download('3D .glb')).data.toString('latin1'), xlsx = (await download('Excel .xlsx')).data.toString('latin1');
    for (const name of ['Floor of 201 Open office, Stone tiles, dark', 'Walls of 207 Kitchen, Brick', 'Floor of 207 Kitchen, Tiles, light (assumed)']) assert.ok(glb.includes(`"${name}"`), name);
    assert.match(xlsx, /Surfaces by room[^]*Stone tiles, dark/);
    if (!STATIC) {
      const ifc = (await download('Revit .ifc')).data.toString();
      assert.match(ifc, /'WallCovering',\$,IFCLABEL\('Brick'\)/);
      assert.doesNotMatch(ifc, /assumed|CeilingCovering/); // nobody chose a ceiling
    }
  }, { size })),
  ...['desktop', 'phone'].map((size) => () => check(`a walk is saved as a film, ${size === 'phone' ? 'as still views for who asked for less motion, phone' : size}`, async (p, { button, tidy }) => {
    await p.goto(`${at}/buildings/`);
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(String(read('public/samples/clinic.json')));
    await button('Walk').click();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '208 WC' });
    await button('Film').click();
    await tidy('what to film', '.view');
    const film = await filmOf(p, 'This room', size === 'desktop' && 3);
    assert.match(film.name, /^[a-z0-9-]+-208-wc\.mp4$/);
    assert.ok(film.wide % 2 === 0 && film.high % 2 === 0 && film.high > 200, `${film.wide} by ${film.high}`);
    assert.ok(size === 'desktop' ? film.said >= 3 && film.said < 8 : film.said > 5 && film.said < 20, `${film.said} seconds`); assert.ok(film.long >= film.said && film.long < film.said + 1, `${film.long} seconds in the file, ${film.said} on the page`); assert.ok(Math.abs(film.plays - film.long) < 0.1 && film.rising, `the browser plays ${film.plays} seconds of ${film.long}`);
    assert.ok(Math.abs(film.pictures - film.long * 30) < 2, `however slow the computer, 30 pictures a second: ${film.pictures} in ${film.long} seconds`);
    assert.ok(film.changed > 4, `the picture changes: ${film.changed}`); assert.ok(film.dark > 0.3, `the room's name is in the picture: ${film.dark}`); assert.equal(film.yellow, 0, 'nothing in it is called imagined');
    if (size === 'phone') return;
    // one's own walk, until one stops
    await p.getByRole('group', { name: 'Film' }).getByRole('combobox').selectOption({ label: 'My own walk, until I stop' });
    await button('Start filming').click(); await filmed(p, 2);
    const [own] = await Promise.all([p.waitForEvent('download'), button('Stop and save').click()]);
    assert.match(own.suggestedFilename(), /-walk\.mp4$/); await p.getByText(/^The film is saved: 0:0\d long, /).waitFor();
  }, { size, still: size === 'phone' })),
  ...['desktop', 'phone'].map((size) => () => check(`a room is painted like a photograph, keeps its walls, is walked in, and is plain again when one likes, ${size}`, async (p, { button, tidy }) => {
    const clinic = String(read('public/samples/clinic.json')), words = `soft light ${size}`, mine = () => painted.filter((a) => a.prompt.includes(words)), phone = size === 'phone';
    await p.route('**/clinic-look/index.json', (r) => r.fulfill({ json: { rooms: [] } })); // as in a building of one's own: nothing came painted
    const open = async () => { await p.goto(`${at}/buildings/`); await p.getByRole('tab', { name: 'Numbers' }).click(); await numbers(p).fill(clinic); await button('Walk').click(); await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '208 WC' }); };
    await open();
    await button('Imagined look').click();
    const panel = p.getByRole('group', { name: 'Imagined look' }), said = panel.getByRole('status'), press = (n) => panel.getByRole('button', { name: n, exact: true }), view = p.locator('.view canvas'), label = p.locator('.imagined');
    if (STATIC) {
      await panel.getByText('New rooms are painted by the app on your own computer').waitFor();
      assert.equal(await press('Paint this room').count(), 0);
      return tidy('no painter in the public copy', '.view');
    }
    await said.getByText(/^4 pictures, about 3 minutes, on this computer. Nothing is sent anywhere.$/).waitFor();
    assert.equal(await label.count(), 0, 'nothing is called imagined before it is');
    const warmth = async () => { await p.waitForTimeout(500); const png = (await view.screenshot()).toString('base64'); return p.evaluate(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const a = g.getImageData(0, 0, c.width, c.height).data; let s = 0; for (let k = 0; k < a.length; k += 4) s += a[k] - a[k + 2]; return s / (a.length / 4); }, png); };
    const plain = await warmth();
    await panel.getByRole('textbox', { name: 'In your words' }).fill(words);
    await press('Paint this room').click();
    await said.getByText(/again, because something in it was not as in the drawing/).waitFor();
    await said.getByText(/^208 WC is painted: \d+% of the building's lines are where the drawing has them. Next picture takes you to where each one was taken.$/).waitFor();
    const asked = mine();
    assert.deepEqual(asked.map((a) => a.seed), [7, 8, 1008, 9, 10], 'four pictures, one of them twice');
    for (const a of asked) { assert.equal(a.size, '512x512'); assert.match(a.prompt, /Keep every wall, corner, door, window and opening exactly where it is/); assert.match(a.prompt, /glossy white wall tiles/); assert.match(a.prompt, /There is no (other )?window, no (other )?door and no (other )?furniture/); }
    await label.getByText('Imagined look.').waitFor();
    await p.locator('.view canvas[data-painted="1"]').waitFor();
    const shown = async (least) => { let w = await warmth(); for (let k = 0; k < 11 && w <= least; k++) w = await warmth(); return w; }; // a slow computer takes a while to put on the screen what was drawn
    const warm = await shown(plain + 25);
    assert.ok(warm > plain + 25, `the paint is on the walls: ${plain} before, ${warm} after`);
    await tidy('a painted room', '.view');

    // plain and back: by the button, by the key, and on the whole screen
    let worked = 0; p.on('worker', () => { worked++; });
    await press('Plain').click(); await label.waitFor({ state: 'detached' });
    for (const label of ['209 WC', '208 WC']) await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label }); // once it was painted, one was taken to where its first picture is from
    const again = await warmth();
    assert.ok(Math.abs(again - plain) < 6, `plain is as it was: ${plain}, then ${again}`);
    if (!phone) { await view.click({ trial: true }); await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('i'); } else await press('Imagined').click();
    await label.waitFor(); await p.locator('.view canvas[data-painted="1"]').waitFor();
    assert.equal(worked, 0, 'the paint was kept while the room was plain, and not worked out anew');
    await button('Full screen').click();
    const pair = p.locator('.stage').getByRole('group', { name: 'How the rooms look' });
    await pair.getByRole('button', { name: 'Imagined', pressed: true }).waitFor();
    await tidy('a painted room on the whole screen', '.stage');
    const [says, bar, map] = await Promise.all([label, p.locator('.stage > .hud').first(), p.locator('.stage .map')].map((l) => l.boundingBox())), over = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    assert.ok(!over(says, bar) && !over(says, map), `that it is imagined can be read on the whole screen too: ${JSON.stringify([says, bar, map])}`);
    await pair.getByRole('button', { name: 'Plain' }).click(); await label.waitFor({ state: 'detached' }); await pair.getByRole('button', { name: 'Imagined' }).click(); await label.waitFor(); await p.locator('.view canvas[data-painted="1"]').waitFor();
    // round the places where the pictures were taken, and back at the first
    const stand = async () => `${await view.getAttribute('data-spot')} ${await view.getAttribute('data-look')}`, spots = [];
    for (let k = 0; k < 5; k++) { const was = await stand(); if (k === 2 && !phone) { await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('p'); } else await p.locator('.stage').getByRole('button', { name: 'Next picture' }).first().click(); await p.waitForFunction((was) => { const c = document.querySelector('.view canvas'); return `${c.dataset.spot} ${c.dataset.look}` !== was; }, was); spots.push(await stand()); }
    assert.equal(new Set(spots.slice(0, 4)).size, 4, `four pictures, four places: ${spots.join(' | ')}`); assert.equal(spots[4], spots[0]);
    const photo = await shown(plain + 15); // on a phone's whole screen it is 59 in every engine, and the plain room 33 to 36
    assert.ok(photo > plain + 15, `the paint where a picture was taken: ${plain} before, ${photo} after`);
    await tidy('where a picture was taken', '.stage');
    await button('Leave full screen').click();

    if (!phone) { // a film of it says in the picture that it is imagined
      await button('Film').click();
      const film = await filmOf(p, 'This room', 1);
      assert.ok(film.yellow > 0.3, `the film says so itself: ${film.yellow}`);
      await button('Imagined look').click();
    }

    // the room next door was not painted, and nothing says that it was
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '209 WC' });
    await label.waitFor({ state: 'detached' });
    const beside = await warmth(); // nor is its own side of the wall between them painted, or a strip of its floor
    await press('Plain').click(); await p.locator('.view canvas[data-painted="0"]').waitFor();
    const bare = await warmth();
    assert.ok(Math.abs(beside - bare) < 1, `the room next door: ${beside} beside a painted one, ${bare} with nothing painted`);
    await press('Imagined').click(); await p.locator('.view canvas[data-painted="1"]').waitFor(); // Firefox calls it an error when a page is left while its worker is being fetched

    // opened again another day it is still there
    await open();
    await label.waitFor(); await p.locator('.view canvas[data-painted="1"]').waitFor();
    assert.ok(worked > 0, 'on a page just opened it is worked out');
    const kept = await shown(plain + 25);
    assert.ok(kept > plain + 25, `the paint is on the walls again: ${plain} plain, ${warm} painted, ${kept} now`);

    // a painter who does not keep to the building is not shown, and what was there stays
    await button('Imagined look').click(); await press('Paint more').click(); // in a room that is painted one looks round first
    await panel.getByRole('textbox', { name: 'In your words' }).fill(`${words}, a grey room`);
    await press('Paint this room again').click();
    await panel.getByRole('alert').getByText('None of the pictures of 208 WC kept to the building, so it stays as it was.').waitFor();
    assert.equal(mine().length, asked.length + 12, 'three tries for each of four pictures');

    // another floor in it, and the picture is of a room that is no more
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '208 WC' }); await label.waitFor();
    await button('Surfaces').click();
    await p.getByRole('group', { name: /^Surfaces of / }).getByRole('combobox', { name: 'Floor' }).selectOption({ label: 'Oak boards' });
    await label.waitFor({ state: 'detached' }); await p.locator('.view canvas[data-painted="0"]').waitFor(); // the 3D view follows a moment after the page
  }, { size, still: false })),
  ...(STATIC ? [] : [() => check('what was painted stays on the walls and the floor while one walks about in the room', async (p, { button, tidy }) => {
    await p.goto(`${at}/buildings/`); await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(JSON.stringify({ name: 'One room', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.7, outline: [[0, 0], [7, 0], [7, 5], [0, 5]], walls: [], openings: [{ kind: 'door', wall: 0, at: 5.5, width: 0.9, height: 2.1 }], rooms: [{ name: 'Office', at: [3.5, 2.5] }] }] }));
    await button('Walk').click(); await button('Imagined look').click();
    const panel = p.getByRole('group', { name: 'Imagined look' }), view = p.locator('.view canvas'), press = (n) => panel.getByRole('button', { name: n, exact: true });
    await panel.getByRole('textbox', { name: 'In your words' }).fill('walls and floor of squared paper'); await press('Paint this room').click();
    await press('Paint this room again').waitFor({ timeout: 240_000 }); await p.locator('.view canvas[data-painted="1"]').waitFor(); // six pictures, each tried three times: a minute here, and more on a slow computer
    /** How much of the view is covered with small red squares: of all pairs of points six apart, how many differ in red alone. */
    const squares = async () => { await p.waitForTimeout(500); const png = (await view.screenshot()).toString('base64'); return p.evaluate(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const a = g.getImageData(0, 0, c.width, c.height).data; let n = 0, all = 0; for (let k = 0; k + 24 < a.length; k += 12, all++) if (Math.abs(a[k] - a[k + 24] - a[k + 1] + a[k + 25]) > 7) n++; return n / all; }, png); };
    const spot = async () => (await view.getAttribute('data-spot')).split(',').map(Number), first = await spot(), there = await squares();
    assert.ok(there > 0.1, `where the picture was taken: ${there}`);
    await p.evaluate(() => document.activeElement?.blur());
    for (const [key, ms] of [['ArrowUp', 1100], ['ArrowRight', 300]]) { await p.keyboard.down(key); await p.waitForTimeout(ms); await p.keyboard.up(key); }
    const now = await spot(), gone = Math.hypot(now[0] - first[0], now[1] - first[1]), here = await squares();
    assert.ok(gone > 1.2, `walked ${gone} m`);
    await tidy('a painted room, walked away from where it was painted', '.view');
    await press('Plain').click(); await p.locator('.view canvas[data-painted="0"]').waitFor();
    const plain = await squares();
    assert.ok(here > there / 3 && here > plain * 4, `what was painted goes along: ${there} where the picture was taken, ${here} after ${gone.toFixed(1)} m, ${plain} in the plain room`);
  }, { still: false })]),
  () => check('painted rooms keep their paint when one walks through a door', async (p) => {
    const view = p.locator('.view canvas'), label = p.locator('.imagined');
    await p.goto(`${at}/buildings/#clinic`); await label.waitFor();
    const had = await (await p.waitForFunction(() => { const n = Number(document.querySelector('.view canvas').dataset.painted); return n >= 2 && n; })).jsonValue();
    await view.evaluate((v) => { window.least = Infinity; new MutationObserver(() => { if (v.dataset.painted) window.least = Math.min(window.least, Number(v.dataset.painted)); }).observe(v, { attributeFilter: ['data-painted'] }); });
    await stroll(p, [[3, 5], [1.5, 6], [-0.2, 6]]); // into the front door: there, as in every doorway, one is in no room
    await p.getByRole('status').filter({ hasText: 'Between rooms' }).waitFor();
    await label.waitFor(); await p.waitForTimeout(1000);
    await stroll(p, [[1.5, 6]]); await p.waitForTimeout(1000);
    const least = await p.evaluate(() => window.least);
    assert.ok(least >= had, `${had} rooms had their paint on, and then ${least}`);
  }, { still: false }),

  ...['desktop', 'phone'].map((size) => () => check(`the finished clinic is walked through, painted beforehand, and the assistant shows it plain or imagined, ${size}`, async (p, { button, tidy }) => {
    const { rooms } = JSON.parse(read('public/samples/clinic-look/index.json')), asked = [], label = p.locator('.imagined'), view = p.locator('.view canvas');
    p.on('request', (q) => { if (q.url().includes('/clinic-look/')) asked.push(q.url().split('/').at(-1)); });
    await p.goto(`${at}/buildings/`);
    await button('Walk').click(); await p.locator('.view canvas[data-spot]').waitFor();
    assert.deepEqual(asked, [], 'whoever does not ask for painted rooms loads none');
    await button('Walk through the finished clinic').click();
    await label.getByText('The imagined look is coming.').waitFor(); // it takes a moment to be laid on, and the label does not say that it is seen before it is
    await label.getByText('Imagined look.').waitFor();
    await p.locator('.view canvas[data-painted]:not([data-painted="0"])').waitFor();
    const panel = p.getByRole('group', { name: 'Imagined look' }), room = rooms.find((r) => r.room === 'G01 Waiting room'), spot = async () => (await view.getAttribute('data-spot')).split(',').map(Number), near = async (at) => { const [x, y] = await spot(); return Math.hypot(x - at[0], y - at[1]) < 0.05; };
    await panel.getByRole('button', { name: STATIC ? 'How it was painted' : 'Paint more' }).click();
    await panel.getByText(STATIC ? /The app painted this room beforehand, on an ordinary computer\. \d+% of the building's lines/ : /This room came painted: the app did it beforehand, on an ordinary computer\. \d+% of the building's lines/).waitFor();
    assert.ok(await near(room.sheets[0].from.at), `one stands where the first picture was taken: ${await spot()}`);
    await tidy('a room that came painted', '.view');
    await panel.getByRole('button', { name: 'Plain', exact: true }).click(); await label.waitFor({ state: 'detached' });

    // the assistant
    const say = (args) => p.evaluate((args) => window.ModelShop.page.setView(args), args), on = await say({ imagined: true });
    assert.equal(on.ok, true); assert.equal(on.painted_rooms, `${rooms.length} of 18`); assert.match(on.made_up, /materials, colours, light/); assert.match(on.from_the_drawing, /walls, doors, windows/);
    await label.waitFor();
    assert.deepEqual((await say({ imagined: false })).imagined, false); await label.waitFor({ state: 'detached' });

    // another building has none, and is told so
    await p.getByRole('button', { name: 'Studio, 6 by 4 m' }).click();
    const none = await say({ imagined: true });
    assert.equal(none.ok, false); assert.match(none.reason, /No room of this building is painted yet/);

    // a link leads straight into it
    await p.goto(`${at}/how-it-works/`); await p.goto(`${at}/buildings/#clinic`);
    await label.waitFor();
    if (size === 'phone') return;
    // and out of it again, also for who comes for the first time: the building is seen as by who never went in
    const first = await p.context().browser().newContext({ viewport: p.viewportSize() }), q = await first.newPage();
    await q.goto(`${at}/buildings/#clinic`); await q.locator('.view canvas[data-spot]').waitFor();
    await q.getByRole('button', { name: '3D', exact: true }).click();
    const out = await seen(q); await first.close();
    await p.goto(`${at}/objects/`); await p.goto(`${at}/buildings/`); await p.getByRole('tab', { name: 'Numbers' }).click(); await numbers(p).fill(String(read('public/samples/clinic.json')));
    for (const [k, at] of (await seen(p)).entries()) assert.ok(Math.hypot(at[0] - out[k][0], at[1] - out[k][1]) < 1.5, `the building from outside: ${out[k]} after a walk, ${at} without one`);
  }, { size, still: false })),
  () => check('in a low window what lies on the walk leaves room for it', async (p, { button }) => {
    await p.goto(`${at}/buildings/`); await button('Walk through the finished clinic').click();
    await p.locator('.imagined').getByText('Imagined look.').waitFor();
    const { over, view, bar, tools } = await p.evaluate(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect(), on = ['.map', '.pad', '.imagined', '.crops .label'].map((q) => [q, box(q)]), t = document.querySelector('.tools');
      return { over: on.flatMap(([a, x], i) => on.slice(i + 1).filter(([, y]) => x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom).map(([b]) => `${a} and ${b}`)), view: box('.stage').height, bar: box('.viewbar.top').height, tools: t.scrollHeight - t.clientHeight };
    });
    assert.deepEqual(over, [], 'one lies on the other'); assert.ok(view >= 340, `the view is ${view} high`); assert.ok(bar < 60, `the bar over the view takes more than a line: ${bar}`); assert.ok(tools <= 1, `${tools} of the tools are cut off`);
  }, { size: 'low', still: false }),
  ...(STATIC ? [] : [() => check('a painted room is seen plain and imagined with a controller, and with a headset on', async (p, { button }) => {
    await p.route('**/clinic-look/index.json', (r) => r.fulfill({ json: { rooms: [] } }));
    await p.addInitScript(() => { window.pads = [null]; window.looked = 0; navigator.getGamepads = () => { window.looked++; return window.pads; }; });
    await p.addInitScript(String(read('node_modules/iwer/build/iwer.min.js')));
    await p.addInitScript(() => { window.vr = new IWER.XRDevice(IWER.metaQuest3); window.vr.installRuntime({ forceInstall: true }); });
    await p.goto(`${at}/buildings/`);
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(String(read('public/samples/clinic.json')));
    await button('Walk').click();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '208 WC' });
    await button('Imagined look').click();
    await button('Paint this room').click();
    await p.getByText(/^208 WC is painted: /).waitFor();
    const coat = (n) => p.locator(`canvas[data-spot][data-painted="${n}"]`).waitFor();
    await coat(1);

    // Y, or the triangle
    const hold = (on) => p.evaluate((on) => { window.pads[0] = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: on === i })) }; }, on);
    const seen = async () => { const was = await p.evaluate(() => window.looked); await p.waitForFunction((was) => window.looked > was + 2, was); }; // the page has looked at the controller since, however slowly it draws
    await hold(null); await p.evaluate(() => window.dispatchEvent(new Event('gamepadconnected')));
    await p.getByText('Y or triangle shows the rooms plain or imagined, X or square goes to the next picture.').waitFor();
    await hold(3); await coat(0); await seen(); await coat(0); // held down it counts once
    await hold(null); await seen(); await hold(3); await coat(1); await hold(null); await seen();
    // X, or the square: to where a picture was taken
    const where = () => p.locator('canvas[data-spot]').evaluate((c) => `${c.dataset.spot} ${c.dataset.look}`), moved = (from) => p.waitForFunction((from) => { const c = document.querySelector('canvas[data-spot]'); return `${c.dataset.spot} ${c.dataset.look}` !== from; }, from);
    let from = await where(); await hold(2); await moved(from); await hold(null);
    await p.evaluate(() => { window.pads[0] = null; window.dispatchEvent(new Event('gamepaddisconnected')); });

    // the grip, with the headset on
    const squeeze = async (v, what = 'squeeze') => { await p.evaluate(([v, what]) => window.vr.controllers.right.updateButtonValue(what, v), [v, what]); await p.evaluate(() => new Promise((ok) => { let k = 3; const next = () => (k-- > 0 ? window.vr.activeSession.requestAnimationFrame(next) : ok()); next(); })); };
    await button('Enter VR').click();
    await p.locator('canvas[data-vr="on"]').waitFor();
    await coat(1);
    await squeeze(1); await coat(0); await squeeze(0); await coat(0);
    await squeeze(1); await coat(1); await squeeze(0);
    from = await where(); await squeeze(1, 'thumbstick'); await moved(from); await squeeze(0, 'thumbstick'); // a stick pressed in: the next picture
    const spot = await p.locator('canvas[data-spot]').getAttribute('data-spot');
    await p.evaluate(() => window.vr.activeSession.end());
    await p.locator('canvas[data-vr="on"]').waitFor({ state: 'detached' });
    await coat(1);
    assert.equal(await p.locator('canvas[data-spot]').getAttribute('data-spot'), spot, 'nobody was moved by it');
  }, { still: false })]),
  ...['desktop', 'phone'].map((size) => () => check(`a room is furnished: put in, turned, moved and taken out, from inside and on the plan, with a model of one's own, ${size}`, async (p, { button, tidy, download }) => {
    const clinic = String(read('public/samples/clinic.json')), had = JSON.parse(clinic).levels[1].fixtures.length, phone = size === 'phone';
    const open = async (page, text) => { await page.goto(`${at}/buildings/`); await page.getByRole('tab', { name: 'Numbers' }).click(); await numbers(page).fill(text); };
    await open(p, clinic);
    const view = p.locator('.view canvas'), panel = p.getByRole('group', { name: 'Furnish' }), act = (n) => panel.getByRole('button', { name: n, exact: true }).click(), add = (n) => panel.getByRole('combobox', { name: 'Add' }).selectOption({ label: n });
    const has = async () => { const b = JSON.parse(await numbers(p).inputValue()); return { b, things: b.levels[1].fixtures, last: b.levels[1].fixtures.at(-1) }; };
    /** Whatever was done, the thing stands on the floor and in nothing. */
    const sound = async (what) => { const { b, last, things } = await has(); assert.ok(stands(placeOf(takeOut(b, { level: 1, i: things.length - 1 })), last, floorsOf(b)[1]), `${what}: ${JSON.stringify(last)} stands in something`); return last; };
    const touch = async (down) => { await view.evaluate((e) => e.scrollIntoView({ block: 'center' })); const r = await view.boundingBox(), [x, y] = [r.x + r.width / 2, r.y + r.height * down]; if (phone) await p.touchscreen.tap(x, y); else { await p.mouse.move(x, y); await p.waitForTimeout(500); await p.mouse.click(x, y); } };
    const put = async () => { // where the middle of the view is, a little lower
      await touch(0.7);
      if (phone) await act('Put it here');
      await panel.getByRole('button', { name: 'Take out' }).waitFor();
    };
    await button('Walk').click();
    await p.locator('.view canvas[data-spot]').waitFor();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '202 Manager' });
    await button('Furnish').click();
    await add('Armchair');
    await tidy('carrying an armchair', '.view');
    await put();
    assert.equal((await has()).things.length, had + 1);
    const chair = await sound('put down');
    assert.deepEqual([chair.kind, chair.size], ['armchair', [0.85, 0.85]]);
    await tidy('an armchair in the room', '.view');
    await act('Turn');
    assert.equal((((await sound('turned')).rot ?? 0) - (chair.rot ?? 0) + 360) % 360, 90);
    await act('Undo');
    assert.deepEqual((await has()).last, chair);

    // carried off and left where it was, then a plant instead of it
    for (const down of [0.7, 0.6, 0.8, 0.5]) if (!await panel.locator('b', { hasText: 'Armchair' }).count()) { await touch(down); await p.waitForTimeout(300); } // it went to where there is room, so near where it was asked for
    await panel.locator('b', { hasText: 'Armchair' }).waitFor({ timeout: 5000 });
    await act('Move'); await act('Leave it where it was');
    assert.deepEqual((await has()).last, chair);
    await act('Take out');
    assert.equal((await has()).things.length, had);

    // one's own model, as big as its file says
    const mug = path.join(ROOT, 'public/samples/mug.glb'), bring = (page) => page.getByRole('group', { name: 'Furnish' }).locator('input[type=file]').setInputFiles(mug);
    await panel.locator('input[type=file]').setInputFiles({ name: 'chair.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('a chair') });
    await panel.getByRole('alert').filter({ hasText: 'This is not a .glb file' }).waitFor();
    await bring(p);
    await panel.getByText('Put it here').waitFor();
    await put();
    const own = await sound('a model');
    assert.deepEqual([own.kind, own.name, own.size, own.h], ['model', 'mug', [0.76, 1.002], 0.73]);
    await tidy('a model in the room', '.view');

    // on the plan: a good place by itself, then dragged or moved with the arrow keys
    await button('Plan').click();
    await p.getByRole('combobox', { name: 'Floor', exact: true }).selectOption({ label: 'First floor' });
    await add('Shelves');
    let shelf = await sound('placed by itself');
    assert.equal(shelf.kind, 'shelves');
    await tidy('furniture on the plan', '.view');
    const drawn = p.locator('.plan').getByRole('button', { name: /^Shelves, 1.00 by 0.35 m/, pressed: true });
    await drawn.focus(); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowRight');
    await sound('moved with the keys');
    if (!phone) {
      const r = await drawn.boundingBox(), [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
      await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 60, y + 60, { steps: 5 }); await p.mouse.move(x + 90, y + 80, { steps: 4 }); await p.mouse.up();
      const now = await sound('dragged');
      assert.ok(Math.hypot(now.at[0] - shelf.at[0], now.at[1] - shelf.at[1]) > 0.5, `it went along: ${shelf.at} to ${now.at}`);
      shelf = now;
      await p.keyboard.press('Delete');
      assert.equal((await has()).last.kind, 'model');
      await p.keyboard.press('Control+z');
      assert.deepEqual((await has()).last, shelf);
    }

    // into the files, and kept: here for the next visit, elsewhere as a box until its file is brought in again
    await button('Furnish').click(); await button('3D').click();
    const glb = (await download('3D .glb')).data.toString('latin1'), xlsx = (await download('Excel .xlsx')).data.toString('latin1');
    assert.ok(glb.includes('"mug"'), 'the model is in the .glb');
    assert.match(xlsx, /Furniture[^]*202 Manager[^]*mug/);
    if (!STATIC) { const ifc = (await download('Revit .ifc')).data.toString(); assert.match(ifc, /IFCFURNISHINGELEMENT\([^;]*'mug \d+'/); assert.match(ifc, /IFCFURNISHINGELEMENT\([^;]*'Shelves \d+'/); }
    const text = await numbers(p).inputValue(), note = 'Its file is not in this browser';
    const chosen = async (page) => { await page.getByRole('button', { name: 'Plan', exact: true }).click(); await page.getByRole('combobox', { name: 'Floor', exact: true }).selectOption({ label: 'First floor' }); await page.getByRole('button', { name: 'Furnish', exact: true }).click(); await page.locator('.plan').getByRole('button', { name: /^mug/ }).focus(); await page.getByRole('group', { name: 'Furnish' }).getByRole('button', { name: 'Take out' }).waitFor(); await page.waitForTimeout(800); };
    await open(p, text); await chosen(p);
    assert.equal(await panel.getByText(note).count(), 0, 'the model is still here after a new visit');
    const other = await p.context().browser().newContext({ reducedMotion: 'reduce' }), q = await other.newPage(); // somebody else's browser
    await q.addInitScript(slow);
    await open(q, text); await chosen(q);
    await q.getByText(note).waitFor();
    await bring(q);
    await q.getByText('mug is back in its place.').waitFor();
    assert.equal(JSON.parse(await numbers(q).inputValue()).levels[1].fixtures.length, JSON.parse(text).levels[1].fixtures.length);
    await other.close();
  }, { size })),
  () => check('a walk by hand on a phone, and still views for those who ask for less motion', async (p, { button, tidy }) => {
    await p.goto(`${at}/buildings/`);
    await button('Walk').click();
    const spot = () => p.locator('[data-spot]').getAttribute('data-spot'), look = async () => Number(await p.locator('.view canvas').getAttribute('data-look'));
    await p.getByText('Pick a room').waitFor(); await p.locator('.view canvas[data-spot]').waitFor();
    assert.equal(await button('Walk forward').count(), 0);
    await p.locator('.view canvas[data-look]').waitFor();
    const from = await look();
    await button('Turn left').click();
    await p.waitForFunction((a) => Math.abs(document.querySelector('.view canvas').dataset.look - a - Math.PI / 2) < 0.01, from);
    await tidy('still views');
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    const was = await spot(), b = await button('Walk forward').boundingBox();
    const on = { x: b.x + b.width / 2, y: b.y + b.height / 2 }, finger = BROWSER === 'chromium' && await p.context().newCDPSession(p); // only there can a finger be held down; elsewhere the mouse is
    if (finger) await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [on] }); else { await p.mouse.move(on.x, on.y); await p.mouse.down(); }
    await p.waitForFunction((w) => document.querySelector('[data-spot]').dataset.spot !== w, was);
    if (finger) await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); else await p.mouse.up();
    await p.waitForTimeout(500);
    const stopped = await spot();
    await p.waitForTimeout(700);
    assert.equal(await spot(), stopped, 'the walk stops when the finger is lifted');
    await tidy('walking on a phone');
  }, { size: 'phone' }),

  () => check('the 3D views are drawn when something changes, and rest when nothing does', async (p, { button }) => {
    await p.addInitScript(() => {
      window.strokes = 0;
      for (const how of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const own = WebGL2RenderingContext.prototype[how]; WebGL2RenderingContext.prototype[how] = function (...to) { window.strokes++; return own.apply(this, to); }; }
    });
    const rests = () => p.waitForFunction(async () => { const n = window.strokes; await new Promise((r) => setTimeout(r, 1000)); return n > 0 && window.strokes === n; });
    const redraws = async (what, act) => {
      const n = await p.evaluate(() => window.strokes);
      await act();
      await p.waitForFunction((was) => window.strokes > was, n, { timeout: 30_000 }).catch(() => assert.fail(`nothing was drawn after: ${what}`));
      await rests();
    };
    const drag = async () => { const r = await p.locator('.view canvas').boundingBox(), [x, y] = [r.x + r.width / 2, r.y + r.height / 3]; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 80, y + 10, { steps: 3 }); await p.mouse.up(); };
    await p.goto(`${at}/buildings/`);
    await button(/^Studio/).click(); await drawn(p); await rests(); // it has gone up, and the cursors have left
    await redraws('a drag', drag);
    await redraws('the roof off', () => button('Lift roof').click());
    await redraws('another building', () => button(/^Two-bedroom bungalow/).click());
    await redraws('walking', () => button('Walk').click());
    await redraws('a step', () => p.keyboard.press('ArrowUp', { delay: 500 }));
    await redraws('back outside', () => button('3D').click());
    await redraws('the plan and back', async () => { await button('Plan').click(); await button('3D').click(); });
    await p.goto(`${at}/objects/`);
    await button('Open the sample mug').click(); await p.locator('.log li').waitFor(); await drawn(p); await rests();
    await redraws('the wireframe', () => button('Wireframe').click());
    await redraws('the wireframe off', () => button('Wireframe').click()); // the wires are the slowest thing to draw: not left on
    await redraws('a drag of the mug', drag);
    await button('Turntable').click();
    for (let i = 0; i < 3; i++) { const n = await p.evaluate(() => window.strokes); await p.waitForFunction((was) => window.strokes > was, n); } // it goes on turning
    await button('Turntable').click(); await rests();
  }, { still: false }),

  () => check('the examples stand in the viewer, and changed numbers change the building', async (p, { button }) => {
    await p.goto(`${at}/buildings/`);
    const list = p.locator('aside.left [aria-pressed]').filter({ hasNotText: 'sample drawing' }), n = await list.count(), seen = new Set();
    for (let i = 0; i < n; i++) { await list.nth(i).click(); await list.nth(i).and(p.locator('[aria-pressed="true"]')).waitFor(); await drawn(p); seen.add(await p.locator('aside.right h1, aside.right h2').first().innerText()); }
    assert.ok(n >= 3 && seen.size === n, `${n} examples, ${seen.size} names`);
    await list.first().click();
    await p.getByRole('tab', { name: 'Numbers' }).click();
    const b = JSON.parse(await numbers(p).inputValue());
    const before = await p.locator('.view canvas').screenshot();
    await numbers(p).fill(JSON.stringify({ ...b, name: 'A changed name', levels: b.levels.map((lv) => ({ ...lv, height: lv.height * 2 })) }));
    await p.locator('h1', { hasText: 'A changed name' }).waitFor();
    await p.waitForTimeout(500);
    assert.ok(!before.equals(await p.locator('.view canvas').screenshot()), 'the 3D view did not change with the numbers');
    await numbers(p).fill('{ "name": ');
    await p.locator('[role=alert], .err').first().waitFor(); // it says what is wrong, and the building stays
    await button('Plan').click();
    await p.locator('.plan [data-room]').first().waitFor();
  }),

  () => check('buildings opened quickly, one after the other, leave the last one standing', async (p, { button }) => {
    await p.goto(`${at}/buildings/`);
    const list = p.locator('aside.left [aria-pressed]').filter({ hasNotText: 'sample drawing' }), n = await list.count();
    for (let i = 0; i < 12; i++) await list.nth(i % n).click(); // sooner than a view can be made ready; a browser keeps sixteen at once
    await list.nth(11 % n).and(p.locator('[aria-pressed="true"]')).waitFor();
    await button('Plan').click();
    await p.locator('.plan [data-room]').first().waitFor();
    await button('3D').click();
    await drawn(p);
    assert.equal(await p.locator('.view canvas').count(), 1);
  }),

  () => check('the sample drawing: rooms, corrections, acceptance and every download', async (p, { button, download, sample }) => {
    await p.goto(`${at}/buildings/`);
    await sample();
    await button('Drawing').click();
    await settled(p);
    const walls = p.locator('.sheet [data-kind="wall"]'), n = await walls.count();
    assert.ok(n > 10, `${n} walls on the drawing`);
    await walls.nth(n - 1).click({ force: true });
    await button('Delete').click();
    assert.equal(await walls.count(), n - 1);
    await button('Undo').click();
    assert.equal(await walls.count(), n);
    await p.getByRole('tab', { name: 'Check' }).click();
    await p.getByRole('textbox', { name: 'Your name' }).fill('Ama Mensah');
    await button('Accept').click();
    await p.locator('.accept', { hasText: 'Ama Mensah' }).waitFor();
    const [report] = await Promise.all([p.context().waitForEvent('page'), button('Open the report').click()]);
    await report.getByText('Ama Mensah').first().waitFor();
    await report.close();
    await button('Plan').click();
    await button('North').click();
    await p.getByRole('textbox', { name: /^North/ }).fill('-30');
    await p.keyboard.press('Enter');
    await p.locator('.north').waitFor();
    const got = { glb: await download('3D .glb'), gbxml: await download('Energy .gbxml'), xlsx: await download('Excel .xlsx'), json: await download('Download the checked reading') };
    await p.getByRole('tab', { name: 'Files' }).click();
    Object.assign(got, { dxf: await download('Download the room outlines of GROUND FLOOR PLAN as DXF'), geojson: await download('Download the room outlines of GROUND FLOOR PLAN as GeoJSON') }, STATIC ? {} : { ifc: await download('Revit .ifc') });
    if (!STATIC) {
      assert.match(got.ifc.data.toString(), /IFCSURFACESTYLE/);
      await p.getByText('What goes into the .ifc file', { exact: true }).click();
      await p.getByRole('checkbox', { name: 'Colours' }).uncheck();
      assert.doesNotMatch((await download('Revit .ifc')).data.toString(), /IFCSURFACESTYLE/);
      assert.match(got.ifc.data.toString(), /FILE_SCHEMA\(\('IFC2X3'\)\)/);
      await p.getByRole('radio', { name: 'IFC4 Reference View' }).check();
      assert.match((await download('Revit .ifc')).data.toString(), /ReferenceView_V1\.2[^]*FILE_SCHEMA\(\('IFC4'\)\)/);
    }
    const starts = { glb: /^glTF/, gbxml: /^<\?xml[^]*<gbXML[^]*G05/, xlsx: /^PK/, json: /^\{[^]*Ama Mensah/, dxf: /SECTION[^]*POLYLINE/, geojson: /FeatureCollection/, ifc: /^ISO-10303-21;[^]*IFCSPACE\(/ };
    for (const [kind, f] of Object.entries(got)) { assert.ok(f.name.endsWith(`.${kind}`), f.name); assert.match(f.data.toString('latin1'), starts[kind], f.name); }
  }),

  () => check('codes, the COBie tables and a buyer\'s requirements file', async (p, { button, tidy, download, sample }) => {
    await p.goto(`${at}/buildings/`);
    await sample();
    await p.locator('.menu > summary').click();
    await tidy('the files one can have', '.menu');
    const late = await button('What goes into them, room outlines and handover').evaluate((b) => { // the page goes there at once: were it to move later, it would move under a finger, and what is pressed next would be missed
      const top = () => document.getElementById('tab-files').getBoundingClientRect().top;
      const was = top(); b.click(); const at = top();
      return new Promise((ok) => setTimeout(() => ok({ was, at, later: top() }), 1000));
    });
    assert.ok(late.at < late.was && late.later === late.at, `where the tab is before, at once and later: ${JSON.stringify(late)}`);
    await p.getByRole('tab', { name: 'Files', selected: true }).waitFor();
    await p.getByText('Codes and handover').click();
    await p.getByRole('combobox', { name: 'Codes from' }).selectOption('uniclass');
    await p.getByRole('combobox', { name: 'Code for rooms' }).fill('SL_90_20');
    assert.match((await download('Download the COBie tables')).data.toString('latin1'), /^PK[^]*EF_25_30_25 : Doors/);
    if (!STATIC) {
      const choose = () => p.locator('.handover input[type=file]').setInputFiles(path.join(ROOT, 'public/samples/codes.ids'));
      await choose();
      await p.getByText('All 6 requirements are met.').waitFor();
      await p.getByRole('textbox', { name: 'Code for doors' }).fill('');
      await p.getByText('Out of date').waitFor();
      await choose();
      await p.getByText('1 of 6 requirements is not met.').waitFor();
      assert.match((await download('Revit .ifc')).data.toString(), /IFCCLASSIFICATIONREFERENCE\([^)]*'EF_25_30_97'/);
    }
    await tidy('codes and handover', '.handover');
    await p.reload(); // the codes are kept for the next building
    await p.getByRole('tab', { name: 'Files' }).click();
    await p.getByText('Codes and handover').click();
    await p.getByText(STATIC ? 'They go into the COBie tables.' : 'They go on each part').waitFor();
  }, { size: 'phone' }),

  () => check('two issues of a drawing are compared, and the list is downloaded', async (p, { button, tidy, download, sample }) => {
    await p.goto(`${at}/buildings/`);
    await sample();
    await button('See what a second issue of this drawing changed').click();
    await p.getByText(/^3 changes/).waitFor();
    assert.equal(await p.locator('.plan .change').count(), 2); // on the ground floor; the third is above
    await button(/moved 0.60 m up/).click();
    assert.equal(await p.locator('.plan .change[data-on]').count(), 1);
    await tidy('the changes');
    assert.match((await download('Download the list (.xlsx)')).data.toString('latin1'), /^PK/);
    await button('Compare with another issue').click(); // and with a saved reading
    await p.locator('.filebutton input').first().setInputFiles(path.join(ROOT, 'public/samples/clinic-drawing/building.json'));
    await p.getByText(/^3 changes/).waitFor();
  }, { size: 'phone' }),

  () => check('a scan of the real floor is laid on the drawing, and what differs is taken over or left', async (p, { button, tidy, download, sample }) => {
    await p.goto(`${at}/buildings/`);
    await sample();
    await p.getByRole('tab', { name: 'Changes' }).click();
    await button('Try it with a made-up one').click();
    const list = p.getByLabel('Walls that differ').getByRole('button');
    await list.first().waitFor();
    assert.equal(await list.count(), 1);
    assert.equal(await p.locator('.plan .dots').count(), 1);
    await list.first().click();
    await tidy('the scan on the plan');
    assert.match((await download('Download the list (.xlsx)')).data.toString('latin1'), /^PK/);
    await button('Move it in the model').click();
    await p.getByText('No wall differs').waitFor();
    await button('Undo the last correction').click();
    await list.first().click();
    await button('Leave as drawn').click();
    await p.getByText('1 left as drawn').waitFor();
    await button('Close this scan').click();
    await p.locator('.filebutton input').last().setInputFiles({ name: 'floor.xyz', mimeType: 'text/plain', buffer: Buffer.from('1 2 3\n') });
    await p.getByText('too few points').waitFor(); // and a file with no scan in it says so
  }, { size: 'phone' }),

  () => check('a browser that cannot draw in 3D says so, and the rest works', async (p, { button, tidy, download, sample }) => {
    await p.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...how) { return kind.startsWith('webgl') ? null : get.call(this, kind, ...how); }; });
    await p.goto(`${at}/buildings/`);
    await sample();
    await p.getByText('No 3D view in this browser').waitFor();
    await tidy('no 3D');
    assert.ok(await button('Walk').isDisabled());
    assert.match((await download('Excel .xlsx')).data.toString('latin1'), /^PK/);
    await button('Show the plan').click();
    await p.locator('.plan [data-room]').first().waitFor();
    await p.goto(`${at}/objects/`);
    await button('Open the sample mug').click();
    await p.getByText('No 3D view in this browser').waitFor();
    await tidy('no 3D for a model');
    await Promise.all([p.waitForEvent('download'), p.getByRole('link', { name: 'Download .glb' }).click()]);
  }, { size: 'phone' }),

  () => check('Objects: the sample mug opens', async (p, { button, tidy, download }) => {
    await p.goto(`${at}/objects/`);
    await button('Open the sample mug').click();
    await p.locator('.log li').waitFor();
    await drawn(p);
    for (const b of ['Turntable', 'Turntable', 'Wireframe', 'Wireframe', 'Reset view']) await button(b).click(); // on and off again: without a graphics card each picture of the wires takes seconds
    await tidy('a model in the viewer');
    const side = (n) => p.getByRole('textbox', { name: n, exact: true }), sizes = async () => Promise.all(['Width', 'Depth', 'Height'].map((n) => side(n).inputValue()));
    await p.getByText('width, depth, height as proportions').waitFor(); // a model from a photo has no size of its own
    await side('Height').fill('a hand');
    await side('Height').press('Enter');
    assert.deepEqual(await sizes(), ['', '', '']);
    await side('Height').fill('9.5');
    await side('Height').press('Tab');
    const real = await sizes();
    assert.equal(real[2], '9.5');
    assert.ok(real.every((n) => +n > 5 && +n < 20), real.join());
    await tidy('a model with its real size');
    const file = await download('Download .glb');
    assert.equal(file.name, 'sample-mug-trellis-2.glb');
    await p.locator('.right input[type=file]').setInputFiles({ name: 'mug again.glb', mimeType: 'model/gltf-binary', buffer: file.data });
    await p.locator('.log li').nth(1).waitFor();
    await p.waitForFunction((n) => document.querySelector('.truesize input')?.value === n, real[0]);
    assert.deepEqual(await sizes(), real); // the file knows its size
    await side('Width').fill('1 ft');
    await side('Width').press('Enter');
    assert.equal((await sizes())[0], '30.5');
    await p.locator('.log button:not(.linkish)').nth(1).click();
    await p.waitForFunction((n) => document.querySelector('.truesize input')?.value === n, real[0]); // each model keeps its own
  }),

  ...['desktop', 'phone'].map((size) => () => check(`an object made here goes into the building, which waits as it was left, ${size}`, async (p, { button, tidy, download }) => {
    const phone = size === 'phone', view = p.locator('.view canvas'), panel = p.getByRole('group', { name: 'Furnish' }), go = async (n) => { await p.locator('nav').getByRole('link', { name: n, exact: true }).click(); await p.locator('nav [aria-current="page"]', { hasText: n }).waitFor(); };
    const text = () => numbers(p).inputValue(), shows = async () => { await p.getByRole('tab', { name: 'Numbers' }).click(); return JSON.parse(await text()); }, tall = p.getByRole('textbox', { name: 'Height', exact: true });
    await p.addInitScript(() => { const next = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (draw) => next(function wait(t) { if (window.stopped) next(wait); else draw(t); }); });
    const put = async (slow) => { // `slow`: the view is not drawn again between a change of its size and the click, as on a slow computer
      await panel.getByText('Put it here').waitFor();
      if (slow) { await p.waitForTimeout(500); await p.evaluate(() => { window.stopped = true; }); await p.setViewportSize({ width: 1440, height: 860 }); await p.waitForTimeout(500); }
      await view.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const r = await view.boundingBox(), [x, y] = [r.x + r.width / 2, r.y + r.height * 0.7];
      if (phone) { await p.touchscreen.tap(x, y); await panel.getByRole('button', { name: 'Put it here' }).click(); } else { await p.mouse.move(x, y); await p.waitForTimeout(500); if (slow) { await p.mouse.down(); await p.mouse.move(x + 2, y + 1); await p.mouse.up(); await p.evaluate(() => { window.stopped = false; }); await p.setViewportSize({ width: 1440, height: 900 }); } else await p.mouse.click(x, y); } // a hand is never quite still
      await panel.getByRole('button', { name: 'Take out' }).waitFor();
    };
    // somebody walks in the clinic and leaves for an object
    await p.goto(`${at}/buildings/`);
    const clinic = JSON.parse(read('public/samples/clinic.json')), had = clinic.levels[1].fixtures.length;
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(JSON.stringify(clinic));
    const outside = await seen(p);
    const leave = async () => { await button('3D').click(); for (const [k, at] of (await seen(p)).entries()) assert.ok(Math.hypot(at[0] - outside[k][0], at[1] - outside[k][1]) < 1.5, `whoever comes out sees the building as before: ${at} for ${outside[k]}`); };
    await button('Walk').click();
    await p.locator('.view canvas[data-spot]').waitFor();
    const spot = () => view.getAttribute('data-spot'), door = await spot();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '202 Manager' });
    await p.waitForFunction((d) => document.querySelector('.view canvas').dataset.spot !== d, door);
    const stood = await spot(), was = await shows();
    await go('Objects');
    await p.locator('.right input[accept^=".glb,model"]').setInputFiles({ name: 'desk lamp.glb', mimeType: 'model/gltf-binary', buffer: read('public/samples/mug.glb') });
    await p.locator('.log li').waitFor();
    await drawn(p);

    // nobody knows yet how big it is
    await button('Put it in the building').click();
    await p.getByRole('alert').filter({ hasText: 'How big is it really?' }).waitFor();
    assert.ok(await tall.evaluate((e) => e === document.activeElement), 'the box for its height waits for a number');
    await tidy('an object with no size yet');
    await tall.fill('48'); await tall.press('Enter');
    await button('Put it in the building').click();
    await p.locator('.view canvas[data-spot]').waitFor();
    assert.equal(await spot(), stood, 'one stands where one stood');
    assert.deepEqual(await shows(), was, 'the building is as it was left');
    await tidy('carrying one\'s own object', '.view');
    await put();
    const { fixtures } = (await shows()).levels[1], lamp = fixtures.at(-1);
    assert.equal(fixtures.length, had + 1);
    assert.deepEqual([lamp.kind, lamp.name, lamp.h], ['model', 'desk lamp', 0.48]);
    await leave(); // the page was opened inside

    // the same one again from the list, and one that has no size: Furnish asks for it, and Objects then knows it too
    await go('Objects');
    await p.locator('.right input[accept^=".glb,model"]').setInputFiles({ name: 'stool.glb', mimeType: 'model/gltf-binary', buffer: read('public/samples/mug.glb') });
    await p.locator('.log li').nth(1).waitFor();
    await go('Buildings');
    await button('Walk').click();
    await p.getByRole('combobox', { name: 'Stand in' }).selectOption({ label: '204 Meeting room' });
    await button('Furnish').click();
    const list = panel.getByRole('combobox', { name: 'Add' });
    await list.selectOption({ label: 'stool' });
    const ask = panel.getByRole('textbox', { name: /How high is stool really/ });
    await ask.fill('high'); await ask.press('Enter');
    await tidy('an object that is asked its size', '.view');
    await ask.fill('45'); await ask.press('Enter');
    await put(!phone);
    await list.selectOption({ label: 'desk lamp' });
    await put();
    assert.deepEqual((await shows()).levels[1].fixtures.slice(had).map((f) => [f.name, f.h]), [['desk lamp', 0.48], ['stool', 0.45], ['desk lamp', 0.48]]);
    assert.ok((await download('3D .glb')).data.toString('latin1').includes('"stool"'), 'they are in the .glb');
    await leave();

    // the next visit: the objects are still there, with their sizes, and can be removed for good
    await p.goto(`${at}/objects/`);
    await p.locator('.log li').nth(1).waitFor();
    assert.equal(+await tall.inputValue(), 45);
    await tidy('the objects of an earlier visit');
    await button('Remove stool.glb').click();
    await tidy('one is about to be removed');
    await p.getByRole('button', { name: 'Keep', exact: true }).click();
    await button('Remove stool.glb').click();
    await p.getByRole('button', { name: 'Remove', exact: true }).click();
    await p.waitForFunction(() => document.querySelectorAll('.log li').length === 1);
    assert.equal(+await tall.inputValue(), 48);
    await p.waitForTimeout(500);
    await p.reload();
    await p.locator('.log li').waitFor();
    assert.equal(await p.locator('.log li').count(), 1);
  }, { size })),

  () => check('the assistant puts an object made here into a room when it is asked by name', async (p) => {
    const ask = (did, arg) => p.evaluate(([n, a]) => window.ModelShop.page[n](a), [did, arg]);
    await p.goto(`${at}/objects/`);
    for (const [i, name] of ['chair.glb', 'my mug.glb'].entries()) {
      await p.locator('.right input[accept^=".glb,model"]').setInputFiles({ name, mimeType: 'model/gltf-binary', buffer: read('public/samples/mug.glb') });
      await p.locator('.log li').nth(i).waitFor();
    }
    await p.locator('nav').getByRole('link', { name: 'Buildings', exact: true }).click();
    await p.waitForFunction(() => window.ModelShop?.page.getState().your_objects?.length === 2);
    assert.deepEqual((await ask('getState')).your_objects, ['my mug', 'chair (own)'], 'the newest first, and a chair that is not the one in the list');
    await ask('setBuilding', read('public/samples/clinic.json').toString());
    const all = async () => JSON.parse(await p.evaluate(() => JSON.stringify(window.ModelShop.page.getState({ numbers: true }).building))).levels[1].fixtures, had = (await all()).length;
    const no = await ask('furnish', { room: '201', thing: 'My mug' });
    assert.equal(no.ok, false); assert.match(no.reason, /how high "my mug" really is. Ask the visitor/);
    assert.equal((await all()).length, had);
    const yes = await ask('furnish', { room: '201', thing: 'My mug', height_m: 0.1, count: 2 });
    assert.deepEqual([yes.ok, yes.thing, yes.done, yes.now], [true, 'my mug', 2, 2]);
    for (const f of (await all()).slice(had)) assert.deepEqual([f.kind, f.name, f.h, f.up], ['model', 'my mug', 0.1, 0.75], 'on a desk');
    assert.equal((await ask('furnish', { room: '202', thing: 'my mug' })).done, 1, 'its size is known now');
    const chair = await ask('furnish', { room: '201', thing: 'chair (own)', height_m: 0.9 });
    assert.equal(chair.ok, true); assert.equal((await all()).at(-1).kind, 'model');
    assert.equal((await ask('furnish', { room: '201', thing: 'my mug', count: 2, take_out: true })).now, 0);
    for (let i = 0; i < 4; i++) await ask('undo');
    assert.equal((await all()).length, had);
  }),

  ...['desktop', 'phone'].map((size) => () => check(`a small object stands on the table that one looks at, and goes where that goes, ${size}`, async (p, { button, tidy, download }) => {
    const phone = size === 'phone', view = p.locator('.view canvas'), panel = p.getByRole('group', { name: 'Furnish' }), act = (n) => panel.getByRole('button', { name: n, exact: true }).click();
    const room = { name: 'A room with a table', wallThickness: 0.2, levels: [{ name: 'Ground', height: 2.7, outline: [[0, 0], [6, 0], [6, 5], [0, 5]], openings: [{ wall: 0, kind: 'door', at: 0.5, width: 0.9, height: 2.1 }], fixtures: [{ kind: 'table', at: [3, 2.5], size: [3, 1.8] }] }] };
    const things = async () => JSON.parse(await numbers(p).inputValue()).levels[0].fixtures ?? [], near = (a, b, what) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.002, `${what}: ${a} and not ${b}`);
    await p.goto(`${at}/buildings/`);
    await p.getByRole('tab', { name: 'Numbers' }).click();
    await numbers(p).fill(JSON.stringify(room));
    await p.locator('nav').getByRole('link', { name: 'Objects', exact: true }).click();
    await p.locator('.right input[accept^=".glb,model"]').setInputFiles({ name: 'mug.glb', mimeType: 'model/gltf-binary', buffer: read('public/samples/mug.glb') });
    await p.locator('.log li').waitFor();
    const tall = p.getByRole('textbox', { name: 'Height', exact: true });
    await tall.fill('30'); await tall.press('Enter');
    await button('Put it in the building').click();
    await p.locator('.view canvas[data-spot]').waitFor();
    await view.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const r = await view.boundingBox(), [x, y] = [r.x + r.width / 2, r.y + r.height * 0.92];
    if (phone) { await p.touchscreen.tap(x, y); await act('Put it here'); } else { await p.mouse.move(x, y); await p.waitForTimeout(500); await p.mouse.click(x, y); }
    await panel.getByRole('button', { name: 'Take out' }).waitFor();
    const [table, mug] = await things();
    assert.equal(mug?.up, 0.75, `${JSON.stringify(mug)} is on the table`);
    await tidy('an object on a table', '.view');
    if (!STATIC) { // in the file for Revit with its own shape, not as a box
      const ifc = (await download('Revit .ifc')).data.toString(), faces = ifc.match(/=IFCFACE\(/g)?.length ?? 0;
      assert.ok(/IFCFACEBASEDSURFACEMODEL/.test(ifc) && faces > 1000 && faces <= 6000, `${faces} faces`);
      assert.match(ifc, /IFCFURNISHINGELEMENT\([^;]*'mug 2'/);
    }

    // the table is moved, turned and taken out, and what is on it with it
    await button('Plan').click();
    const plan = p.locator('.plan'), on = (n) => plan.getByRole('button', { name: n });
    await on(/^Table/).focus(); await p.keyboard.press('ArrowLeft');
    let [t, m] = await things();
    near(t.at, [table.at[0] - 0.1, table.at[1]], 'the table went left');
    near(m.at, [mug.at[0] - 0.1, mug.at[1]], 'and the mug with it');
    await act('Turn');
    [t, m] = await things();
    assert.equal(t.rot, 90);
    near([m.at[0] - t.at[0], m.at[1] - t.at[1]], [table.at[1] - mug.at[1], mug.at[0] - table.at[0]], 'the mug is where it was on the table');
    await tidy('an object on a table, on the plan', '.view');
    await act('Take out');
    assert.deepEqual(await things(), []);
    await act('Undo'); await act('Undo'); await act('Undo');
    assert.deepEqual(await things(), [table, mug]);

    // off the table, and on it again
    if (phone) return;
    const drag = async (by) => { const b = await on(/^mug/).boundingBox(), [x, y] = [b.x + b.width / 2, b.y + b.height / 2]; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, y + by / 2, { steps: 4 }); await p.mouse.move(x, y + by, { steps: 4 }); await p.mouse.up(); };
    const metre = (await on(/^Table/).boundingBox()).width / 3;
    await drag(-1.6 * metre);
    assert.equal((await things())[1].up, undefined, 'it is on the floor');
    await drag(1.6 * metre);
    assert.equal((await things())[1].up, 0.75, 'it is on the table');
  }, { size })),

  () => check('the assistant opens and closes', async (p, { tidy }) => {
    await p.goto(`${at}/buildings/`);
    await p.locator('.assistant > summary').click();
    await p.getByRole('region', { name: 'Ask Model Shop' }).waitFor();
    await p.getByText('What is an API key').waitFor(); // it has loaded
    await tidy('the assistant', '.assistant');
    await p.locator('.assistant > summary').click();
    await p.getByRole('region', { name: 'Ask Model Shop' }).waitFor({ state: 'hidden' });
  }, { size: 'phone' }),

  () => check('a capture of the real building stands beside the model, is measured, walked in and replaced', async (p, { button, download, sample, tidy }) => {
    await p.goto(`${at}/buildings/`);
    const files = [];
    for (const name of [/^Studio/, /^Two-bedroom bungalow/]) { // our own models stand in for captures: their sizes are known
      await button(name).click(); await drawn(p);
      const d = await download(/^3D \.glb/); files.push({ name: d.name, mimeType: 'model/gltf-binary', buffer: d.data });
    }
    await sample();
    await p.getByRole('tab', { name: 'Changes' }).click();
    const panel = p.locator('.captures'), one = p.locator('.capture'), size = async () => (await one.locator('.num').first().textContent()).match(/[\d.]+/g).map(Number);
    await panel.locator('.filebutton input').setInputFiles(files[0]);
    await one.waitFor();
    const [w, d] = await size();
    assert.ok(Math.abs(w - 6.3) < 0.5 && Math.abs(d - 4.3) < 0.5, `the studio measures ${w} by ${d} m`);
    await one.getByText('Move it, turn it, or check its size').click();
    const right = one.getByLabel('Right'), stood = await right.inputValue();
    assert.ok(Number(stood) > 18 + 3, `it stands clear of the clinic, at ${stood} m`);

    // a tape across it: two clicks, then what the tape said
    await panel.getByLabel('Show the model').uncheck();
    await one.getByRole('button', { name: 'Measure the same thing here' }).click();
    const { x, y, width, height } = await p.locator('.view canvas').boundingBox(), readout = p.locator('.sizes');
    await readout.getByText('click two points').waitFor(); await p.waitForTimeout(600);
    await p.evaluate(() => addEventListener('pointerdown', (e) => { window.mouse = e.pointerId; }, { once: true, capture: true })); // each browser gives the mouse a number of its own
    await p.mouse.click(x + width / 2 - 40, y + height / 2);
    await readout.getByText('the second point').waitFor();
    await p.mouse.click(x + width / 2 + 40, y + height / 2);
    const long = Number((await readout.getByText('between the two points').textContent()).match(/[\d.]+/)[0]);
    assert.ok(long > 0.3 && long < 6, `${long} m`);
    // two more, quicker than the view is drawn again: the first of them is not forgotten
    await p.locator('.view canvas').evaluate((c, [x, y]) => { for (const dx of [-60, 60]) for (const [Kind, name] of [[PointerEvent, 'pointerdown'], [PointerEvent, 'pointerup'], [MouseEvent, 'click']]) c.dispatchEvent(new Kind(name, { bubbles: true, clientX: x + dx, clientY: y, pointerId: window.mouse, button: 0 })); }, [x + width / 2, y + height / 2]);
    await p.waitForFunction((was) => { const m = document.querySelector('.sizes').textContent.match(/^([\d.]+) m between/); return m && Number(m[1]) > 1.2 * was; }, long);
    const now = Number((await readout.getByText('between the two points').textContent()).match(/[\d.]+/)[0]);
    await one.getByLabel('On your tape').fill((2 * now).toFixed(2)); await one.getByLabel('On your tape').press('Enter');
    await p.waitForFunction((was) => Number(document.querySelector('.capture .num').textContent.match(/[\d.]+/)[0]) > 1.9 * was, w);

    await one.getByRole('button', { name: 'Walk in it' }).click();
    await readout.getByText(`In ${files[0].name}`).waitFor();
    await p.getByLabel('Stand in').selectOption({ label: files[0].name });
    await button('3D').click();

    // another building in its place: where it stands stays as it was
    await one.locator('.filelink input').setInputFiles(files[1]);
    await one.getByText('The newer capture stands where the old one stood').waitFor();
    assert.equal(await right.inputValue(), stood);
    assert.ok((await size())[0] > 11);
    await p.evaluate(() => { scrollTo(0, 0); for (const r of document.querySelectorAll('.rail')) r.scrollTo(0, 0); });
    await tidy('a capture', '.rail.right');
    await one.getByRole('button', { name: 'Take it out' }).click();
    await one.waitFor({ state: 'detached' });
  }),

  // a stand-in for the visitor's own model: it does the first thing it is asked, and only says that it did the second
  () => check('the line under an answer says what the assistant really did', async (p) => {
    const { sent, ask } = await standIn(p, '/buildings/', [{ tool: ['website_set_view', { roof: false }] }, { text: 'The roof is off.' }, { text: 'I have put the roof back on.' }, { tool: ['website_get_building', {}] }, { text: 'It is a studio.' }, { text: 'It has 2 doors.' }]);
    assert.equal(await ask('Take the roof off', 0), 'On the page: took the roof off.');
    await p.locator('button[aria-pressed=true]', { hasText: 'Lift roof' }).waitFor();
    assert.equal(await ask('Put it back', 1), 'On the page: nothing changed, and nothing was looked up for this answer.');
    assert.equal(await ask('What is it?', 2), 'On the page: nothing changed.');
    assert.equal(await ask('How many doors?', 3), 'On the page: nothing changed, and nothing was looked up for this answer. Its numbers may be guesses: ask again, or look at the page.');
    assert.equal(await p.locator('#ns-msgs > :last-child').getAttribute('class'), 'assistant-receipt'); // under the answer, not over it
    assert.equal(sent.length, 6);
  }),

  () => check('asked on another page, the assistant opens Buildings and goes on', async (p) => {
    const { ask } = await standIn(p, '/how-it-works/', [{ tool: ['website_show_sample', { name: 'Two-bedroom bungalow, 12 by 8 m' }] }, { tool: ['website_take_to', { place: 'Kitchen' }] }, { text: 'Follow the arrows.' }]);
    assert.match(await ask('Show me the bungalow and take me to its kitchen', 0), /^On the page: opened Buildings, then showed Two-bedroom bungalow, 12 by 8 m, then showed the way to Kitchen(, \d+ m along the arrows)?\.$/); // no metres when the walk starts in it
    await p.getByRole('heading', { name: 'Two-bedroom bungalow' }).waitFor();
    await p.locator('nav [aria-current=page]', { hasText: 'Buildings' }).waitFor();
    assert.equal(await p.locator('#ns-msgs').getByText('Show me the bungalow').count(), 1); // the chat is as it was
  }),

  () => check('a plan said in words is drawn, changed and walked', async (p, { button, tidy }) => {
    const flat = (kitchen) => ({ asked: 'A flat for two with an open kitchen', name: 'Flat for two', floors: [{ rooms: [
      { name: 'Living room', x: 0, y: 0, width: 5, depth: 4 }, { name: 'Kitchen', x: 5, y: 0, width: kitchen, depth: 4 }, { name: 'Hall', x: 0, y: 4, width: 8, depth: 1.4 }, { name: 'Bedroom', x: 0, y: 5.4, width: 5, depth: 3.5 }, { name: 'Bathroom', x: 5, y: 5.4, width: 3, depth: 3.5 },
    ], doors: [{ from: 'Living room', to: 'Kitchen', open: true }] }] });
    const { ask, sent } = await standIn(p, '/buildings/', [
      { tool: ['website_draw_rooms', flat(2)] }, { tool: ['website_draw_rooms', flat(3)] }, { text: 'Drawn.' }, // the first leaves a place beside the kitchen empty, which is no fault: the hall is longer than the two
      { tool: ['website_take_to', { place: 'Kitchen' }] }, { text: 'Follow the arrows.' },
      { tool: ['website_undo', {}] }, { text: 'The other one is back.' },
      { tool: ['website_draw_rooms', { asked: 'An office for six, and show me the way to the store', name: 'Small office', floors: [{ rooms: [{ name: 'Office', width: 5, depth: 4 }, { name: 'Meeting room', width: 4, depth: 4 }, { name: 'Kitchen', width: 3, depth: 3 }, { name: 'Toilet', width: 1.6, depth: 2 }, { name: 'Store', width: 2, depth: 3 }] }] }] }, { text: 'Drawn.' },
    ]);
    assert.equal(await ask('A flat for two with an open kitchen', 0), 'On the page: drew Flat for two, 5 rooms, then drew Flat for two, 5 rooms. Link to this building');
    assert.match(await p.getByRole('link', { name: 'Link to this building' }).getAttribute('href'), /#draw=Flat\+for\+two\/Living\+room,5,4,0,0;Kitchen,3,4,5,0;/); // the second, and from the page: a model forgets it, or makes one up
    await p.getByRole('heading', { name: 'Flat for two' }).waitFor();
    assert.equal(await p.locator('.right').getByText('Drawn by the assistant from your words').count(), 1);
    assert.match(await p.locator('.right').innerText(), /Kitchen\s+12\.\d m²[\s\S]*Living room\s+20\.\d m²/);
    assert.match(JSON.stringify(sent.at(-1)), /Front door: assumed in Hall/); // the model can say what nobody asked for
    await p.locator('.assistant > summary').click(); // the chat lies over the page on a screen of this width
    await tidy('a building drawn from words');
    await p.locator('.assistant > summary').click();
    assert.match(await ask('Take me to the kitchen', 1), /^On the page: showed the way to Kitchen, \d+ m along the arrows\.$/);
    assert.match(JSON.stringify(sent.at(-1)), /The arrows on the floor lead from (Living room|Hall) to Kitchen\. Walk \d+ m\./); // so that the model does not say they are in the kitchen already
    await p.getByText(/Living room, Ground floor|Hall, Ground floor/).first().waitFor();
    await button('3D').click();
    assert.equal(await ask('Undo that', 2), 'On the page: undid the last change.');
    assert.equal(await p.getByText('What was assumed').count(), 0);
    assert.match(await ask('An office for six, and show me the way to the store', 3), /^On the page: drew Small office, 6 rooms, and showed the way to Store, \d+ m along the arrows\. Link to this building$/); // with the hall that was added; only which rooms and how large: their places are found, and the page leads the way by itself
    await p.locator('.assistant > summary').click();
    await p.getByText(/^(Hall|Office), Ground floor/).first().waitFor();
    await button('3D').click();
    await p.getByText('What was assumed').click();
    await p.getByText('Added to lead to the other rooms: a hall.').waitFor();
  }),
  () => check('a building goes into a link, and whoever opens it has the same one', async (p, { button, tidy }) => {
    await p.addInitScript(() => { // what is copied, without asking this computer for its clipboard
      let refuse = false;
      Object.defineProperty(navigator, 'clipboard', { value: { write: async ([item]) => { const text = await (await item.getType('text/plain')).text(); if (refuse) throw new Error('not allowed'); window.copied = text; } } });
      window.refuseCopy = () => { refuse = true; };
    });
    await p.goto(`${at}/`);
    await button(/Two-storey house/).click();
    await p.getByRole('heading', { name: 'Two-storey house' }).waitFor();
    const copy = async () => { await p.locator('.menu > summary').click(); await button('Link to copy').click(); };
    await copy();
    await p.getByText('The link is copied.').waitFor();
    await tidy('a link is copied');
    const link = await p.evaluate(() => window.copied), hash = link.slice(link.indexOf('#'));
    assert.ok(link.startsWith(STATIC ? `${at}/#b=` : 'https://elikplimsunu.github.io/model-shop/#b='), link.slice(0, 80)); // nobody else can open an address on this computer
    await p.evaluate(() => window.refuseCopy());
    await copy();
    assert.equal(await p.getByLabel('The link', { exact: true }).inputValue(), link); // a browser that does not allow it: to be copied by hand
    const rooms = () => p.locator('.right .rooms, .right .outlines').first().innerText(), was = await rooms();
    await p.goto(`${at}/objects/`);
    await p.goto(`${at}/${hash}`);
    await p.getByText('From a link that somebody sent').first().waitFor();
    assert.match(await p.getByRole('heading', { level: 1 }).innerText(), /^Two-storey house/);
    assert.equal(await rooms(), was);
    await button(/^Two-bedroom bungalow/).click(); // another building is chosen: the address lets go of the one that was sent
    await p.waitForFunction(() => location.hash === '');
    await p.evaluate((h) => { location.hash = h; }, `${hash.slice(0, -60)}`);
    await p.getByRole('alert').getByText('This link is not whole').waitFor();
    await tidy('a link that was cut off');
    await p.evaluate(() => { location.hash = '#draw=Flat+for+two/Living+room,5,4;Kitchen,3,4;Bedroom,4,3.5;Bathroom,2,3.5;open:Kitchen,Living+room'; });
    await p.getByRole('heading', { name: 'Flat for two' }).waitFor();
    await p.getByText('Added to lead to the other rooms: a hall.').waitFor(); // whoever opens it reads at once what nobody asked for
    assert.equal(await p.getByText('This link is not whole').count(), 0);
    await tidy('a plan that came in a link');
  }),
];

/** A drawing as the app on a computer reads it with no AI. */
const readByApp = (from) => {
  const d = mkdtempSync(path.join(tmp, 'app-'));
  copyFileSync(from, path.join(d, `input${path.extname(from)}`));
  writeFileSync(path.join(d, 'name.txt'), path.basename(from));
  execFileSync('uv', ['run', '--quiet', 'tools/read_drawing.py', d, '--lines', '--yes'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  const { source, ...b } = JSON.parse(readFileSync(path.join(d, 'building.json'), 'utf8'));
  return { ...b, source: { ...source, read: '' } };
};
if (STATIC) checks.push(
  () => check('the assistant of another website has a building drawn here, and hands on the link', async (p) => {
    const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Plot for sale</title><main><h1>Plot for sale</h1><details class="assistant"><summary>Ask</summary><section id="agent-app"></section></details></main>
      <script type="module">const { boot } = await import('./runtime/index.js'); await boot('#agent-app', { originUrl: new URL('./', location).href, sandboxWorkerUrl: new URL('runtime/sandbox-worker.js', location).href }); document.title = 'ready';</script>`;
    const ours = `${at}/model_shop`, own = { // a seller of land, with an assistant of its own that knows ours
      '/': page,
      '/agent-manifest.json': { brand: 'Plot for sale', networks: [{ name: 'plot', front_man: 'seller', hocon: './plot.network.json', description: 'Ask about the plot.', sample_queries: [] }], llm_router: { base_url: 'https://model.test/v1', mock: false, byok_router: 'https://model.test/v1' }, allowed_peers: [new URL(at).origin], peer_policy: { mode: 'closed', deny_origins: [] }, deployment: { mode: 'static', direct_byok: true } },
      '/plot.network.json': { metadata: { description: 'A plot' }, llm_config: { model_name: 'stand-in' }, max_steps: 6, cruse: { version: 1 }, link_labels: { [ours]: 'Model Shop' }, tools: [{ name: 'seller', function: { description: 'Answers about the plot.' }, instructions: 'You sell a plot. Ask model_shop_model_shop to draw what somebody would build on it.', tools: [ours] }] },
    };
    const [s, there] = await listen((q, r) => { const at = new URL(q.url, 'http://x').pathname, f = path.join(ROOT, 'public', at), mine = own[at]; if (mine) return r.writeHead(200, { 'Content-Type': at === '/' ? 'text/html' : 'application/json' }).end(at === '/' ? mine : JSON.stringify(mine)); const ok = at.startsWith('/runtime/') && existsSync(f); r.writeHead(ok ? 200 : 204, { 'Content-Type': 'text/javascript' }).end(ok ? readFileSync(f) : ''); });
    stop.push(() => s.close());
    const site = there.replace('127.0.0.1', 'localhost'), asks = [], link = `${at}/#draw=Cabin/Living+room,5,4;Bedroom,3.5,4;Bathroom,2,4`;
    const says = [
      { tool: ['model_shop_model_shop', { request: 'Draw a cabin: living room, one bedroom, a bathroom.' }] },
      { tool: ['website_draw_rooms', { asked: 'Draw a cabin: living room, one bedroom, a bathroom.', name: 'Cabin', floors: [{ rooms: [{ name: 'Living room', width: 5, depth: 4 }, { name: 'Bedroom', width: 3.5, depth: 4 }, { name: 'Bathroom', width: 2, depth: 4 }] }] }] },
      { text: `A cabin of 11 by 4.5 m: ${link}` }, { text: `It fits on the plot. [See it in 3D](${link})` },
    ];
    await p.route('https://model.test/**', (r) => {
      const head = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: head });
      if (!r.request().url().endsWith('/chat/completions')) return r.fulfill({ headers: head, json: { data: [{ id: 'stand-in' }] } });
      asks.push(r.request().postDataJSON());
      const { tool, text = '' } = says[asks.length - 1];
      return r.fulfill({ headers: head, contentType: 'text/event-stream', body: `data: ${JSON.stringify({ model: 'stand-in', choices: [{ index: 0, finish_reason: tool ? 'tool_calls' : 'stop', delta: { role: 'assistant', content: text, ...(tool && { tool_calls: [{ index: 0, id: `call-${asks.length}`, type: 'function', function: { name: tool[0], arguments: JSON.stringify(tool[1]) } }] }) } }] })}\n\ndata: [DONE]\n\n` });
    });
    const ready = async () => { await p.waitForFunction(() => document.title === 'ready'); await p.locator('.assistant > summary').click(); };
    await p.evaluate((to) => { location.href = to; }, `${site}/`);
    await ready();
    await p.getByText('Advanced settings (optional)').click();
    await p.locator('#ns-key').fill('stand-in');
    await p.locator('#ns-router').fill('https://model.test/v1');
    await p.locator('#ns-model').fill('stand-in');
    await Promise.all([p.waitForEvent('load'), p.locator('#ns-apply').click()]);
    await ready();
    const before = [];
    p.on('request', (r) => before.push(r.url()));
    await p.locator('#ns-input').fill('What could I build there?');
    await p.locator('#ns-input').press('Enter');
    await p.getByText('Contact Model Shop on your behalf?').waitFor();
    assert.ok(!before.some((u) => u.startsWith(at)), 'it asked before it contacted us');
    await p.locator('.ns-consent').getByRole('button', { name: /^Allow/ }).first().click();
    const a = p.getByRole('link', { name: 'See it in 3D' });
    await a.waitFor();
    const told = JSON.stringify(asks[2].messages);
    assert.ok(told.includes(link), told.slice(-1500)); // the link is from us, not from the model
    assert.deepEqual(asks[1].tools.map((t) => t.function.name).filter((n) => n.startsWith('website_')), ['website_draw_rooms']); // and that is all that anybody else can use
    assert.equal(await a.getAttribute('href'), link);
    await p.goto(link);
    await p.getByRole('heading', { name: 'Cabin' }).waitFor();
  }),
  () => check('a drawing is read inside the tab with the internet off, as the app on a computer reads it', async (p, { button, tidy }) => {
    const dxf = path.join(tmp, 'clinic.dxf'), choose = p.locator('.left .drop input'), said = p.locator('.left .reader');
    execFileSync('uv', ['run', '--quiet', 'tools/draw_building.py', 'public/samples/clinic.json', dxf], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    await p.goto(`${at}/buildings/`);
    await tidy('before a drawing is chosen');
    await choose.setInputFiles({ name: 'plan.dwg', mimeType: 'application/octet-stream', buffer: Buffer.from('AC1032 and more') });
    await said.getByText('That is a DWG').waitFor();
    await choose.setInputFiles(dxf); // brings the reader, and what only a DXF needs
    await said.getByText('Now look it over.').waitFor();
    const sent = [];
    p.on('request', (r) => { if (!/^(blob|data):/.test(r.url())) sent.push(r.url()); });
    if (BROWSER === 'webkit') await p.route(/^http/, (r) => r.abort()); else await p.context().setOffline(true); // "offline" there also shuts off the files a person chooses
    const files = [dxf, ...['public/samples/clinic-drawing/input.pdf', 'benchmark/drawings/08-plain.pdf', 'benchmark/drawings/03-busy.pdf'].map((f) => path.join(ROOT, f))]; // 08: corners that the browser's older geometry library fails on
    for (const f of files) {
      await choose.setInputFiles(f);
      await said.getByText('Now look it over.').waitFor({ state: 'hidden' });
      await said.getByText('Now look it over.').waitFor();
      await p.getByRole('tab', { name: 'Numbers' }).click();
      const { source, ...b } = JSON.parse(await numbers(p).inputValue());
      assert.deepEqual({ ...b, source: { ...source, read: '' } }, readByApp(f), path.basename(f));
    }
    await button('Drawing').click();
    await p.waitForFunction(() => [...document.querySelectorAll('.view image, .view img')].some((i) => /^blob:/.test(i.getAttribute('href') ?? i.src))); // the plan itself, from memory
    await tidy('a drawing read in the tab');
    await choose.setInputFiles(path.join(ROOT, 'benchmark/drawings/01-outlined.pdf')); // its words are shapes
    await said.getByText('holds its numbers as shapes').waitFor();
    assert.deepEqual(sent, []);
  }),
  () => check('a reader that does not load says so, and where the drawing is', async (p, { button, tidy }) => {
    await p.route('**/pyodide.asm.wasm', (r) => r.abort());
    await p.goto(`${at}/buildings/`);
    await button('Fetch it now').click();
    await p.locator('.left .err').getByText('Your file has not left this computer').waitFor();
    await tidy('the reader did not load');
    await p.unroute('**/pyodide.asm.wasm');
    await button('Fetch it now').click();
    await p.getByText('The reader is in this tab now').waitFor();
  }, { size: 'phone', refused: 'ERR_FAILED' }),
);

if (!STATIC) checks.push(
  () => check('several photos of one object make one model', async (p, { button, tidy }) => {
    const mug = read('public/samples/mug.jpg'), photo = (name, turn) => ({ name, mimeType: 'image/jpeg', buffer: turn ? Buffer.concat([mug.subarray(0, 2), Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex'), mug.subarray(2)]) : mug });
    const first = p.locator('.drop input[type=file]'), by = p.getByRole('combobox', { name: '3D model by' });
    await p.goto(`${at}/objects/`);
    await first.setInputFiles(photo('front.jpg', true));
    await p.getByText('From one photo the back is a guess').waitFor();
    await p.locator('.sides .add-side input').setInputFiles([photo('left.jpg'), photo('back.jpg'), photo('right.jpg'), photo('top.jpg')]);
    await p.getByText('4 photos at most').waitFor();
    assert.equal(await p.locator('.sides img').count(), 3);
    await button('Remove side 4').click();
    assert.equal(await by.inputValue(), 'trellis1'); // the only one that reads several
    assert.ok(await by.isDisabled());
    await tidy('three photos of one object');
    await button(/^Generate model/).click();
    await p.locator('.log li').first().waitFor();
    await p.locator('.log .meta').getByText('3 photos').waitFor();
    const forms = await Promise.all(sent.filter((s) => s.type?.startsWith('multipart/')).map((s) => new Response(s.body, { headers: { 'content-type': s.type } }).formData()));
    const photos = forms.map((f) => f.getAll('photo')).find((f) => f.length === 3); // other checks run at the same time and send to the same stand-in
    assert.ok(photos, 'nothing sent holds three photos');
    const got = await Promise.all(photos.map((f) => f.arrayBuffer().then((b) => Buffer.from(b))));
    const size = (b) => { for (let i = 2; ; i += 2 + b.readUInt16BE(i + 2)) if ([0xc0, 0xc2].includes(b[i + 1])) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; };
    assert.deepEqual(size(got[0]), size(mug).reverse()); // a phone's note of which way is up was followed
    assert.deepEqual(size(got[1]), size(mug));
    await first.setInputFiles(photo('one.jpg'));
    assert.equal(await p.locator('.sides img').count(), 0); // a new object, so the old sides go
    assert.equal(await by.inputValue(), 'trellis2');
  }, { size: 'phone' }),
  () => check('a photo and a description become models', async (p, { button }) => {
    await p.goto(`${at}/objects/`);
    await p.locator('.drop input[type=file]').setInputFiles(path.join(ROOT, 'public/samples/mug.jpg'));
    await button(/^Generate model/).click();
    await p.locator('.log li').first().waitFor();
    await p.getByRole('tab', { name: 'From a description' }).click();
    await p.getByRole('textbox').first().fill('A plain white mug');
    await button(/^Make picture/).click();
    await button(/^Generate model/).click();
    await p.locator('nav').getByRole('link', { name: 'Buildings' }).click(); // leaving the page must not lose the job
    await p.locator('nav').getByRole('link', { name: 'Objects' }).click();
    await p.locator('.log li').nth(1).waitFor();
    await drawn(p);
  }),

  async () => { for (const size of ['desktop', 'phone']) await check(`a drawing set is uploaded, read by the stand-in model and corrected, then deleted, ${size}`, async (p, { button, tidy }) => {
    await p.goto(`${at}/buildings/`);
    if (size === 'phone') await p.getByText('This drawing must not leave').click(); // and here with no AI at all
    await p.locator('.drop input[type=file]').setInputFiles(PDF);
    await button(/^Read 2 floors/).click({ timeout: 60_000 });
    await p.getByRole('tab', { name: 'Check' }).click({ timeout: 90_000 });
    await button('Drawing').click();
    await p.locator('.sheet image').waitFor();
    const walls = p.locator('.sheet [data-kind="wall"]'), n = await walls.count();
    await button('Draw a wall').click();
    await p.locator('.sheet').scrollIntoViewIfNeeded();
    await settled(p);
    const s = await p.locator('.sheet image').boundingBox(), to = (x, y) => [s.x + s.width * x, s.y + s.height * y];
    await p.mouse.move(...to(.2, .45)); await p.mouse.down(); await p.mouse.move(...to(.3, .45), { steps: 4 }); await p.mouse.up();
    await p.waitForFunction((k) => document.querySelectorAll('.sheet [data-kind="wall"]').length === k, n + 1);
    await tidy('a wall drawn');
    await p.waitForTimeout(1500); // corrections are kept a moment later
    await p.reload();
    await p.getByRole('tab', { name: 'Check' }).waitFor();
    await button('Drawing').click();
    await p.locator('.sheet image').waitFor();
    assert.equal(await walls.count(), n + 1, 'the drawn wall after a reload');
    await p.getByText(/^Kept on this computer/).click();
    const mine = button(`Delete ${path.basename(PDF)}`);
    await mine.first().click(); // the newest is listed first
    await button('Delete for good').click();
    await p.getByText('Choose a drawing set').waitFor();
  }, { size }); }, // one after the other: each deletes the newest drawing in the list

  () => check('a DXF is read on this computer alone, and a DWG is told how to become one', async (p, { button }) => {
    const dxf = path.join(tmp, `clinic ${process.pid}.dxf`), dwg = path.join(tmp, `clinic ${process.pid}.dwg`), file = p.locator('.drop input[type=file]');
    execFileSync('uv', ['run', '--quiet', 'tools/draw_building.py', 'public/samples/clinic.json', dxf], { cwd: ROOT });
    writeFileSync(dwg, 'AC1032\0\0\0');
    await p.goto(`${at}/buildings/`);
    await p.getByLabel('This drawing must not leave this computer').check();
    await file.setInputFiles(dwg);
    await p.getByText(/closed format.*DXFOUT/).waitFor();
    await file.setInputFiles(dxf);
    await button(/^Read 2 floors/).click({ timeout: 90_000 });
    await p.getByText('Now look it over.').waitFor({ timeout: 90_000 });
    const { drawings } = await (await p.request.get(`${at}/api/read-drawing?kept=1`)).json(), d = drawings.find((x) => x.name === path.basename(dxf));
    const { building, sent } = await (await p.request.get(`${at}/api/read-drawing?id=${d.id}`)).json(), clinic = JSON.parse(read('public/samples/clinic.json'));
    const count = (b) => b.levels.map((l) => [l.outline.length, l.walls.length, l.openings.length, l.rooms.length]);
    assert.deepEqual(count(building), count(clinic));
    assert.deepEqual([sent, building.source.type], [{}, 'DXF']);
    await p.request.delete(`${at}/api/read-drawing?id=${d.id}`, { headers: { Origin: at } });
  }, { refused: 400 }),
  () => check('two buildings and a broken file sent to Projects at once are read, corrected, put together and opened again', async (p, { button, tidy }) => {
    const [a, b, bad] = ['north', 'south', 'broken'].map((n) => path.join(tmp, `${n} ${process.pid}.pdf`)), base = (f) => path.basename(f), stem = (f) => path.basename(f, '.pdf');
    for (const f of [a, b]) writeFileSync(f, readFileSync(PDF));
    writeFileSync(bad, 'not a drawing');
    await p.goto(`${at}/projects/`);
    await p.getByLabel('This drawing must not leave this computer').check();
    await p.locator('.drop input[type=file]').setInputFiles([a, bad, b]);
    const project = (n) => p.getByRole('group', { name: n, exact: true }), link = (f) => p.getByRole('link', { name: base(f), exact: true });
    for (const f of [a, b]) await link(f).waitFor({ timeout: 120_000 }); // no question about floors: reading here is free
    await p.locator('.failed').getByText(base(bad)).waitFor();
    await tidy('two buildings and one that failed');
    for (const f of [a, b]) {
      await link(f).click();
      await p.waitForFunction(() => /"sheet"/.test(document.querySelector('.spec')?.value)); // a drawing that has just opened turns to Check by itself
      await p.getByRole('tab', { name: 'Numbers' }).click();
      const now = await numbers(p).inputValue(), next = JSON.parse(now);
      next.levels[0].height = f === a ? 2.95 : 2.85;
      await numbers(p).fill(JSON.stringify(next));
      await p.waitForTimeout(1500); // kept a moment after the last key
      await p.getByRole('link', { name: 'Projects' }).click();
      await project(stem(f)).getByRole('button', { name: '2 versions' }).waitFor();
    }
    await button(`More for ${base(b)}: move or delete`).click();
    await p.getByLabel('Belongs to').selectOption({ label: stem(a) });
    await project(stem(a)).getByRole('link', { name: base(b), exact: true }).waitFor();
    await p.reload(); // nothing of this is in the page's own memory
    await button(`Rename ${stem(a)}`).click();
    await p.getByLabel(`A name for ${stem(a)}`).fill(`Two wings ${process.pid}`);
    await button('Save').click();
    const mine = project(`Two wings ${process.pid}`);
    await mine.getByRole('button', { name: '2 versions' }).first().click();
    await p.getByRole('link', { name: /^Open version 1 of/ }).waitFor();
    await tidy('the versions');
    await p.getByRole('link', { name: `Open version 1 of ${base(b)}` }).or(p.getByRole('link', { name: `Open version 1 of ${base(a)}` })).click();
    await p.getByText('Version 1 of 2').waitFor();
    await p.getByRole('tab', { name: 'Numbers' }).click();
    assert.equal(JSON.parse(await numbers(p).inputValue()).levels[0].height, 3, 'the first version as it was read');
    await button('Make it the newest again').click();
    await p.waitForTimeout(800);
    await p.getByRole('link', { name: 'Projects' }).click();
    await mine.getByRole('button', { name: '3 versions' }).waitFor();
    await mine.getByRole('button', { name: 'Download' }).first().click();
    await Promise.all([p.waitForEvent('download'), button(/^Download .* as \.xlsx$/).click()]);
    await button('History').or(p.getByRole('link', { name: 'History' })).click();
    await p.locator('.history li').getByText(new RegExp(`downloaded (north|south) ${process.pid}\\.pdf as \\.xlsx`)).waitFor(); // not the first line: other checks write in the same history
    await tidy('the history');
    const { projects } = await (await p.request.get(`${at}/api/projects`)).json();
    for (const d of projects.find((x) => x.name === `Two wings ${process.pid}`).drawings) await p.request.delete(`${at}/api/read-drawing?id=${d.id}`, { headers: { Origin: at } });
  }, { refused: 400 }),
  () => check('five drawings and a broken one are sent at once, wait in line, and each comes out right', async (p, { button, tidy }) => {
    const names = [1, 2, 3, 4, 5].map((n) => path.join(tmp, `in line ${process.pid} ${n}.pdf`)), bad = path.join(tmp, `in line ${process.pid} broken.pdf`);
    for (const f of names) writeFileSync(f, readFileSync(PDF));
    writeFileSync(bad, '%PDF-1.7\nnot really');
    const again = { maxRetries: 2 }; // a connection left open between two looks may be shut by the server just as it is used again
    const all = async () => (await (await p.request.get(`${at}/api/read-drawing?kept=1`, again)).json()).drawings.filter((d) => d.name.startsWith(`in line ${process.pid} `)).reverse();
    await p.goto(`${at}/buildings/`);
    await p.locator('.drop input[type=file]').setInputFiles([names[0], bad, ...names.slice(1)]);
    await p.getByRole('heading', { name: 'Other drawings' }).waitFor();
    assert.deepEqual((await all()).map((d) => d.name), [names[0], bad, ...names.slice(1)].map((f) => path.basename(f)), 'the order they stand in');
    await tidy('with a queue');
    let most = 0;
    for (const f of names) { // choose the floors of each; it waits in line again when others are being read
      const n = path.basename(f);
      if (f !== names[0]) await p.locator('.line').getByRole('button', { name: n }).click();
      await p.locator('.reader').getByText(n, { exact: true }).waitFor();
      await button(/^Read 2 floors/).click({ timeout: 90_000 });
      most = Math.max(most, (await all()).filter((d) => d.state === 'reading').length);
    }
    for (let i = 0; ; i++) {
      const now = await all();
      most = Math.max(most, now.filter((d) => d.state === 'reading').length);
      if (now.every((d) => d.state === 'read' || d.state === 'failed')) break;
      assert.ok(i < 300, `still not done: ${now.map((d) => d.state)}`);
      await p.waitForTimeout(300);
    }
    assert.ok(most <= 2, `${most} were read at once`);
    const done = await all(), built = [];
    for (const d of done) if (d.state === 'read') built.push((await (await p.request.get(`${at}/api/read-drawing?id=${d.id}`, again)).json()).building);
    assert.deepEqual(done.map((d) => d.state), ['read', 'failed', 'read', 'read', 'read', 'read']);
    for (const b of built) { assert.equal(b.levels.length, 2); assert.ok(b.levels.every((l) => l.walls.length > 3 && l.openings.length > 3)); assert.deepEqual(b.levels, built[0].levels, 'the same drawing gives the same building'); }
    await p.getByText(/^Kept on this computer/).click();
    await button(`Open ${path.basename(names[2])}`).click(); // a finished one opens in the viewer
    await p.getByText('Now look it over.').waitFor();
    for (const d of done) await p.request.delete(`${at}/api/read-drawing?id=${d.id}`, { headers: { Origin: at } });
  }),
);

if (!STATIC) checks.push(() => check('people sign in, are given a role, and see no more than it allows', async (p, { button, tidy }) => {
  const { idp, url } = await office(), kofi = await p.context().browser().newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', hasTouch: true });
  await kofi.addInitScript(slow);
  const k = await kofi.newPage();
  try {
    k.setDefaultTimeout(90_000);
    await p.goto(`${url}/projects/`);
    await p.getByRole('heading', { name: 'Sign in to Model Shop' }).waitFor();
    await tidy('signed out');
    await p.getByRole('link', { name: 'Sign in' }).click();
    await p.getByText('No buildings yet').waitFor();
    await p.locator('.drop input[type=file]').setInputFiles(PDF);
    await button('1 version').waitFor(); // read with no AI, because none is set up here

    idp.who = 'kofi'; // on a phone, with no role yet
    await k.goto(`${url}/projects/`);
    await k.getByRole('link', { name: 'Sign in' }).click();
    await k.getByRole('heading', { name: 'You are signed in, but have no role here yet' }).waitFor();
    await fits(k, 'no role');

    await p.locator('.bar .account summary').click();
    await p.getByRole('link', { name: 'People and roles' }).click();
    await p.getByLabel('Role of Kofi Mensah').selectOption('view');
    await p.getByLabel('Spending limit of Ama Boateng in dollars').fill('20');
    await p.keyboard.press('Enter');
    await p.getByText('$0.00 spent in 30 days').waitFor();
    await tidy('people');
    await p.reload();
    assert.equal(await p.getByLabel('Spending limit of Ama Boateng in dollars').inputValue(), '20', 'the limit was kept');
    await p.locator('.bar .account summary').click();
    await p.getByText('$20.00 left for AI and the GPU').waitFor();
    await p.keyboard.press('Escape');
    if (process.env.SHOT) { await p.screenshot({ path: process.env.SHOT }); await p.setViewportSize({ width: 390, height: 844 }); await p.screenshot({ path: `${process.env.SHOT}.phone.png` }); await p.setViewportSize({ width: 1440, height: 900 }); }
    await k.reload();
    await k.getByText('No projects yet').waitFor();
    assert.equal(await k.locator('.drop').count(), 0, 'nothing to send in with the role View');

    await p.getByRole('link', { name: 'Projects' }).first().click();
    await button(/^People in /).click();
    await p.getByLabel(/^Email address of someone/).fill('Kofi@office.example');
    await button('Add').click();
    await p.getByLabel(/^Role of kofi@office.example/).waitFor();
    await tidy('the people of a project');
    await k.reload();
    await k.getByRole('button', { name: '1 version' }).waitFor();
    for (const n of [/^More for/, /^Rename/, /^People in/]) assert.equal(await k.getByRole('button', { name: n }).count(), 0, `${n} is not for a viewer`);
    await fits(k, 'a viewer\'s projects');
    await k.locator('.drawn h3 a').click();
    await k.getByText('You may look at this project, not change it.').waitFor();

    await p.locator('.drawn h3 a').click();
    await p.getByRole('tab', { name: /^Check/ }).click();
    assert.equal(await p.locator('#who').inputValue(), 'Ama Boateng');
    await button('Accept').click();
    await p.getByText('By Ama Boateng on').waitFor();
    await p.locator('.bar .account summary').click();
    await button('Sign out').click();
    await p.getByRole('heading', { name: 'Sign in to Model Shop' }).waitFor();
    await p.goto(`${url}/how-it-works/`);
    await p.getByRole('heading', { level: 1, name: 'How a drawing becomes a building' }).waitFor();
  } finally { await kofi.close(); }
}, { refused: 401 }));

checks.reverse().push(...looks); // the longest first
// a few at a time: each window draws in 3D without a graphics card, and in Firefox one such window takes all there is
const [part, parts] = (process.env.PART || '1/1').split('/').map(Number), line = checks.filter((_, i) => i % parts === part - 1); // PART=2/3: every third check, from the second on
assert.ok(line.length, `no checks in part ${process.env.PART}`);
await Promise.all((BROWSER === 'firefox' ? [1] : [1, 2, 3]).map(async () => { while (line.length) await line.shift()(); }));
process.exit(failed ? 1 : 0);
