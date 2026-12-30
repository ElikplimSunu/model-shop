// Evening out a face that several pictures were painted on: the painter lit each picture a little differently, so where one ends and the next
// begins there is a step. Within a picture the change from one spot to the next is right; so take those changes, no change where no picture shows both
// spots, and find the face that has them. Worked out on a coarse grid, since only what is broad has to be put right.

export type Coarse = { w: number; h: number; /** For each picture: red, green, blue and how much it is to be trusted there, four numbers a cell; 0 where it saw nothing. */ seen: Float32Array[] };

/**
 * The colours of a face without the steps: three numbers a cell. Cells that no picture saw carry on from those round them. Null where nothing at all was seen.
 * `most`: a change from one cell to the next that is larger is taken for something painted on the wall that is not there, and left out: light on a bare wall changes slowly.
 * The sums are done on ever coarser grids first, so that a wall of any length comes out even.
 */
export function level({ w, h, seen }: Coarse, most = Infinity): Float32Array | null {
  const n = w * h, mean = new Float32Array(n * 3), sure = new Float32Array(n), right = new Float32Array(n * 3), down = new Float32Array(n * 3);
  let any = false;
  for (const s of seen) for (let i = 0; i < n; i++) { const k = s[i * 4 + 3]; if (!k) continue; any = true; sure[i] += k; for (let c = 0; c < 3; c++) mean[i * 3 + c] += k * s[i * 4 + c]; }
  if (!any) return null;
  for (let i = 0; i < n; i++) if (sure[i]) for (let c = 0; c < 3; c++) mean[i * 3 + c] /= sure[i];
  const steps = (out: Float32Array, by: number, ok: (i: number) => boolean) => { for (let i = 0; i < n; i++) {
    if (!ok(i)) continue;
    let all = 0;
    for (const s of seen) { const k = Math.min(s[i * 4 + 3], s[(i + by) * 4 + 3]); if (!k) continue; all += k; for (let c = 0; c < 3; c++) out[i * 3 + c] += k * (s[(i + by) * 4 + c] - s[i * 4 + c]); }
    if (all) for (let c = 0; c < 3; c++) out[i * 3 + c] /= all;
    if (Math.max(Math.abs(out[i * 3]), Math.abs(out[i * 3 + 1]), Math.abs(out[i * 3 + 2])) > most) out.fill(0, i * 3, i * 3 + 3);
  } };
  steps(right, 1, (i) => i % w < w - 1); steps(down, w, (i) => i < n - w);
  return solve(w, h, mean, sure.map((v) => (v ? HOLD : 0)), right, down);
}
const HOLD = 0.0004; // how much a cell is held to the colour it had: enough to keep the wall as light as it was, too little to keep a step

function solve(w: number, h: number, mean: Float32Array, hold: Float32Array, right: Float32Array, down: Float32Array): Float32Array {
  const n = w * h, out = new Float32Array(n * 3);
  if (n > 16) { // a first guess from a grid half as fine: two cells there are one here, and a step there is two here
    const W = Math.ceil(w / 2), H = Math.ceil(h / 2), N = W * H, m = new Float32Array(N * 3), k = new Float32Array(N), r = new Float32Array(N * 3), d = new Float32Array(N * 3), nr = new Float32Array(N), nd = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, o = (y >> 1) * W + (x >> 1);
      k[o] += hold[i];
      for (let c = 0; c < 3; c++) m[o * 3 + c] += hold[i] * mean[i * 3 + c];
      if (x + 2 < w) { nr[o]++; for (let c = 0; c < 3; c++) r[o * 3 + c] += right[i * 3 + c] + right[(i + 1) * 3 + c]; }
      if (y + 2 < h) { nd[o]++; for (let c = 0; c < 3; c++) d[o * 3 + c] += down[i * 3 + c] + down[(i + w) * 3 + c]; }
    }
    for (let o = 0; o < N; o++) for (let c = 0; c < 3; c++) { if (k[o]) m[o * 3 + c] /= k[o]; if (nr[o]) r[o * 3 + c] /= nr[o]; if (nd[o]) d[o * 3 + c] /= nd[o]; }
    const g = solve(W, H, m, k, r, d);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = Math.max(0, Math.min(W - 1, x / 2 - 0.25)), v = Math.max(0, Math.min(H - 1, y / 2 - 0.25)), i = Math.min(Math.max(0, W - 2), Math.floor(u)), j = Math.min(Math.max(0, H - 2), Math.floor(v)), [p, q] = [u - i, v - j], a = (j * W + i) * 3, b = W > 1 ? 3 : 0, e = H > 1 ? W * 3 : 0;
      for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = (g[a + c] * (1 - p) + g[a + b + c] * p) * (1 - q) + (g[a + e + c] * (1 - p) + g[a + e + b + c] * p) * q;
    }
  }
  /** As light on the whole as it was: that alone would take the rounds below for ever to find. */
  const evenly = () => { const sum = [0, 0, 0]; let all = 0; for (let i = 0; i < n; i++) { all += hold[i]; for (let c = 0; c < 3; c++) sum[c] += hold[i] * (mean[i * 3 + c] - out[i * 3 + c]); } if (all) for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] += sum[c] / all; };
  evenly();
  for (let round = 0; round < 40; round++) for (let odd = 0; odd < 2; odd++) for (let y = 0; y < h; y++) for (let x = (y + odd) % 2; x < w; x += 2) {
    const i = y * w + x, all = hold[i] + (x > 0 ? 1 : 0) + (x < w - 1 ? 1 : 0) + (y > 0 ? 1 : 0) + (y < h - 1 ? 1 : 0);
    if (!all) continue;
    for (let c = 0; c < 3; c++) {
      const o = i * 3 + c; let s = hold[i] * mean[o];
      if (x > 0) s += out[o - 3] + right[o - 3];
      if (x < w - 1) s += out[o + 3] - right[o];
      if (y > 0) s += out[o - w * 3] + down[o - w * 3];
      if (y < h - 1) s += out[o + w * 3] - down[o];
      out[o] = s / all;
    }
  }
  evenly();
  return out;
}
