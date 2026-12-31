'use client';

import { useEffect, useRef } from 'react';
import type { Building } from '@/lib/building';
import { doubtOf, roomDoubts, toDxf, toGeoJson } from '@/lib/outlines';
import { roomsOf, type Rule } from '@/lib/rooms';
import { keyOf, titleOf, type Picked } from './FloorPlan';
import { download, type FileKind, slug } from '@/lib/save';


/** One floor's rooms: the list with areas, what to check first, and the outlines as files. All of it is worked out in the browser. */
export default function FloorRooms({ b, level, rule, open, picked, onPick }: { b: Building; level: number; rule: Rule; open: boolean; picked: Picked; onPick: (p: Picked) => void }) {
  const lv = b.levels[level], here = picked?.level === level ? picked.at : null;
  const list = useRef<HTMLDetailsElement>(null);
  useEffect(() => { // picked on the plan: bring its row into sight, where the list scrolls on its own
    if (here && matchMedia('(min-width: 1200px)').matches) list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [here]);
  const rooms = roomsOf(b, lv, rule), doubts = roomDoubts(b, lv);
  if (!rooms.length) return null;
  return (
    <details ref={list} open={open || !!here}>
      <summary>{rooms.length} room{rooms.length === 1 ? '' : 's'}, {rooms.reduce((s, r) => s + r.area, 0).toFixed(1)} m²{doubts.length > 0 && <>, <b>{doubts.length} to check</b></>}</summary>
      {doubts.length > 0 && <ul className="doubts" aria-label={`To check on ${lv.name}`}>{doubts.map((d, i) => <li key={i}>{d}</li>)}</ul>}
      <table className="rooms">
        <thead><tr><th scope="col">Room</th><th scope="col">Area</th></tr></thead>
        <tbody>
          {rooms.map((r) => {
            const key = keyOf(r), on = key === here;
            return (
              <tr key={key} data-check={!!doubtOf(b, lv, r) || undefined} data-on={on || undefined} onClick={() => onPick(on ? null : { level, at: key })}>
                <td><button type="button" aria-pressed={on} title="Show it on the plan">{r.number && <span className="num">{r.number} </span>}{r.number && !r.name ? '' : r.name ?? titleOf(r)}</button></td>
                <td className="num">{r.area.toFixed(1)} m²</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}

/** The outlines of one floor's rooms, as files. */
export function Outlines({ b, level, rule }: { b: Building; level: number; rule: Rule }) {
  const lv = b.levels[level];
  const save = (text: string, ext: FileKind) => download(text, `${slug(b.name)}-${slug(lv.name, 'floor')}-rooms`, ext);
  return (
    <li className="files"><span>{lv.name}</span>
      <button type="button" aria-label={`Download the room outlines of ${lv.name} as DXF`} onClick={() => save(toDxf(b, lv, rule), 'dxf')}>.dxf</button>
      <button type="button" aria-label={`Download the room outlines of ${lv.name} as GeoJSON`} onClick={() => save(toGeoJson(b, lv, rule), 'geojson')}>.geojson</button>
    </li>
  );
}
