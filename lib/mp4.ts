// A video file (.mp4) around pictures that the browser's own encoder has already pressed: one track, no sound, and the table of contents first, so
// that it plays while it is still being fetched. ISO/IEC 14496-12 says how the boxes are laid out. Tried in lib/mp4.test.ts.

/** One pressed picture, in the order the encoder gave them: when it is seen, in microseconds, and whether it stands without the ones before it. */
export type Pressed = { data: Uint8Array<ArrayBuffer>; at: number; key: boolean };
/** What the encoder says about its pictures: the name of the format, what a player must know beforehand (H.264 only), and how the colours are meant. */
export type Format = { codec: string; description?: Uint8Array; colour?: { primaries?: string | null; transfer?: string | null; matrix?: string | null; fullRange?: boolean | null } };

const SCALE = 90_000; // steps of time in a second
const u16 = (...v: number[]) => v.flatMap((n) => [(n >>> 8) & 255, n & 255]);
const u32 = (v: number[]) => v.flatMap((n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0)), none = (n: number) => new Array<number>(n).fill(0);
const box = (name: string, ...inside: number[][]) => { const all = inside.flat(); return u32([all.length + 8]).concat(text(name), all); };
/** The same number many times in a row is written once, with how many. */
const runs = (v: number[]) => { const out: [number, number][] = []; for (const n of v) { const last = out.at(-1); if (last && last[1] === n) last[0]++; else out.push([1, n]); } return u32([out.length, ...out.flat()]); };
const CODES = { primaries: { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 }, transfer: { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, matrix: { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 } } as Record<string, Record<string, number>>;

/** The parts of the file, in order. `end`: when the last picture goes, in microseconds. */
export function mp4(wide: number, high: number, { codec, description, colour }: Format, pictures: Pressed[], end: number): Uint8Array<ArrayBuffer>[] {
  const step = (us: number) => Math.round((us * SCALE) / 1e6), seen = pictures.map((p) => step(p.at)), read = [...seen].sort((a, z) => a - z), long = Math.max(step(end), read[read.length - 1] + 1);
  const early = seen.map((t, i) => t - read[i]), MATRIX = u32([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]), h264 = codec.startsWith('avc1');
  const code = (what: 'primaries' | 'transfer' | 'matrix') => CODES[what][colour?.[what] ?? ''] ?? 2; // 2: not said
  const setup = h264 ? box('avcC', Array.from(description ?? [])) : box('vpcC', [1, 0, 0, 0, 0, Number(codec.split('.')[2]), (8 << 4) | (1 << 1) | (colour?.fullRange ? 1 : 0)], [code('primaries'), code('transfer'), code('matrix')], u16(0));
  const entry = box(h264 ? 'avc1' : 'vp09', none(6), u16(1), none(16), u16(wide, high), u32([0x480000, 0x480000, 0]), u16(1), none(32), u16(24, 0xffff), setup, colour ? box('colr', text('nclx'), u16(code('primaries'), code('transfer'), code('matrix')), [colour.fullRange ? 128 : 0]) : []);
  const contents = (from: number) => {
    const table = box('stbl', box('stsd', u32([0, 1]), entry), box('stts', u32([0]), runs(read.map((t, i) => (read[i + 1] ?? long) - t))), early.some(Boolean) ? box('ctts', u32([0x1000000]), runs(early)) : [],
      box('stss', u32([0]), u32([pictures.filter((p) => p.key).length]), u32(pictures.flatMap((p, i) => (p.key ? [i + 1] : [])))), box('stsc', u32([0, 1, 1, pictures.length, 1])), box('stsz', u32([0, 0, pictures.length]), u32(pictures.map((p) => p.data.length))), box('stco', u32([0, 1, from])));
    const media = box('mdia', box('mdhd', u32([0, 0, 0, SCALE, long]), u16(0x55c4, 0)), box('hdlr', u32([0, 0]), text('vide'), none(12), text('video\0')), box('minf', box('vmhd', u32([1]), none(8)), box('dinf', box('dref', u32([0, 1]), box('url ', u32([1])))), table));
    return box('ftyp', text('isom'), u32([512]), text('isomiso2avc1mp41')).concat(box('moov', box('mvhd', u32([0, 0, 0, SCALE, long, 0x10000]), u16(0x100), none(10), MATRIX, none(24), u32([2])),
      box('trak', box('tkhd', u32([3, 0, 0, 1, 0, long]), none(16), MATRIX, u32([wide * 65536, high * 65536])), media)));
  };
  const size = pictures.reduce((s, p) => s + p.data.length, 0), head = contents(contents(0).length + 8);
  return [new Uint8Array(head.concat(u32([size + 8]), text('mdat'))), ...pictures.map((p) => p.data)];
}
