import { expect, test } from 'vitest';
import { mp4, type Pressed } from './mp4';

const joined = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const WITHIN = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl']);
/** Every box with where its inside begins and ends. Boxes must fill what they stand in to the last byte. */
function boxes(file: Uint8Array, from = 0, to = file.length, out: Record<string, [number, number]> = {}) {
  const v = new DataView(file.buffer);
  while (from < to) { const long = v.getUint32(from), name = String.fromCharCode(...file.slice(from + 4, from + 8)); expect(long).toBeGreaterThan(7); out[name] = [from + 8, from + long]; if (WITHIN.has(name)) boxes(file, from + 8, from + long, out); from += long; }
  expect(from).toBe(to);
  return out;
}
const words = (file: Uint8Array, [from, to]: [number, number]) => { const v = new DataView(file.buffer); return Array.from({ length: Math.floor((to - from) / 4) }, (_, i) => v.getInt32(from + i * 4)); };
const film = (at: number[]): Pressed[] => at.map((t, i) => ({ data: new Uint8Array([i + 1, i + 1, i + 1].slice(0, 1 + (i % 3))), at: Math.round((t * 1e6) / 30), key: i % 4 === 0 }));
const avc = { codec: 'avc1.640033', description: new Uint8Array([1, 100, 0, 51, 255]) };

test('the table of contents comes first and finds every picture', () => {
  const file = joined(mp4(640, 480, avc, film([0, 1, 2, 3, 4, 5]), 200_000)), b = boxes(file);
  expect(Object.keys(b).slice(0, 2)).toEqual(['ftyp', 'moov']);
  expect(words(file, b.stco)).toEqual([0, 1, b.mdat[0]]);
  expect(Array.from(file.slice(...b.mdat))).toEqual([1, 2, 2, 3, 3, 3, 4, 5, 5, 6, 6, 6]);
  expect(words(file, b.stsz)).toEqual([0, 0, 6, 1, 2, 3, 1, 2, 3]);
  expect(words(file, b.stss)).toEqual([0, 2, 1, 5]);
});

test('thirty pictures a second are written as that, to the end', () => {
  const file = joined(mp4(640, 480, avc, film([0, 1, 2, 3, 4, 5]), 200_000)), b = boxes(file);
  expect(words(file, b.stts)).toEqual([0, 1, 6, 3000]);
  expect(words(file, b.mdhd).slice(3, 5)).toEqual([90_000, 18_000]);
  expect(b.ctts).toBeUndefined();
});

test('pictures at their own times, and pictures that are read before they are seen', () => {
  const own = joined(mp4(640, 480, avc, film([0, 1, 4]), 200_000));
  expect(words(own, boxes(own).stts)).toEqual([0, 3, 1, 3000, 1, 9000, 1, 6000]);
  const ahead = joined(mp4(640, 480, avc, film([0, 2, 1, 3]), 4e6 / 30)), b = boxes(ahead);
  expect(words(ahead, b.stts)).toEqual([0, 1, 4, 3000]);
  expect(words(ahead, b.ctts)).toEqual([0x1000000, 4, 1, 0, 1, 3000, 1, -3000, 1, 0]);
});

test('the size, the format and the colours are said', () => {
  const file = joined(mp4(640, 480, avc, film([0]), 1e6)), b = boxes(file), entry = b.stsd[0] + 8;
  expect(words(file, b.tkhd).slice(-2)).toEqual([640 * 65536, 480 * 65536]);
  expect(String.fromCharCode(...file.slice(entry + 4, entry + 8))).toBe('avc1');
  const parts = boxes(file.slice(entry + 86, b.stsd[1]));
  expect(Array.from(file.slice(entry + 86).slice(...parts.avcC))).toEqual([1, 100, 0, 51, 255]);
  const vp = joined(mp4(640, 480, { codec: 'vp09.00.51.08', colour: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false } }, film([0]), 1e6)), v = boxes(vp), from = v.stsd[0] + 8 + 86, inside = boxes(vp.slice(from, v.stsd[1]));
  expect(Array.from(vp.slice(from).slice(...inside.vpcC))).toEqual([1, 0, 0, 0, 0, 51, 0x82, 1, 13, 1, 0, 0]);
  expect(Array.from(vp.slice(from).slice(...inside.colr))).toEqual([110, 99, 108, 120, 0, 1, 0, 13, 0, 1, 0]);
});

test('an hour of film does not overflow anything', () => {
  const file = joined(mp4(1920, 1080, avc, film(Array.from({ length: 108_000 }, (_, i) => i)), 3.6e9)), b = boxes(file);
  expect(words(file, b.stts)).toEqual([0, 1, 108_000, 3000]);
  expect(words(file, b.stco)[2]).toBe(b.mdat[0]);
});
