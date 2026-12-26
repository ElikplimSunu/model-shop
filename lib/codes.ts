// Classification codes for the .ifc file and the COBie tables. The person picks the system and may change every code: an owner's
// own rules decide, so nothing is coded unless they ask. Kept in the browser, because an office uses the same codes from job to job.
import { type Building } from './building.ts';
import { roomsOf } from './rooms.ts';

export const PARTS = { outside: 'Outside walls', inside: 'Inside walls', door: 'Doors', window: 'Windows', floor: 'Floor slabs', roof: 'Roof', room: 'Rooms' } as const;
export type PartKind = keyof typeof PARTS;
export type System = 'uniclass' | 'omniclass';
export type Codes = { system: System } & Record<PartKind, string> & { rooms: Record<string, string> }; // rooms: a code by room name, before the one for all rooms

/** What each system is called in a file, who keeps it, which edition the codes below were looked up in, and the names of those codes. Uniclass is CC BY-ND 4.0. */
export const SYSTEMS: Record<System, { name: string; source: string; edition: string; url: string; start: Record<PartKind, string>; titles: Record<string, string>; rooms: string[] }> = {
  uniclass: {
    name: 'Uniclass', source: 'NBS', edition: 'October 2026', url: 'https://uniclass.thenbs.com',
    start: { outside: 'EF_25_10_25', inside: 'EF_25_10_40', door: 'EF_25_30_25', window: 'EF_25_30_97', floor: 'EF_30_20', roof: 'EF_30_10', room: '' },
    titles: {
      EF_25_10: 'Walls', EF_25_10_25: 'External walls', EF_25_10_40: 'Internal walls', EF_25_30_25: 'Doors', EF_25_30_97: 'Windows', EF_30_20: 'Floors', EF_30_10: 'Roofs',
      SL_20_15: 'Administrative spaces', SL_20_15_50: 'Meeting rooms', SL_20_15_59: 'Offices', SL_35_10: 'Medical spaces', SL_35_80: 'Sanitary spaces', SL_35_80_03: 'Accessible toilets', SL_35_80_89: 'Toilets',
      SL_45: 'Residential spaces', SL_90_10: 'Circulation spaces', SL_90_20: 'Common spaces', SL_90_20_85: 'Staff rooms', SL_90_20_96: 'Waiting rooms', SL_90_50: 'Storage spaces', SL_90_90: 'Plant and control spaces',
    },
    rooms: ['SL_20_15_59', 'SL_20_15_50', 'SL_35_10', 'SL_35_80_89', 'SL_35_80_03', 'SL_45', 'SL_90_10', 'SL_90_20', 'SL_90_20_85', 'SL_90_20_96', 'SL_90_50', 'SL_90_90'],
  },
  // CSI licenses OmniClass to makers of software, so none of its codes or titles are in this app: the person types their own
  omniclass: { name: 'OmniClass', source: 'CSI', edition: 'Not stated', url: 'https://www.csiresources.org/standards/omniclass', start: { outside: '', inside: '', door: '', window: '', floor: '', roof: '', room: '' }, titles: {}, rooms: [] },
};

export const startCodes = (system: System): Codes => ({ system, ...SYSTEMS[system].start, rooms: {} });

/** The code for a room: its own name's, or else the one for all rooms. */
export const roomCode = (c: Codes, name: string | null) => (name && Object.hasOwn(c.rooms, name) && c.rooms[name]) || c.room;
export const titleOf = (c: Codes, code: string) => (Object.hasOwn(SYSTEMS[c.system].titles, code) ? SYSTEMS[c.system].titles[code] : null);
/** The names a building's rooms go by, each once. */
export const roomNames = (b: Building) => [...new Set(b.levels.flatMap((lv) => roomsOf(b, lv).flatMap((r) => (r.name ? [r.name] : []))))].sort((a, z) => a.localeCompare(z, 'en', { numeric: true }));

/** Codes as they came from a browser's storage or a request: the known fields only, as short plain text, or null when they are not codes. */
export function readCodes(from: unknown): Codes | null {
  const c = from as Partial<Codes> | null;
  if (!c || typeof c !== 'object' || typeof c.system !== 'string' || !Object.hasOwn(SYSTEMS, c.system)) return null;
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '');
  const out = { system: c.system as System, rooms: {} as Record<string, string> } as Codes;
  for (const k of Object.keys(PARTS) as PartKind[]) out[k] = text(c[k]);
  if (c.rooms && typeof c.rooms === 'object') out.rooms = Object.fromEntries(Object.entries(c.rooms).slice(0, 2000).map(([k, v]) => [k.slice(0, 200), text(v)]).filter(([, v]) => v));
  return out;
}
