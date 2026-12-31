// Records the three moving pictures at the top of the README: the Buildings page with the sample drawing, and the Objects page from two real runs, a photo with TRELLIS.2 and a description with Z-Image Turbo and TRELLIS.2.
//
//     pnpm run build && pnpm run start          # with the addresses and keys in .env.local
//     node tools/record_pages.mjs chair.jpg docs/media [http://127.0.0.1:3000]
//
// ONLY=buildings records one of the three (buildings, photo-to-3d or words-to-3d). Buildings costs nothing; the other two spend GPU time: about three runs, a dollar at the very most.
// STUB=1 puts the sample mug in place of the GPU and costs nothing: to see that the recording still works, not for the README.
// Needs ffmpeg. While the page waits, a picture is taken every 12 seconds and shown for a fifth of one: the page's own clock tells how long it really took.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const [photo, out, at = 'http://127.0.0.1:3000'] = process.argv.slice(2), { STUB, ONLY } = process.env;
const WORDS = 'Mid-century lounge chair with curved walnut armrests and brushed steel legs', EVERY = STUB ? 1500 : 12_000, LONGEST = 12 * 60_000;
const sample = (f) => readFileSync(path.join(import.meta.dirname, '../public/samples', f)).toString('base64'), pause = (ms) => new Promise((k) => setTimeout(k, ms));
const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal'] : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });

/** `colors`: a gif holds 256 at most; fewer make a smaller file. */
async function film(name, start, colors, act) {
  if (ONLY && ONLY !== name) return;
  const dir = mkdtempSync(path.join(tmpdir(), `${name}-`)), list = [], p = await browser.newPage({ viewport: { width: 1200, height: 675 } });
  p.on('pageerror', (e) => { throw e; });
  if (STUB) {
    await p.route('**/api/generate-image', async (r) => { await pause(4000); await r.fulfill({ json: { success: true, image: sample('mug.jpg') } }); });
    await p.route('**/api/generate-model', async (r) => { await pause(6000); await r.fulfill({ json: { success: true, model: { data: sample('mug.glb'), format: 'glb' } } }); });
  }
  const shot = async (seconds) => { const f = `${list.length}.png`; await p.screenshot({ path: path.join(dir, f) }); list.push([f, seconds]); };
  const until = async (there) => {
    const from = Date.now();
    while (!await there.waitFor({ timeout: EVERY }).then(() => true, () => false)) {
      const wrong = (await p.getByRole('alert').allInnerTexts()).join(' ').trim();
      if (wrong || Date.now() - from > LONGEST) throw new Error(wrong || 'nothing came back in 12 minutes');
      await shot(0.2);
    }
    console.log(`${name}: waited ${Math.round((Date.now() - from) / 1000)} s`);
  };
  const turn = async (steps) => { // the mouse drags the model round
    const b = await p.locator('.view canvas').boundingBox(), y = b.y + b.height * 0.45, step = Math.min(24, b.width * 0.8 / steps), x = b.x + b.width / 2 - step * steps / 2;
    await p.mouse.move(x, y);
    await p.mouse.down();
    for (let i = 1; i <= steps; i++) { await p.mouse.move(x + step * i, y); await pause(STUB ? 500 : 120); await shot(0.12); }
    await p.mouse.up();
    await pause(900);
  };
  await p.goto(`${at}${start}`);
  await pause(1500);
  await act({ p, shot, until, turn, press: (n) => p.getByRole('button', { name: n, exact: typeof n === 'string' }).click(), made: p.locator('.log li').first() });
  writeFileSync(path.join(dir, 'list.txt'), `${list.map(([f, s]) => `file '${f}'\nduration ${s}`).join('\n')}\nfile '${list.at(-1)[0]}'\n`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', 'list.txt', '-vf', `split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=full[q];[b][q]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-fps_mode', 'vfr', path.resolve(out, `${name}.gif`)], { cwd: dir });
  await p.close();
  console.log(`${name}: ${list.length} pictures, kept in ${dir}`);
}

await film('buildings', '/buildings', 220, async ({ p, shot, turn, press }) => {
  const tab = (name) => p.getByRole('tab', { name }), still = 1500; // the view glides
  await press('Try the sample drawing');
  await p.getByRole('tab', { name: /^Check/, selected: true }).waitFor();
  await pause(7000); // the building goes up piece by piece
  await press('Drawing');
  await p.locator('.sheet image').waitFor();
  await pause(still);
  await shot(2.6);
  await press('3D');
  await pause(still * 2);
  await shot(1.4);
  await turn(12);
  await shot(0.8);
  await press('Lift roof');
  await pause(still);
  await shot(1.8);
  await tab('Changes').click();
  await press('Try it with a made-up one');
  const moved = p.getByLabel('Walls that differ').getByRole('button').first();
  await moved.waitFor();
  await moved.click();
  await pause(still);
  await shot(3);
  await press('Walk through the finished clinic');
  await p.locator('.view canvas[data-painted="1"]').waitFor({ timeout: 240_000 });
  await p.getByText('Imagined look.', { exact: true }).waitFor({ timeout: 240_000 });
  await pause(still * 2);
  await shot(1.6);
  await p.evaluate(() => document.activeElement.blur());
  const v = await p.locator('.view canvas').boundingBox(), y = v.y + v.height * 0.3; // the head turns to the sofa
  await p.mouse.move(v.x + v.width * 0.7, y); await p.mouse.down();
  for (let i = 1; i <= 6; i++) { await p.mouse.move(v.x + v.width * 0.7 - 7 * i, y); await pause(300); await shot(0.12); }
  await p.mouse.up();
  for (let i = 0; i < 9; i++) { await p.keyboard.down('ArrowUp'); await pause(250); await p.keyboard.up('ArrowUp'); await pause(300); await shot(0.2); }
  await shot(2.4);
});

await film('photo-to-3d', '/objects', 200, async ({ p, shot, until, turn, press, made }) => {
  await shot(1);
  await p.locator('.drop input[type=file]').first().setInputFiles(photo);
  await pause(900);
  await shot(1.6);
  await press(/^Generate model/);
  await pause(1200);
  await shot(1);
  await until(made);
  await pause(4000);
  await shot(1.6);
  await turn(24);
  await shot(1);
  await press('Wireframe');
  await pause(1200);
  await shot(1.4);
  await press('Wireframe');
  await pause(900);
  await shot(2);
});

await film('words-to-3d', '/objects', 200, async ({ p, shot, until, turn, press, made }) => {
  await p.getByRole('tab', { name: 'From a description' }).click();
  await pause(500);
  await shot(0.8);
  const box = p.getByRole('textbox').first(), words = WORDS.split(' ');
  for (let i = 2; i < words.length; i += 2) { await box.fill(words.slice(0, i).join(' ')); await pause(120); await shot(0.18); }
  await box.fill(WORDS);
  await pause(300);
  await shot(0.9);
  await press(/^Make picture/);
  await pause(1000);
  await shot(0.8);
  await until(p.getByText('Does it match your words?'));
  await pause(800);
  await shot(2.2);
  await press(/^Generate model/);
  await pause(1200);
  await shot(0.8);
  await until(made);
  await pause(4000);
  await shot(1.4);
  await turn(18);
  await shot(0.6);
  const high = p.getByRole('group', { name: 'Real size' }).getByLabel('Height');
  await high.fill('80');
  await high.press('Enter');
  await pause(500);
  await shot(3);
});
await browser.close();
