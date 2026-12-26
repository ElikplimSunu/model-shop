/** What a drawing file is by how it starts, whatever its name says, or why it cannot be read. */
export function kindOf(bytes: Uint8Array): { kind: 'pdf' | 'dxf'; error?: undefined } | { kind: null; error: string } {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
  if (start.startsWith('%PDF-')) return { kind: 'pdf' };
  if (/^AC(10|1\.|2\.)/.test(start)) return { kind: null, error: 'That is a DWG, a closed format this app cannot open. Save it as a DXF and upload that: in AutoCAD, Save As and choose DXF, or type DXFOUT. Without AutoCAD, the free ODA File Converter does the same.' };
  if (start.startsWith('AutoCAD Binary DXF') || /^(?:\xef\xbb\xbf)?\s*(?:999\r?\n.*\r?\n\s*)*0\s*\r?\n\s*SECTION\b/.test(start)) return { kind: 'dxf' };
  return { kind: null, error: 'That is not a PDF or a DXF. Upload the drawing set as one of those.' };
}
