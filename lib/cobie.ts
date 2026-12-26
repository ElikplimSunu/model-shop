// The rooms, floors, doors and windows of a building as COBie tables (version 2.4, the sheets and columns of the US National BIM Standard).
// COBie wants a word in every column, so what a drawing does not say (maker, serial number, warranty) is "n/a", for the owner's team to fill in.
import { wallsOf, type Building, type Level, type Opening, type Point } from './building.ts';
import { roomCode, titleOf, type Codes, type PartKind } from './codes.ts';
import { holds, roomsOf, type Room } from './rooms.ts';
import type { Cell, Table } from './xlsx.ts';

const NA = 'n/a', EXT = ['ExtSystem', 'ExtObject', 'ExtIdentifier'], MADE = ['Name', 'CreatedBy', 'CreatedOn'];
const HEADS = {
  Contact: ['Email', 'CreatedBy', 'CreatedOn', 'Category', 'Company', 'Phone', ...EXT, 'Department', 'OrganizationCode', 'GivenName', 'FamilyName', 'Street', 'PostalBox', 'Town', 'StateRegion', 'PostalCode', 'Country'],
  Facility: [...MADE, 'Category', 'ProjectName', 'SiteName', 'LinearUnits', 'AreaUnits', 'VolumeUnits', 'CurrencyUnit', 'AreaMeasurement', 'ExternalSystem', 'ExternalProjectObject', 'ExternalProjectIdentifier', 'ExternalSiteObject', 'ExternalSiteIdentifier', 'ExternalFacilityObject', 'ExternalFacilityIdentifier', 'Description', 'ProjectDescription', 'SiteDescription', 'Phase'],
  Floor: [...MADE, 'Category', ...EXT, 'Description', 'Elevation', 'Height'],
  Space: [...MADE, 'Category', 'FloorName', 'Description', ...EXT, 'RoomTag', 'UsableHeight', 'GrossArea', 'NetArea'],
  Type: [...MADE, 'Category', 'Description', 'AssetType', 'Manufacturer', 'ModelNumber', 'WarrantyGuarantorParts', 'WarrantyDurationParts', 'WarrantyGuarantorLabor', 'WarrantyDurationLabor', 'WarrantyDurationUnit', ...EXT, 'ReplacementCost', 'ExpectedLife', 'DurationUnit', 'WarrantyDescription',
    'NominalLength', 'NominalWidth', 'NominalHeight', 'ModelReference', 'Shape', 'Size', 'Color', 'Finish', 'Grade', 'Material', 'Constituents', 'Features', 'AccessibilityPerformance', 'CodePerformance', 'SustainabilityPerformance'],
  Component: [...MADE, 'TypeName', 'Space', 'Description', ...EXT, 'SerialNumber', 'InstallationDate', 'WarrantyStartDate', 'TagNumber', 'BarCode', 'AssetIdentifier'],
} as const;
type Sheet = keyof typeof HEADS;

const r3 = (v: number) => +v.toFixed(3);
const isDoor = (o: Opening) => o.kind === 'door' || (o.kind === undefined && o.sill === undefined);

/** Every row of a sheet needs a name of its own, and a comma splits a list of names in COBie. */
function namer() {
  const used = new Set<string>();
  return (want: string, more = '') => {
    const base = want.replace(/\s*,\s*/g, ' ').trim() || 'Unnamed', tries = [base, ...(more ? [`${base} ${more.replace(/\s*,\s*/g, ' ')}`] : [])];
    let name = tries.find((t) => !used.has(t.toLowerCase()));
    for (let n = 2; !name; n++) if (!used.has(`${tries.at(-1)} ${n}`.toLowerCase())) name = `${tries.at(-1)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  };
}

/** The rooms on the two sides of a door or window, looked for just past the faces of its wall. */
function beside(b: Building, lv: Level, o: Opening, rooms: Room[]): number[] {
  const w = wallsOf(lv)[o.wall], u = [(w.to[0] - w.from[0]) / w.length, (w.to[1] - w.from[1]) / w.length], s = o.at + o.width / 2, d = (w.thickness ?? b.wallThickness) / 2 + 0.1;
  return [d, -d].flatMap((k) => { const p: Point = [w.from[0] + u[0] * s - u[1] * k, w.from[1] + u[1] * s + u[0] * k], i = rooms.findIndex((r) => holds(r, p)); return i < 0 ? [] : [i]; });
}

/** The COBie workbook's sheets. `by` is the email of whoever hands it over: COBie puts it on every row. `on` is when. */
export function cobie(b: Building, codes: Codes | null, by: string, on: Date): Table[] {
  const who = by.trim() || NA, when = on.toISOString().slice(0, 19), rows: Record<Sheet, Cell[][]> = { Contact: [], Facility: [], Floor: [], Space: [], Type: [], Component: [] };
  const add = (sheet: Sheet, row: Record<string, Cell>) => rows[sheet].push(HEADS[sheet].map((k) => row[k] ?? (k === 'CreatedBy' ? who : k === 'CreatedOn' ? when : k === 'ExtSystem' || k === 'ExternalSystem' ? 'Model Shop' : NA)));
  const category = (code: string) => { const t = codes && titleOf(codes, code); return code ? (t ? `${code} : ${t}` : code) : NA; };
  const coded = (k: PartKind) => (codes ? category(codes[k]) : NA);

  add('Contact', { Email: who, Category: NA });
  add('Facility', { Name: b.name, ProjectName: b.name, SiteName: 'Site', LinearUnits: 'meters', AreaUnits: 'square meters', VolumeUnits: 'cubic meters', AreaMeasurement: 'Inside faces of the walls, doorways closed',
    ExternalProjectObject: 'IfcProject', ExternalSiteObject: 'IfcSite', ExternalFacilityObject: 'IfcBuilding', Description: b.source ? `Read from a drawing by Model Shop on ${b.source.read}` : 'Built from typed measurements in Model Shop' });

  const floorName = namer(), spaceName = namer(), typeName = namer(), partName = namer(), types = new Map<string, string>();
  let up = b.base ?? 0;
  for (const lv of b.levels) {
    const floor = floorName(lv.name), rooms = roomsOf(b, lv);
    add('Floor', { Name: floor, ExtObject: 'IfcBuildingStorey', Description: lv.name, Elevation: r3(up), Height: lv.height });
    const names = rooms.map((r, i) => {
      const Name = spaceName(r.number ?? r.name ?? `Room ${i + 1}`, floor);
      add('Space', { Name, Category: codes ? category(roomCode(codes, r.name)) : NA, FloorName: floor, Description: r.name ?? 'No name on the drawing', ExtObject: 'IfcSpace', RoomTag: r.number, UsableHeight: lv.height, NetArea: r3(r.area) });
      return Name;
    });
    for (const o of lv.openings ?? []) {
      const door = isDoor(o), word = door ? 'Door' : 'Window', size = `${Math.round(o.width * 1000)} x ${Math.round(o.height * 1000)}`, key = [word, o.tag ?? '', size, o.door ?? ''].join('|'); // one mark drawn in two sizes is two types
      if (!types.has(key)) {
        types.set(key, typeName(o.tag ? `${word} type ${o.tag}` : `${word} ${size}`, o.tag ? size : o.door));
        add('Type', { Name: types.get(key)!, Category: coded(door ? 'door' : 'window'), Description: `${word}, ${size} mm${o.door ? `, ${o.door}` : ''}`, AssetType: 'Fixed', ExtObject: door ? 'IfcDoorStyle' : 'IfcWindowStyle', NominalWidth: r3(o.width), NominalHeight: r3(o.height), Size: `${size} mm` });
      }
      const near = [...new Set(beside(b, lv, o, rooms).map((i) => names[i]))];
      add('Component', { Name: partName(`${word} ${o.tag ?? size}`, '1'), TypeName: types.get(key)!, Space: near.join(',') || NA, Description: `${word}${near.length > 1 ? ' between two rooms' : ''} on ${floor}`, ExtObject: door ? 'IfcDoor' : 'IfcWindow', TagNumber: o.tag ?? NA });
    }
    up += lv.height + (b.slab ?? 0.2);
  }
  return (Object.keys(HEADS) as Sheet[]).map((name) => ({ name, head: [...HEADS[name]], widths: HEADS[name].map((h, i) => (i === 0 || /Description|Category|Space$/.test(h) ? 30 : 16)), rows: rows[name] }));
}
