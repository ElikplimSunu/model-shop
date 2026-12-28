/** A model from a photo has a shape and no size. Once a person gives one measurement, the file carries the real size in metres, which is glTF's own unit. */
type Gltf = { asset: { extras?: Record<string, unknown> }; scene?: number; scenes?: { nodes?: number[] }[]; nodes?: { name?: string; children?: number[]; scale?: number[] }[] };
const JSON_CHUNK = 0x4e4f534a;

/** The same .glb, `k` times as large. Only its table of contents is written anew: the shape and the pictures stay as they are, byte for byte. */
export async function scaled(glb: Blob, k: number): Promise<Blob> {
  const head = new DataView(await glb.slice(0, 20).arrayBuffer()), size = head.getUint32(12, true);
  if (head.getUint32(0, true) !== 0x46546c67 || head.getUint32(16, true) !== JSON_CHUNK) throw new Error('not a .glb file');
  const g: Gltf = JSON.parse(await glb.slice(20, 20 + size).text());
  g.nodes ??= [];
  for (const s of g.scenes ?? []) s.nodes = [g.nodes.push({ name: 'True size', scale: [k, k, k], children: s.nodes ?? [] }) - 1];
  g.asset.extras = { ...g.asset.extras, trueSize: true };
  const text = new TextEncoder().encode(JSON.stringify(g)), room = Math.ceil(text.length / 4) * 4, out = new DataView(new ArrayBuffer(20 + room)), rest = glb.slice(20 + size);
  new Uint8Array(out.buffer).fill(0x20, 20).set(text, 20);
  [0x46546c67, 2, 20 + room + rest.size, room, JSON_CHUNK].forEach((v, i) => out.setUint32(i * 4, v, true));
  return new Blob([out.buffer, rest], { type: 'model/gltf-binary' });
}

/** Whether a .glb file carries a real size that somebody gave it here. */
export async function sized(glb: Blob): Promise<boolean> {
  const head = new DataView(await glb.slice(0, 20).arrayBuffer());
  if (head.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67 || head.getUint32(16, true) !== JSON_CHUNK) return false;
  return (JSON.parse(await glb.slice(20, 20 + head.getUint32(12, true)).text()) as Gltf).asset.extras?.trueSize === true;
}

const UNITS: Record<string, number> = { mm: 0.001, cm: 0.01, '': 0.01, m: 1, in: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048 };
/** What a person typed as a length, in metres: "85", "85 cm", "1,2 m", "34 in" or "2'10". A bare number is centimetres. */
export function length(typed: string): number | null {
  const t = typed.trim().toLowerCase().replace(',', '.').replace(/[″”]|''/g, '"').replace(/[′’]/g, "'");
  const feet = /^(\d+)\s*(?:'|ft)\s*(\d+(?:\.\d+)?)\s*(?:"|in)?$/.exec(t);
  if (feet) return +feet[1] * 0.3048 + +feet[2] * 0.0254;
  const m = /^(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|m|in|ft|"|')?$/.exec(t), v = m ? +m[1] * UNITS[m[2] ?? ''] : 0;
  return v >= 1e-4 && v <= 1000 ? v : null;
}
