// @vitest-environment node
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { plainSha256, sha256 } from './sha256';

test('the fingerprint worked out here is the one that everybody else gets', async () => {
  for (const data of [Buffer.alloc(0), Buffer.from('abc'), ...[55, 56, 63, 64, 65, 119, 120, 1000].map((n) => randomBytes(n)), readFileSync('public/samples/mug.glb')]) {
    const right = createHash('sha256').update(data).digest('hex'), own = new Uint8Array(data);
    expect(plainSha256(own), `${data.length} bytes`).toBe(right);
    expect(await sha256(own.buffer)).toBe(right);
  }
});
