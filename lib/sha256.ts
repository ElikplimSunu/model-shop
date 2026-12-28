// The fingerprint of a file (SHA-256), in hexadecimal. A browser has it built in, but only on a secure address; an office that
// runs this app on its own network may open it over plain http, and there it is worked out here (FIPS 180-4, about 50 MB a second).
const roots = (() => { // the first 32 bits behind the point of the square and cube roots of the first primes
  const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  const part = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0;
  return { start: primes.slice(0, 8).map((p) => part(Math.sqrt(p))), k: Int32Array.from(primes, (p) => part(Math.cbrt(p))) };
})();

export function plainSha256(data: Uint8Array): string {
  const all = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64), view = new DataView(all.buffer), h = Int32Array.from(roots.start), w = new Int32Array(64);
  all.set(data); all[data.length] = 0x80;
  view.setUint32(all.length - 8, Math.floor(data.length / 2 ** 29)); view.setUint32(all.length - 4, (data.length * 8) >>> 0);
  const turn = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < all.length; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getInt32(at + i * 4); continue; }
      const x = w[i - 15], y = w[i - 2];
      w[i] = w[i - 16] + (turn(x, 7) ^ turn(x, 18) ^ (x >>> 3)) + w[i - 7] + (turn(y, 17) ^ turn(y, 19) ^ (y >>> 10));
    }
    let [a, b, c, d, e, f, g, last] = h;
    for (let i = 0; i < 64; i++) {
      const one = (last + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + roots.k[i] + w[i]) | 0, two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      last = g; g = f; f = e; e = (d + one) | 0; d = c; c = b; b = a; a = (one + two) | 0;
    }
    [a, b, c, d, e, f, g, last].forEach((v, i) => { h[i] += v; });
  }
  return [...h].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

export const sha256 = async (data: ArrayBuffer) => (globalThis.crypto?.subtle ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((v) => v.toString(16).padStart(2, '0')).join('') : plainSha256(new Uint8Array(data)));
