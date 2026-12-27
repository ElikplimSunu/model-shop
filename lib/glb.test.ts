import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { length, scaled } from './glb';

const parts = (b: Buffer) => { const n = b.readUInt32LE(12); return { json: JSON.parse(b.subarray(20, 20 + n).toString()), rest: b.subarray(20 + n), total: b.readUInt32LE(8) }; };

test('a model is made its real size without touching its shape', async () => {
  const mug = readFileSync('public/samples/mug.glb'), was = parts(mug);
  const now = Buffer.from(await (await scaled(new Blob([mug]), 0.12)).arrayBuffer()), is = parts(now);
  expect(is.total).toBe(now.length);
  expect(now.length % 4).toBe(0);
  expect(is.rest.equals(was.rest)).toBe(true);
  const top = is.json.nodes[is.json.scenes[0].nodes[0]];
  expect(is.json.scenes[0].nodes).toHaveLength(1);
  expect(top).toEqual({ name: 'True size', scale: [0.12, 0.12, 0.12], children: was.json.scenes[0].nodes });
  expect(is.json.nodes.slice(0, -1)).toEqual(was.json.nodes);
  expect(is.json.asset).toEqual({ ...was.json.asset, extras: { ...was.json.asset.extras, trueSize: true } });
  // a second size goes on top of the first
  const twice = parts(Buffer.from(await (await scaled(new Blob([now]), 2)).arrayBuffer())).json;
  expect(twice.nodes.at(-1).children).toEqual([twice.nodes.length - 2]);
  await expect(scaled(new Blob(['a drawing, not a model at all']), 1)).rejects.toThrow('not a .glb');
});

test('a length as people type it', () => {
  for (const [typed, metres] of [['85', 0.85], [' 85 cm', 0.85], ['1,2 m', 1.2], ['1.2m', 1.2], ['.5 m', 0.5], ['950mm', 0.95], ['34 in', 0.8636], ['34"', 0.8636], ['3 ft', 0.9144], ["2'10", 0.8636], ['2’ 10”', 0.8636], ['2 ft 10 in', 0.8636]] as const)
    expect([typed, length(typed)?.toFixed(4)]).toEqual([typed, metres.toFixed(4)]);
  for (const typed of ['', 'wide', '0', '-4', '3 yards', '1e9', '5000 m']) expect([typed, length(typed)]).toEqual([typed, null]);
});
