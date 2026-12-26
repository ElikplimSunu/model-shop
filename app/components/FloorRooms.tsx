'use client';

import type { Building, Level } from '@/lib/building';
import { roomDoubts, toDxf, toGeoJson } from '@/lib/outlines';
import { roomsOf, type Rule } from '@/lib/rooms';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'floor';

/** One floor's rooms: the list with areas, what to check first, and the outlines as files. All of it is worked out in the browser. */
export default function FloorRooms({ b, lv, rule, open }: { b: Building; lv: Level; rule: Rule; open: boolean }) {
  const rooms = roomsOf(b, lv, rule), doubts = roomDoubts(b, lv);
  if (!rooms.length) return null;
  const save = (text: string, type: string, ext: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = `${slug(b.name)}-${slug(lv.name)}-rooms.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <details open={open}>
      <summary>{rooms.length} room{rooms.length === 1 ? '' : 's'}, {rooms.reduce((s, r) => s + r.area, 0).toFixed(1)} m²{doubts.length > 0 && <>, <b>{doubts.length} to check</b></>}</summary>
      {doubts.length > 0 && <ul className="doubts" aria-label={`To check on ${lv.name}`}>{doubts.map((d, i) => <li key={i}>{d}</li>)}</ul>}
      <table className="rooms">
        <thead><tr><th scope="col">Room</th><th scope="col">Area</th></tr></thead>
        <tbody>
          {rooms.map((r, i) => <tr key={i} data-check={r.labels !== 1 || undefined}><td>{r.number && <span className="num">{r.number} </span>}{r.name ?? (r.number ? '' : 'No name')}</td><td className="num">{r.area.toFixed(1)} m²</td></tr>)}
        </tbody>
      </table>
      <p className="files">Room outlines:
        <button type="button" aria-label={`Download the room outlines of ${lv.name} as DXF`} onClick={() => save(toDxf(b, lv, rule), 'application/dxf', 'dxf')}>.dxf</button>
        <button type="button" aria-label={`Download the room outlines of ${lv.name} as GeoJSON`} onClick={() => save(toGeoJson(b, lv, rule), 'application/geo+json', 'geojson')}>.geojson</button>
      </p>
    </details>
  );
}
