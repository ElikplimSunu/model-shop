'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building, Point } from '@/lib/building';
import { floorsOf } from '@/lib/edit';
import { called } from '@/lib/find';
import { roomsOf, type Room } from '@/lib/rooms';
import { finishOf, FINISHES, flatOf, nameFor, setFinish, SIDES, sortOf, stripsOf, type Side } from '@/lib/surfaces';
import { areaOf } from './Solids';

// Floors, walls and ceilings with a surface (lib/surfaces.ts says which). Every pattern is drawn here, by these few lines: no picture of anybody's is used.

/** The same grains every time, so that a floor looks alike in every room and on every computer. */
const grains = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
type Draw = (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => void;
const lighter = (hex: string, by: number) => `#${new THREE.Color(hex).offsetHSL(0, 0, by).getHexString()}`;

/** Clouds that go on over the edge: soft patches of light and dark, from large to small. */
function cloud(g: CanvasRenderingContext2D, w: number, h: number, r: () => number, deep: number, coarse = 4, fine = 5) {
  const sum = new Float32Array(w * h);
  for (let o = 0, n = coarse, a = 1; o < fine; o++, n *= 2, a *= 0.55) {
    const grid = Float32Array.from({ length: n * n }, r), soft = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < h; y++) {
      const v = (y / h) * n, j = Math.floor(v), ty = soft(v - j), [r0, r1] = [(j % n) * n, ((j + 1) % n) * n];
      for (let x = 0; x < w; x++) { const u = (x / w) * n, i = Math.floor(u), tx = soft(u - i), k = (i + 1) % n; sum[y * w + x] += a * ((grid[r0 + i] * (1 - tx) + grid[r0 + k] * tx) * (1 - ty) + (grid[r1 + i] * (1 - tx) + grid[r1 + k] * tx) * ty - 0.5); }
    }
  }
  const p = g.getImageData(0, 0, w, h);
  for (let i = 0; i < sum.length; i++) for (let c = 0; c < 3; c++) p.data[i * 4 + c] += sum[i] * deep;
  g.putImageData(p, 0, 0);
}
/** Small specks, each a pixel or so: the pile of a carpet, the grain of stone. */
function specks(g: CanvasRenderingContext2D, w: number, h: number, r: () => number, deep: number) {
  const p = g.getImageData(0, 0, w, h);
  for (let i = 0; i < p.data.length; i += 4) { const v = (r() - 0.5) * deep; for (let c = 0; c < 3; c++) p.data[i + c] += v; }
  g.putImageData(p, 0, 0);
}
/** Boards of wood, `rows` of them, laid along x and never ending side by side. */
const boards = (tone: string, rows: number, gap = 2): Draw => (g, w, h, r) => {
  const high = h / rows;
  for (let i = 0; i < rows; i++) {
    const start = ((i * 0.382) % 1) * w, tones = [0, 1].map(() => (r() - 0.5) * 0.07);
    for (const k of [0, 1]) {
      const x0 = start + (k * w) / 2, y0 = i * high;
      for (const x of [x0, x0 - w]) { g.save(); g.beginPath(); g.rect(x, y0, w / 2, high); g.clip(); g.fillStyle = lighter(tone, tones[k]); g.fillRect(x, y0, w / 2, high); g.restore(); }
      const veins = Array.from({ length: 26 }, () => ({ y: r() * high, a: 0.03 + r() * 0.09, wide: 0.6 + r() * 2.2, bend: (r() - 0.5) * 7, dark: r() > 0.3 }));
      for (const x of [x0, x0 - w]) {
        g.save(); g.beginPath(); g.rect(x, y0, w / 2, high); g.clip();
        for (const v of veins) { g.strokeStyle = v.dark ? `rgba(60,34,14,${v.a})` : `rgba(255,240,214,${v.a})`; g.lineWidth = v.wide; g.beginPath(); g.moveTo(x, y0 + v.y); g.bezierCurveTo(x + w / 6, y0 + v.y + v.bend, x + w / 3, y0 + v.y - v.bend, x + w / 2, y0 + v.y + v.bend / 2); g.stroke(); }
        g.fillStyle = 'rgba(40,22,10,.45)'; g.fillRect(x, y0, gap * 0.8, high); g.restore();
      }
    }
    g.fillStyle = 'rgba(40,22,10,.5)'; g.fillRect(0, i * high, w, gap);
  }
  specks(g, w, h, r, 7);
};
/** Tiles, `nx` by `ny` of them, with a joint; `shift` moves every other row by half a tile. */
const tiled = (tone: string, joint: string, nx: number, ny: number, gap: number, vary: number, more?: { shift?: boolean; clouds?: number; specks?: number }): Draw => (g, w, h, r) => {
  const [tw, th] = [w / nx, h / ny];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = i * tw + (more?.shift && j % 2 ? tw / 2 : 0);
    g.fillStyle = lighter(tone, (r() - 0.5) * vary);
    for (const at of [x, x - w]) g.fillRect(at, j * th, tw, th);
  }
  if (more?.clouds) cloud(g, w, h, r, more.clouds);
  if (more?.specks) specks(g, w, h, r, more.specks);
  g.fillStyle = joint;
  for (let j = 0; j < ny; j++) { g.fillRect(0, j * th - gap / 2, w, gap); if (!j) g.fillRect(0, h - gap / 2, w, gap); for (let i = 0; i <= nx; i++) for (const x of [i * tw + (more?.shift && j % 2 ? tw / 2 : 0)]) g.fillRect(x - gap / 2, j * th, gap, th); }
};
const flat = (tone: string, clouds: number, grain: number): Draw => (g, w, h, r) => { g.fillStyle = tone; g.fillRect(0, 0, w, h); if (clouds) cloud(g, w, h, r, clouds); if (grain) specks(g, w, h, r, grain); };
/** Office carpet comes in squares, laid with the pile of each across that of the next. */
const carpet = (tone: string): Draw => (g, w, h, r) => {
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    g.fillStyle = lighter(tone, (i + j) % 2 ? 0.012 : -0.012); g.fillRect((i * w) / 2, (j * h) / 2, w / 2, h / 2);
    g.fillStyle = 'rgba(0,0,0,.09)';
    for (let k = 0; k < 64; k++) if ((i + j) % 2) g.fillRect((i * w) / 2 + (k * w) / 128, (j * h) / 2, w / 256, h / 2); else g.fillRect((i * w) / 2, (j * h) / 2 + (k * h) / 128, w / 2, h / 256);
  }
  specks(g, w, h, r, 34);
};
const terrazzo: Draw = (g, w, h, r) => {
  flat('#dcd8cf', 10, 5)(g, w, h, r);
  const tones = ['#8f8a80', '#b9b1a3', '#6d6a66', '#c9b79f', '#f3f0ea', '#a5907b'];
  for (let i = 0; i < 1500; i++) {
    const [x, y, s, a, n] = [r() * w, r() * h, 2 + r() ** 3 * 13, r() * 6.3, 4 + Math.floor(r() * 3)], shape = Array.from({ length: n }, (_, k) => [Math.cos(a + (k * 6.28) / n) * s * (0.6 + r() * 0.5), Math.sin(a + (k * 6.28) / n) * s * (0.5 + r() * 0.4)]);
    g.fillStyle = tones[Math.floor(r() * tones.length)];
    for (const dx of [0, -w, w]) for (const dy of [0, -h, h]) { if (x + dx < -16 || x + dx > w + 16 || y + dy < -16 || y + dy > h + 16) continue; g.beginPath(); shape.forEach(([u, v], k) => g[k ? 'lineTo' : 'moveTo'](x + dx + u, y + dy + v)); g.fill(); }
  }
};
const ceilingTiles: Draw = (g, w, h, r) => {
  flat('#f0efeb', 5, 6)(g, w, h, r);
  g.fillStyle = 'rgba(70,70,66,.28)';
  for (let i = 0; i < 900; i++) g.fillRect(r() * w, r() * h, 1.4, 1.4);
  g.fillStyle = '#fbfbf9'; g.fillRect(0, 0, w, h * 0.02); g.fillRect(0, h * 0.98, w, h * 0.02); g.fillRect(0, 0, w * 0.02, h); g.fillRect(w * 0.98, 0, w * 0.02, h);
  g.fillStyle = 'rgba(60,60,56,.22)'; g.fillRect(w * 0.02, h * 0.02, w * 0.96, 2); g.fillRect(w * 0.02, h * 0.02, 2, h * 0.96);
};

/** How each looks: a plain colour, or a pattern with its true size in metres, across and up. */
const LOOKS: Record<Side, Record<string, { rough: number } & ({ tone: string } | { size: Point; draw: Draw; px?: number })>> = {
  floor: {
    oak: { size: [2.4, 1.44], draw: boards('#bf935f', 8), rough: 0.55, px: 1024 }, walnut: { size: [2.4, 1.44], draw: boards('#6e4c34', 8), rough: 0.5, px: 1024 },
    carpet: { size: [1, 1], draw: carpet('#7b7e80'), rough: 1 }, carpetblue: { size: [1, 1], draw: carpet('#4d6076'), rough: 1 },
    vinyl: { size: [1.5, 1.5], draw: flat('#c3c5c1', 9, 12), rough: 0.45 }, tiles: { size: [1.2, 1.2], draw: tiled('#dcd7cd', '#a9a49a', 2, 4, 3, 0.02, { clouds: 9, specks: 4 }), rough: 0.3 },
    slate: { size: [1.2, 1.2], draw: tiled('#55585a', '#3a3c3d', 2, 3, 3, 0.05, { clouds: 34, specks: 8 }), rough: 0.6 }, terrazzo: { size: [1.2, 1.2], draw: terrazzo, rough: 0.3, px: 1024 }, concrete: { size: [3, 3], draw: flat('#a5a39e', 26, 7), rough: 0.7 },
  },
  wall: {
    white: { tone: '#f3f2ee', rough: 0.9 }, cream: { tone: '#ece2cd', rough: 0.9 }, grey: { tone: '#c0c1be', rough: 0.9 }, green: { tone: '#a9b8a3', rough: 0.9 }, blue: { tone: '#93a8b8', rough: 0.9 }, clay: { tone: '#b97960', rough: 0.9 },
    tiles: { size: [0.8, 0.8], draw: tiled('#f1f1ee', '#b9b9b4', 4, 8, 4, 0.012, { shift: true }), rough: 0.18 }, brick: { size: [0.9, 0.6], draw: tiled('#9c5a43', '#b5aa9b', 4, 8, 7, 0.09, { shift: true, clouds: 26, specks: 26 }), rough: 0.95 },
    panel: { size: [2.4, 0.96], draw: boards('#b98d5c', 8, 3), rough: 0.6 }, concrete: { size: [3, 3], draw: flat('#b1afaa', 22, 6), rough: 0.85 },
  },
  ceiling: { plaster: { tone: '#f5f4f0', rough: 0.95 }, grid: { size: [0.6, 0.6], draw: ceilingTiles, rough: 0.95 }, boards: { size: [2.4, 1.2], draw: boards('#c9a271', 8), rough: 0.7 }, concrete: { size: [3, 3], draw: flat('#b1afaa', 22, 6), rough: 0.85 } },
};

const made = new Map<string, THREE.MeshStandardMaterial>(); // each drawn once, and kept: every building uses the same few
function materialOf(side: Side, is: string) {
  const k = `${side}|${is}`, had = made.get(k), look = LOOKS[side][is];
  if (had) return had;
  const mat = new THREE.MeshStandardMaterial({ roughness: look.rough, name: FINISHES[side][is] });
  if ('tone' in look) mat.color.set(look.tone);
  else {
    const c = document.createElement('canvas'), px = look.px ?? 512;
    c.width = c.height = px;
    look.draw(c.getContext('2d', { willReadFrequently: true })!, px, px, grains([...k].reduce((s, x) => s * 31 + x.charCodeAt(0), 7) | 0));
    mat.map = Object.assign(new THREE.CanvasTexture(c), { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
  }
  made.set(k, mat);
  return mat;
}

const OFF = 0.003; // metres before the wall or over the floor it lies on, so that the two do not fight for the same place
/** The surface of one side of a room, or null where nothing is known about it. Patterns run with the longest wall. */
function skinOf(b: Building, level: number, room: Room, side: Side, floor: number): { is: string; geo: THREE.BufferGeometry } | null {
  const lv = b.levels[level], { is } = finishOf(b, lv, room)[side];
  if (!is) return null;
  const look = LOOKS[side][is], [w, h] = 'size' in look ? look.size : [1, 1];
  if (side !== 'wall') {
    const long = room.outline.map((p, i) => { const q = room.outline[(i + 1) % room.outline.length]; return [q[0] - p[0], q[1] - p[1]]; }).sort((p, q) => Math.hypot(...q) - Math.hypot(...p))[0], turn = Math.atan2(long[1], long[0]), [c, s] = [Math.cos(turn), Math.sin(turn)], [ox, oy] = room.outline[0];
    const all = flatOf(b, level, room, side).map(([ring, holes]) => {
      const g = new THREE.ShapeGeometry(areaOf(ring, holes)), at = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < at.count; i++) { const [x, y] = [at.getX(i) - ox, at.getY(i) - oy]; uv.setXY(i, (x * c + y * s) / w, (y * c - x * s) / h); }
      if (side === 'ceiling') { const k = g.index!; for (let i = 0; i < k.count; i += 3) { const a = k.getX(i); k.setX(i, k.getX(i + 1)); k.setX(i + 1, a); } g.attributes.normal.array.fill(0); for (let i = 0; i < at.count; i++) g.attributes.normal.setZ(i, -1); } // seen from below
      return g.rotateX(-Math.PI / 2).translate(0, floor + (side === 'floor' ? OFF : lv.height - OFF), 0);
    });
    return all.length ? { is, geo: mergeGeometries(all) } : null;
  }
  const at: number[] = [], n: number[] = [], uv: number[] = [], k: number[] = [], up = is === 'panel'; // panels stand upright
  for (const { from, to, low, top, along } of stripsOf(b, lv, room)) {
    const L = Math.hypot(to[0] - from[0], to[1] - from[1]), [ux, uy] = [(to[0] - from[0]) / L, (to[1] - from[1]) / L], [nx, ny] = [-uy, ux], i = at.length / 3, o = 0.002; // o: strips lie 2 mm over each other, or a hair of what is behind shows between them
    for (const [d, z] of [[-o, low], [L + o, low], [L + o, top], [-o, top]] as const) { const u = -along - d; at.push(from[0] + ux * d + nx * OFF, floor + z, -(from[1] + uy * d + ny * OFF)); n.push(nx, 0, -ny); uv.push(...(up ? [z / w, u / h] : [u / w, z / h])); }
    k.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }
  if (!at.length) return null;
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(k);
  return { is, geo };
}

/** The soft dark where a wall meets the floor, the ceiling or another wall. Light does not reach in there, and the eye reads the shape of a room by it. Each piece fades from its edge in two steps. */
function duskOf(b: Building, level: number, room: Room, floor: number) {
  const lv = b.levels[level], at: number[] = [], paint: number[] = [], k: number[] = [], up = OFF * 2;
  const DEEP = [[0, 0.24], [0.1, 0.1], [0.42, 0]]; // metres from the edge, and how dark
  /** A band along an edge: `on(t, d)` is the point at t (0 to 1) along it and d metres off it. */
  const band = (on: (t: 0 | 1, d: number) => [number, number, number], soft = 1) => { const i = at.length / 3; for (const [d, a] of DEEP) for (const t of [0, 1] as const) { at.push(...on(t, d)); paint.push(1, 1, 1, a * soft); } for (const j of [i, i + 2]) k.push(j, j + 1, j + 3, j, j + 3, j + 2); };
  for (const { from, to, low, top, turns } of stripsOf(b, lv, room)) {
    const L = Math.hypot(to[0] - from[0], to[1] - from[1]), [ux, uy] = [(to[0] - from[0]) / L, (to[1] - from[1]) / L], lean = turns.map((a) => Math.tan(Math.max(-1.2, Math.min(1.2, a)) / 2));
    const put = (s: number, off: number, z: number): [number, number, number] => [from[0] + ux * s - uy * off, floor + z, -(from[1] + uy * s + ux * off)], wall = (s: number, z: number) => put(s, up, z);
    const flat = (z: number) => band((t, d) => put(t ? Math.max(L / 2, L - d * lean[1]) : Math.min(L / 2, d * lean[0]), d, z)); // cut on the slant at a corner, where the next wall's begins
    if (low === 0) { flat(up); band((t, d) => wall(t * L, d), 0.8); }
    if (top >= lv.height - 1e-6) { flat(lv.height - up); band((t, d) => wall(t * L, lv.height - d), 0.8); }
    if (turns[0] > 0.5) band((t, d) => wall(Math.min(d, L), low + t * (top - low)));
    if (turns[1] > 0.5) band((t, d) => wall(L - Math.min(d, L), low + t * (top - low)));
  }
  if (!at.length) return null;
  const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setAttribute('color', new THREE.Float32BufferAttribute(paint, 4));
  geo.setIndex(k);
  return geo;
}

const TILE = 20; // metres, as in Solids.tsx
const DUSK = new THREE.MeshBasicMaterial({ color: '#1a1714', vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
/** All surfaces of the floors that are shown, as few bodies as will do. `open`: the top one is looked into from above, so it has no ceiling. `inside`: someone walks there, and sees the corners go dark. */
export function Surfaces({ b, levels, open, inside }: { b: Building; levels: number; open: boolean; inside: boolean }) {
  const bodies = useMemo(() => {
    const floors = floorsOf(b), by = new Map<string, THREE.BufferGeometry[]>();
    const add = (level: number, room: Room, side: string, is: string, geo: THREE.BufferGeometry) => { const key = [side, is, level, ...room.at.map((v) => Math.floor(v / TILE))].join('|'), l = by.get(key); if (l) l.push(geo); else by.set(key, [geo]); };
    b.levels.slice(0, levels).forEach((lv, level) => roomsOf(b, lv).forEach((room) => {
      for (const side of SIDES) { const skin = side === 'ceiling' && open && level === levels - 1 ? null : skinOf(b, level, room, side, floors[level]); if (skin) add(level, room, side, skin.is, skin.geo); }
      const dusk = inside && duskOf(b, level, room, floors[level]);
      if (dusk) add(level, room, 'dusk', '', dusk);
    }));
    return [...by].map(([key, all]) => { const [side, is] = key.split('|'); return { key, side: side as Side | 'dusk', is, geo: mergeGeometries(all) }; });
  }, [b, levels, open, inside]);
  useEffect(() => () => bodies.forEach((x) => x.geo.dispose()), [bodies]);
  return bodies.map(({ key, side, is, geo }) => (side === 'dusk' ? <mesh key={key} geometry={geo} material={DUSK} renderOrder={-2} /> : <mesh key={key} geometry={geo} material={materialOf(side, is)} userData={{ part: 1 }} receiveShadow />));
}

/** The same for a file: one object for each surface of each room, with the room's name on it. */
export function surfacesFor(b: Building, levels: number, open: boolean) {
  const floors = floorsOf(b), all = new THREE.Group();
  all.name = 'Surfaces';
  b.levels.slice(0, levels).forEach((lv, level) => roomsOf(b, lv).forEach((room) => SIDES.forEach((side) => {
    const skin = side === 'ceiling' && open && level === levels - 1 ? null : skinOf(b, level, room, side, floors[level]);
    if (skin) all.add(Object.assign(new THREE.Mesh(skin.geo, materialOf(side, skin.is)), { name: `${side === 'wall' ? 'Walls' : side === 'floor' ? 'Floor' : 'Ceiling'} of ${called(room)}, ${nameFor(side, finishOf(b, lv, room)[side])}` }));
  })));
  return all;
}

const SAY: Record<Side, string> = { floor: 'Floor', wall: 'Walls', ceiling: 'Ceiling' };
/** What the room has, to be chosen: for it alone, or for every room of its kind. */
export function Finishes({ b, level, room, all, setAll, onChange }: { b: Building; level: number; room: Room; all: boolean; setAll: (on: boolean) => void; onChange: (b: Building) => void }) {
  const looks = finishOf(b, b.levels[level], room), sort = sortOf(room), guess = SIDES.some((s) => looks[s].by === 'assumed' && looks[s].is);
  return (
    <div className="viewbar finishes" role="group" aria-label={`Surfaces of ${called(room)}`}>
      {SIDES.map((side) => (
        <label key={side} className="field">{SAY[side]}
          <select value={looks[side].by === 'assumed' ? '' : looks[side].is!} onChange={(e) => onChange(setFinish(b, level, room, side, e.target.value || null, all))}>
            <option value="">{nameFor(side, { is: side === 'wall' && b.colors?.inside ? null : sort.usual?.[side] ?? null, by: 'assumed' })}</option>
            {Object.entries(FINISHES[side]).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select>
        </label>
      ))}
      <label className="tick"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> For all {sort.name}</label>
      {guess && <small>Assumed: usual for {sort.name}. The drawing does not say.</small>}
    </div>
  );
}
