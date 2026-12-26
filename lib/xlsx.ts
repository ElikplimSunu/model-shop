// A small Excel workbook (.xlsx) made from rows, with no library: a zip of XML parts, stored without compression.
export type Cell = string | number | null | { sum: number }; // sum: a total of the column above it, as a formula that Excel keeps up to date
export type Table = { name: string; widths: number[]; head?: string[]; rows: Cell[][]; total?: Cell[] };

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`); // characters XML does not allow
const column = (i: number): string => (i > 25 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

function sheet({ widths, head, rows, total }: Table): string {
  const lines = [...(head ? [{ cells: head as Cell[], style: 1 }] : []), ...rows.map((cells) => ({ cells, style: 0 })), ...(total ? [{ cells: total, style: 2 }] : [])];
  const measured = (i: number) => !!head && /, m[²³]?$/.test(head[i]), counts = (i: number) => rows.some((r) => typeof r[i] === 'number');
  const first = head ? 2 : 1, last = first + rows.length - 1;
  const xml = lines.map(({ cells, style }, r) => `<row r="${r + 1}">${cells.map((c, i) => {
    const at = `r="${column(i)}${r + 1}"`;
    if (c === null) return style ? `<c ${at} s="${style}"/>` : '';
    if (typeof c === 'string') return `<c ${at} s="${style === 1 && counts(i) ? 6 : style || 4}" t="inlineStr"><is><t xml:space="preserve">${esc(c)}</t></is></c>`; // text, whatever it starts with: never a formula
    if (typeof c === 'object') return `<c ${at} s="${measured(i) ? 3 : 2}">${rows.length ? `<f>SUM(${column(i)}${first}:${column(i)}${last})</f>` : ''}<v>${c.sum}</v></c>`;
    return `<c ${at} s="${style || (measured(i) ? 5 : 0)}"><v>${c}</v></c>`;
  }).join('')}</row>`).join('');
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${head ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${xml}</sheetData></worksheet>`;
}

const STYLES = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="3"><border/><border><bottom style="thin"/></border><border><top style="thin"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf/><xf fontId="1" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="bottom" wrapText="1"/></xf><xf fontId="1" borderId="2" applyFont="1" applyBorder="1"/><xf numFmtId="164" fontId="1" borderId="2" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="1" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="bottom" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function zip(files: [string, string][]): Uint8Array<ArrayBuffer> {
  const utf = new TextEncoder(), parts: Uint8Array[] = [], index: Uint8Array[] = [];
  let at = 0;
  const pack = (...fields: [size: 2 | 4, value: number][]) => {
    const out = new DataView(new ArrayBuffer(fields.reduce((n, [s]) => n + s, 0)));
    fields.reduce((p, [s, v]) => { if (s === 2) out.setUint16(p, v, true); else out.setUint32(p, v, true); return p + s; }, 0);
    return new Uint8Array(out.buffer);
  };
  const day = (1 << 5) | 1; // 1 January 1980: the same building always gives the same file
  for (const [name, text] of files) {
    const n = utf.encode(name), body = utf.encode(text), same: [2 | 4, number][] = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, day], [4, crc(body)], [4, body.length], [4, body.length], [2, n.length], [2, 0]];
    index.push(pack([4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), n);
    const head = pack([4, 0x04034b50], ...same);
    parts.push(head, n, body);
    at += head.length + n.length + body.length;
  }
  const size = index.reduce((s, b) => s + b.length, 0), all = [...parts, ...index, pack([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0])];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  all.reduce((p, b) => { out.set(b, p); return p + b.length; }, 0);
  return out;
}

export function workbook(tables: Table[]): Uint8Array<ArrayBuffer> {
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pkg = 'http://schemas.openxmlformats.org/package/2006', type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    ['[Content_Types].xml', `${X}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${tables.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="${pkg}/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${tables.map((t, i) => `<sheet name="${esc(t.name)}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${pkg}/relationships">${tables.map((_, i) => `<Relationship Id="r${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="s" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', X + STYLES],
    ...tables.map((t, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, X + sheet(t)]),
  ]);
}
