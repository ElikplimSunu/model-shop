import { NextRequest, NextResponse } from 'next/server';
import { own } from '@/lib/guard';
import { job, JOB } from '@/lib/spending';

export const dynamic = 'force-dynamic';

// Paints over one picture of a room, for the imagined look of the walk. The painter is a program that speaks the images part of OpenAI's API:
// tools/paint_here.py on this computer, or klein_modal.py on a rented graphics card. Whether the building is still the same in what comes
// back is measured in the browser, which took the picture and knows where every wall is in it (lib/look.ts).

const painter = () => {
  const url = process.env.LOOK_URL?.trim().replace(/\/+$/, '');
  if (!url) return null;
  let host = '';
  try { host = new URL(url).hostname; } catch { return null; }
  const here = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host), own = Math.round(Number(process.env.LOOK_SIZE) / 16) * 16;
  return { url, here, px: !here ? 1024 : own ? Math.max(256, Math.min(1024, own)) : 512 }; // here: nothing leaves this computer, and nothing is paid
};

/** GET /api/look -> whether there is a painter, whether it is this computer, how large its pictures are, and what one costs at most. */
export const GET = own(async () => {
  const p = painter();
  return NextResponse.json(p ? { ready: true, here: p.here, px: p.px, dollars: p.here ? 0 : JOB.look } : { ready: false }, { headers: { 'Cache-Control': 'no-store' } });
});

/** POST /api/look { image: base64 png, prompt, seed } -> { image: base64 } */
export const POST = own(async (request: NextRequest, me) => {
  const fail = (status: number, error: string) => NextResponse.json({ error }, { status });
  const p = painter(), { image, prompt, seed = 7 } = await request.json().catch(() => ({}));
  if (!p) return fail(500, 'No painter is set up: LOOK_URL is missing from .env.local. The README says how, under "A realistic look".');
  if (typeof image !== 'string' || typeof prompt !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(image) || image.length > 12_000_000 || prompt.length > 3000 || !Number.isInteger(seed)) return fail(400, 'It needs a picture and what to paint.');
  const wrong = p.here ? null : job(me, 'look');
  if (wrong) return fail(402, wrong);
  const size = p.px, form = new FormData();
  form.set('image', new Blob([Buffer.from(image, 'base64')], { type: 'image/png' }), 'room.png');
  for (const [k, v] of Object.entries({ prompt, size: `${size}x${size}`, seed: String(seed), n: '1' })) form.set(k, v);
  try {
    const res = await fetch(`${p.url}/v1/images/edits`, { method: 'POST', body: form, signal: AbortSignal.any([request.signal, AbortSignal.timeout(900_000)]), headers: process.env.LOOK_KEY ? { Authorization: `Bearer ${process.env.LOOK_KEY}` } : {} }); // minutes, without a graphics card
    const said = await res.json().catch(() => null), made = said?.data?.[0]?.b64_json;
    if (!res.ok || typeof made !== 'string') return fail(502, `The painter said no: ${String(said?.error?.message ?? `status ${res.status}`).slice(0, 200)}`);
    return NextResponse.json({ image: made });
  } catch (e) {
    return fail(502, p.here ? `The painter on this computer does not answer at ${p.url}. Start it with: uv run tools/paint_here.py` : `The painter does not answer. ${e instanceof Error ? e.message : ''}`.trim());
  }
}, 'edit'); // it may cost money
