let from = ''; // the drawing whose building is on screen, or '' for a sample or numbers typed in
/** Say whose building the next files are made of, for the log of who downloaded what (lib/log.ts). */
export const filesFrom = (drawing: string) => { from = drawing; };

/** Every file the app makes of a building. The log takes these and no others, so a new one is added here. */
export const KINDS = ['glb', 'ifc', 'xlsx', 'gbxml', 'dxf', 'geojson', 'json', 'changes.xlsx', 'as-built.xlsx', 'cobie.xlsx', 'mp4', 'webm'] as const;
export type FileKind = typeof KINDS[number];

let writing: Promise<unknown> = Promise.resolve();
/** When the files handed over so far are written down, so that the history does not miss the newest. Three seconds at most. */
export const written = () => Promise.race([writing, new Promise((ok) => setTimeout(ok, 3000))]);

/** A name that is safe for a file on any computer. */
export const slug = (s: string, or = 'building') => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || or;

/** Hand a file to the person, and write it down when it came from a drawing. `kind` is what follows the name, such as ifc or cobie.xlsx. */
export function download(what: string | BlobPart[] | Blob, name: string, kind: FileKind, drawing = from) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(what instanceof Blob ? what : new Blob(typeof what === 'string' ? [what] : what, { type: TYPES[kind.split('.').at(-1)!] }));
  a.download = `${name}${/^[a-z-]+\.xlsx$/.test(kind) ? '-' : '.'}${kind}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  if (!drawing) return;
  const note = () => fetch('/api/log', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ drawing, file: kind }) });
  writing = Promise.all([writing, note().catch(note).catch(() => { /* tried twice; the file is what matters */ })]);
}
const TYPES: Record<string, string> = { json: 'application/json', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dxf: 'application/dxf', geojson: 'application/geo+json', gbxml: 'application/xml', glb: 'model/gltf-binary' };
