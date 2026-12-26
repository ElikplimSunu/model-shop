'use client';

import type { Building, Level } from '@/lib/building';
import { roomDoubts, toDxf, toGeoJson } from '@/lib/outlines';
import { roomsOf, type Rule } from '@/lib/rooms';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'floor';

/** One floor's rooms: the list with areas, what to check first, and the outlines as files. All of it is worked out in the browser. */
export default function FloorRooms({ b, lv, rule }: { b: Building; lv: Level; rule: Rule }) {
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
    <details>
      <summary>{rooms.length} room{rooms.length === 1 ? '' : 's'}, {rooms.reduce((s, r) => s + r.area, 0).toFixed(1)} m²{doubts.length > 0 && `, ${doubts.length} to check`}</summary>
      <ul className="rooms">
        {rooms.map((r, i) => <li key={i}><span>{[r.number, r.name].filter(Boolean).join(' ') || 'No name'}</span><span>{r.area.toFixed(1)} m²</span></li>)}
      </ul>
      {doubts.length > 0 && <ul className="doubts" aria-label={`To check on ${lv.name}`}>{doubts.map((d, i) => <li key={i}>{d}</li>)}</ul>}
      <p className="files">
        Outlines: <button type="button" className="linkish" aria-label={`Download the room outlines of ${lv.name} as DXF`} onClick={() => save(toDxf(b, lv, rule), 'application/dxf', 'dxf')}>.dxf</button>
        {' · '}<button type="button" className="linkish" aria-label={`Download the room outlines of ${lv.name} as GeoJSON`} onClick={() => save(toGeoJson(b, lv, rule), 'application/geo+json', 'geojson')}>.geojson</button>
      </p>
    </details>
  );
}
