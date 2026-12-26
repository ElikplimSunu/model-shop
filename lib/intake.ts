// Takes a drawing file in, for the page (app/api/read-drawing) and for other programs (app/api/v1) alike.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { at, enqueue } from './drawings';

export const MAX_BYTES = 200 * 1024 * 1024;
export const TOO_BIG = 'That file is over 200 MB.';

/** Who gets the drawing's pictures, for the page to say before an upload: Claude, unless DRAWING_MODELS gives a job to another server. Nobody when a job would need Claude and there is no key. */
export function readers(): string[] {
  const model = /^MODEL\b.*?= '([^']+)'/m.exec(readFileSync(path.join(process.cwd(), 'tools', 'read_drawing.py'), 'utf8'))?.[1] ?? 'Claude';
  const others = Object.fromEntries((process.env.DRAWING_MODELS ?? '').split(',').filter((p) => p.includes('=')).map((p) => [p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1).trim()]));
  const jobs = ['sort', 'walls', 'furniture'];
  if (!process.env.ANTHROPIC_API_KEY && jobs.some((job) => !others[job])) return [];
  return [...new Set(jobs.map((job) => (others[job] ? `the model server at ${others[job].split('#')[0]}` : `Claude (${model}) at Anthropic`)))];
}

/** What a file is by how it starts, whatever its name says. */
function kindOf(bytes: Buffer): 'pdf' | 'dxf' | 'dwg' | null {
  const start = bytes.subarray(0, 4096).toString('latin1');
  if (start.startsWith('%PDF-')) return 'pdf';
  if (/^AC(10|1\.|2\.)/.test(start)) return 'dwg';
  return start.startsWith('AutoCAD Binary DXF') || /^(?:\xef\xbb\xbf)?\s*(?:999\r?\n.*\r?\n\s*)*0\s*\r?\n\s*SECTION\b/.test(start) ? 'dxf' : null;
}

/** The access key a drawing came in with, and the most its reading may cost. Kept with the drawing. */
export type By = { key: string; name: string; dollars: number };

/** Keep the file and put it in line to be read; `lines` reads it with no AI, and `all` then without asking which floors: it is free. */
export function take(bytes: Buffer, name: string, lines: boolean, by?: By, all = false): { id: string } | { error: string; status: number } {
  if (bytes.length > MAX_BYTES) return { error: TOO_BIG, status: 413 };
  const kind = kindOf(bytes);
  if (kind === 'dwg') return { error: 'That is a DWG, a closed format this app cannot open. Save it as a DXF and upload that: in AutoCAD, Save As and choose DXF, or type DXFOUT. Without AutoCAD, the free ODA File Converter does the same.', status: 400 };
  if (!kind) return { error: 'That is not a PDF or a DXF. Upload the drawing set as one of those.', status: 400 };
  const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  mkdirSync(at(id), { recursive: true });
  writeFileSync(at(id, `input.${kind}`), bytes);
  writeFileSync(at(id, 'name.txt'), name.slice(0, 200));
  if (by) writeFileSync(at(id, 'by.json'), JSON.stringify(by));
  if (all && lines) writeFileSync(at(id, 'all'), ''); // the reader takes every floor it is sure of and does not ask
  enqueue(id, lines);
  return { id };
}
