// The painted pictures of a room, put on the room's own faces. From where a picture was taken one sees the picture itself. From anywhere else one
// sees the model with its own sharp edges and its own surfaces, in the light and the colours of the pictures: a picture pulled over a chair that
// one walks round would smear, light does not. All of it is ordinary textures, so walking costs hardly more than in the plain room, in a headset too.
import * as THREE from 'three';
import { HALF, type From } from '@/lib/imagine';
import type { Room } from '@/lib/rooms';
import { trustOf } from '@/lib/blend';
import { lightOf, OUT, strange, THING } from '@/lib/look';
import { level } from '@/lib/level';
import { unfold, type Tri } from '@/lib/unfold';
import { eyeOf, partOf } from './plates';

/** A picture on its way to the wall: where it was taken from, what was painted, and what our own picture showed there (lib/look.ts). All of one room are `px` points across. */
export type Sheet = { from: From; picture: CanvasImageSource; ours: HTMLCanvasElement; shape: Float32Array };

export const ROUND = 0.35; // metres past the faces of the walls that still belong to a room: its window frames, and the sides of its doorways
export const MOST = 9; // pictures for one room
const SIZE = 1024; // points across: the sheet that a room is unfolded on
const CELL = 8, STEP = 2; // points of the sheet: a cell in which the light is one, and how far apart it is looked at
const ENOUGH = 0.3; // square metres of a stuff that must be seen before what is made of it takes its colour
const STEEP = { wall: 0.06, thing: 0.2 }; // by what share the light may change from one cell to the next: slowly on a wall, faster round the leg of a desk
const THIN = { wall: 0.25, thing: 0.12 }; // metres: what is narrower than that is mostly edge in a picture, so it takes the colour of the rest that is made of the same, or the light of the walls
const NEAR = [0.12, 0.8]; // metres from where a picture was taken: how close one is there, and where nothing is left of the picture

/** The plan of a room as a picture, white where the room is, so that a point can ask whether it is in it. */
function planOf({ outline, holes }: Room) {
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]), at: [number, number] = [Math.min(...xs) - ROUND * 2, Math.min(...ys) - ROUND * 2], size: [number, number] = [Math.max(...xs) + ROUND * 2 - at[0], Math.max(...ys) + ROUND * 2 - at[1]];
  const px = Math.min(512, Math.ceil(Math.max(...size) * 40)), c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = c.height = px;
  g.fillStyle = '#000'; g.fillRect(0, 0, px, px);
  g.scale(px / size[0], px / size[1]); g.translate(-at[0], -at[1]);
  g.beginPath();
  for (const ring of [outline, ...holes]) { ring.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); }
  g.fillStyle = g.strokeStyle = '#fff'; g.lineWidth = ROUND * 2; g.lineJoin = 'miter';
  g.fill('evenodd'); g.stroke();
  const map = new THREE.CanvasTexture(c);
  map.flipY = false; map.generateMipmaps = false; map.minFilter = THREE.LinearFilter;
  return { map, at, size };
}

/** Everything that lies in a box, of all that is drawn of the building and what stands in it. Models that somebody brought wear their own pictures and keep them. */
function trisIn(scene: THREE.Object3D, box: THREE.Box3): Tri[] {
  const out: Tri[] = [], v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], one = new THREE.Box3();
  const owned = (o: THREE.Object3D | null): boolean => !!o && (o.userData.owned === true || owned(o.parent));
  scene.traverseVisible((o) => {
    const part = partOf(o);
    if (!(o instanceof THREE.Mesh) || part === undefined || owned(o)) return;
    const g = o.geometry as THREE.BufferGeometry, p = g.attributes.position, k = g.index, n = k ? k.count : p.count, stuff = [o.material].flat()[0].uuid as string;
    g.computeBoundingBox();
    if (!one.copy(g.boundingBox!).applyMatrix4(o.matrixWorld).intersectsBox(box)) return;
    for (let i = 0; i < n; i += 3) {
      v.forEach((q, j) => q.fromBufferAttribute(p, k ? k.getX(i + j) : i + j).applyMatrix4(o.matrixWorld));
      if (!one.makeEmpty().expandByPoint(v[0]).expandByPoint(v[1]).expandByPoint(v[2]).intersectsBox(box)) continue;
      out.push({ p: v.map((q) => q.toArray()) as Tri['p'], stuff, how: part === 2.5 ? 'glass' : part === 2 ? 'frame' : part ? 'wall' : 'thing' });
    }
  });
  return out;
}

/** What one picture says of every point of the sheet: its colour, and how far that is to be trusted. */
const BAKE = /* glsl */ `
  uniform sampler2D paint, depth, plan;
  uniform mat4 eye; uniform mat3 turn; uniform vec3 stand; uniform vec2 tile;
  uniform int px; uniform float half_;
  uniform vec4 where; // the corner and the size of the plan
  varying vec3 at, face;
  /** Whether a point of the picture shows the same flat face as this one: the face's own distance along that line of sight is known to the millimetre. */
  bool same(ivec2 k, vec3 n) {
    k = clamp(k, ivec2(0), ivec2(px - 1));
    vec2 q = (vec2(k) + 0.5) / float(px) * 2.0 - 1.0;
    float z = dot(n, at - stand) / dot(n, turn * vec3(q.x * half_, -q.y * half_, -1.0)), d = texelFetch(depth, ivec2(tile) * px + k, 0).r;
    return z > 0.0 && abs(z - d) < 0.012 + 0.007 * z;
  }
  void main() {
    gl_FragColor = vec4(0.0);
    vec3 n = normalize(face), to = stand - at; vec4 p = eye * vec4(at, 1.0);
    if (p.w < 0.05 || dot(normalize(to), n) < 0.02 || texture2D(plan, (vec2(at.x, -at.z) - where.xy) / where.zw).r < 0.5) return;
    vec2 q = p.xy / p.w;
    if (max(abs(q.x), abs(q.y)) > 0.995) return;
    vec2 t = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5) * float(px) - 0.5, f = fract(t); ivec2 k = ivec2(floor(t)); // from the top, as pictures are
    vec3 c = vec3(0.0); float got = 0.0, trust = 0.0;
    for (int j = 0; j < 4; j++) { // only from points that show this face: the colour of the desk before it stays on the desk
      ivec2 o = ivec2(j % 2, j / 2), h = ivec2(tile) * px + clamp(k + o, ivec2(0), ivec2(px - 1));
      float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 1e-4;
      if (same(k + o, n)) { c += texelFetch(paint, h, 0).rgb * w; trust += texelFetch(depth, h, 0).g * w; got += w; }
    }
    if (got > 0.0) gl_FragColor = vec4(c / got, max(trust / got, 1.0 / 255.0));
  }`;
const PUT = 'varying vec2 on; varying vec3 at; void main() { on = uv; at = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const IN = 'uniform sampler2D plan; uniform vec4 where; varying vec2 on; varying vec3 at; bool out_() { return texture2D(plan, (vec2(at.x, -at.z) - where.xy) / where.zw).r < 0.5; }'; // not of this room
const WORN = `${IN} uniform sampler2D map; void main() { if (out_()) discard; gl_FragColor = vec4(texture2D(map, on).rgb, 1.0); }`;
/** The pictures themselves, for who stands where they were taken. */
const PHOTO = /* glsl */ `
  ${IN}
  uniform sampler2D paint; uniform mat4 eye[${MOST}]; uniform vec3 stand[${MOST}]; uniform int many; uniform float tiles;
  void main() {
    if (out_()) discard;
    vec3 sum = vec3(0.0); float all = 0.0;
    for (int i = 0; i < many; i++) {
      float w = 1.0 - smoothstep(${NEAR[0].toFixed(2)}, ${NEAR[1].toFixed(2)}, distance(cameraPosition, stand[i]));
      vec4 p = eye[i] * vec4(at, 1.0);
      if (w <= 0.0 || p.w < 0.05) continue;
      vec2 q = p.xy / p.w;
      w *= 1.0 - smoothstep(0.84, 0.985, max(abs(q.x), abs(q.y)));
      if (w <= 0.0) continue;
      vec4 c = textureLod(paint, (vec2(float(i % int(tiles)), float(i / int(tiles))) + vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5)) / tiles, 0.0);
      sum += c.rgb * c.a * w; all += c.a * w;
    }
    if (all < 0.004) discard;
    gl_FragColor = vec4(sum / all, min(1.0, all));
  }`;

type Cell = { /** Colour and trust, four numbers a cell. */ seen: Float32Array[]; w: number; h: number };
type Face = ReturnType<typeof unfold>['faces'][number];
/** What was looked at every few points of a face, put together cell by cell. */
function coarse(f: Face, w: number, h: number, from: Uint8Array): Float32Array {
  const S = SIZE / STEP, out = new Float32Array(w * h * 4);
  for (let y = Math.ceil(f.y / STEP); y * STEP < f.y + f.h; y++) for (let x = Math.ceil(f.x / STEP); x * STEP < f.x + f.w; x++) {
    const i = (y * S + x) * 4, k = from[i + 3], o = (Math.floor((y * STEP - f.y) / CELL) * w + Math.floor((x * STEP - f.x) / CELL)) * 4;
    if (k) { for (let c = 0; c < 3; c++) out[o + c] += k * from[i + c]; out[o + 3] += k; }
  }
  for (let o = 0; o < out.length; o += 4) if (out[o + 3]) for (let c = 0; c < 3; c++) out[o + c] /= out[o + 3];
  return out;
}
/** Square metres of a face that a picture shows, `fine` points to a metre. */
const shownOf = (f: Face, fine: number, from: Uint8Array) => { const S = SIZE / STEP; let n = 0; for (let y = Math.ceil(f.y / STEP); y * STEP < f.y + f.h; y++) for (let x = Math.ceil(f.x / STEP); x * STEP < f.x + f.w; x++) if (from[(y * S + x) * 4 + 3]) n++; return n * (STEP / fine) ** 2; };
/** One of the numbers of the cells round a point of the face, in between: `n` numbers a cell. */
const between = (g: Float32Array, n: number, w: number, h: number, x: number, y: number, c: number) => {
  const u = Math.max(0, Math.min(w - 1, x / CELL - 0.5)), v = Math.max(0, Math.min(h - 1, y / CELL - 0.5)), i = Math.min(Math.max(0, w - 2), Math.floor(u)), j = Math.min(Math.max(0, h - 2), Math.floor(v)), [p, q] = [u - i, v - j], a = (j * w + i) * n + c, b = w > 1 ? n : 0, e = h > 1 ? w * n : 0;
  return (g[a] * (1 - p) + g[a + b] * p) * (1 - q) + (g[a + e] * (1 - p) + g[a + e + b] * p) * q;
};

/**
 * Fills the sheet, and gives back how each face is to be drawn: `light` makes the plain room lighter, darker, redder or bluer, by twice what the
 * sheet says; `solid` goes over it; null leaves it plain. A wall keeps its surface and takes the light. A thing takes the colour, and the grain of
 * its wood from the one picture that saw it best. The frames of the windows, thinner than a brush, all get one colour, and so do the panes.
 */
function mix(rgba: Uint8Array, faces: Face[], fine: number, painted: Uint8Array[], plain: Uint8Array[], full: (k: number) => Uint8Array): ('light' | 'solid' | null)[] {
  const logs = ({ seen, w, h }: Cell, over?: Cell) => seen.map((p, k) => { const s = new Float32Array(w * h * 4), o = over?.seen[k]; for (let i = 0; i < s.length; i += 4) if (p[i + 3] && (!o || o[i + 3])) { for (let c = 0; c < 3; c++) s[i + c] = Math.log((p[i + c] + 2) / (o ? o[i + c] + 2 : 257)); s[i + 3] = p[i + 3]; } return s; });
  const sums = new Map<string, number[]>(), told = (key: string, cells: Float32Array[]) => { const m = sums.get(key) ?? [0, 0, 0, 0]; for (const s of cells) for (let i = 0; i < s.length; i += 4) { for (let c = 0; c < 3; c++) m[c] += s[i + c] * s[i + 3]; m[3] += s[i + 3]; } sums.set(key, m); };
  // a corner of one chair at the edge of a picture is easily painted away, and says nothing of what the other chairs look like
  const shown = faces.map((f) => (f.how === 'thing' ? Math.max(...painted.map((x) => shownOf(f, fine, x))) : 0)), all = new Map<string, number>();
  faces.forEach((f, i) => all.set(f.stuff, (all.get(f.stuff) ?? 0) + shown[i]));
  const known = faces.map((f) => {
    const w = Math.ceil(f.w / CELL), h = Math.ceil(f.h / CELL), p: Cell = { w, h, seen: painted.map((x) => coarse(f, w, h, x)) }, o: Cell = { w, h, seen: plain.map((x) => coarse(f, w, h, x)) }, ratio = logs(p, o), own = logs(p);
    const frame = f.how === 'frame' || f.how === 'glass', thin = !frame && f.thin < THIN[f.how === 'thing' ? 'thing' : 'wall'], of = thin ? `${f.stuff} thin` : f.stuff;
    told(`${of} light`, ratio); told(`${of} solid`, own);
    if (f.how === 'wall' && !thin && f.upright) told('walls light', ratio);
    if (frame || (thin && f.how === 'thing')) return { w, h, p, field: null, solid: !frame };
    if (thin) return { w, h, p, field: null, solid: false };
    let solid = f.how === 'thing', field = level({ w, h, seen: solid ? own : ratio }, STEEP[solid ? 'thing' : 'wall']);
    if (field && !solid) { let over = 0; for (const v of field) if (v > 0.68) over++; if (over > field.length * 0.03) { solid = true; field = level({ w, h, seen: own }, STEEP.wall); } } // more than twice as light: that takes another colour
    return { w, h, p, field, solid };
  });
  let r = 7;
  return faces.map((f, n) => {
    const { w, h, p, field, solid } = known[n], kind = solid ? 'solid' : 'light', m = [f.how === 'wall' && f.thin < THIN.wall ? 'walls' : f.stuff, f.stuff, `${f.stuff} thin`].map((k) => sums.get(`${k} ${kind}`)).find((x) => x?.[3]);
    if (!field && !m) return null; // nothing is known of it, nor of anything that is made of the same
    if (f.how === 'thing' && all.get(f.stuff)! < ENOUGH && shown[n] < (f.w * f.h) / fine ** 2 / 2) return null;
    const most = f.how === 'frame' ? 0.2 : 0.69, g = field ?? Float32Array.from({ length: w * h * 3 }, (_, i) => Math.min(most, m![i % 3] / m![3]));
    // its grain: from the picture that saw the most of it
    const saw = p.seen.map((s) => { let all = 0; for (let i = 3; i < s.length; i += 4) all += s[i]; return all; }), best = saw.indexOf(Math.max(...saw)), grain = f.how === 'thing' && field && saw[best] > 0 ? full(best) : null, low = grain && level({ w, h, seen: [p.seen[best]] });
    for (let y = -1; y <= f.h; y++) for (let x = -1; x <= f.w; x++) {
      const i = ((f.y + y) * SIZE + f.x + x) * 4, k = grain && low ? Math.min(1, grain[i + 3] / 60) : 0, dust = (r = (r * 16807) % 2147483647) / 2147483647; // a little noise, or the steps from one level to the next would show
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.min(255, Math.floor(Math.exp(between(g, 3, w, h, x, y, c)) * (solid ? 257 : 127.5) * (k ? 1 + k * ((grain![i + c] + 2) / (between(low!, 3, w, h, x, y, c) + 2) - 1) : 1) + dust));
      rgba[i + 3] = 255;
    }
    return solid ? 'solid' : 'light';
  });
}

export type Coat = { coat: THREE.Object3D; /** Whether the pictures themselves are there for who stands where they were taken: only in the room one is in, since they are large. */ photos: (on: boolean) => void; dispose: () => void };
/** A coat of paint for a room: its pictures, put together on its faces. */
export function coatOf(gl: THREE.WebGLRenderer, scene: THREE.Object3D, room: Room, floor: number, height: number, sheets: Sheet[], px: number): Coat {
  const n = sheets.length, tiles = Math.ceil(Math.sqrt(n)), wide = px * tiles, far = new Uint16Array(wide * wide * 2), plan = planOf(room), hide: Uint8Array[] = [], half = THREE.DataUtils.toHalfFloat;
  const atlas = (of: (s: Sheet) => CanvasImageSource) => { const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true })!; c.width = c.height = wide; sheets.forEach((s, i) => g.drawImage(of(s), (i % tiles) * px, Math.floor(i / tiles) * px, px, px)); return { c, g }; };
  const all = atlas((s) => s.picture), own = atlas((s) => s.ours);
  sheets.forEach(({ shape }, i) => {
    const [x, y] = [(i % tiles) * px, Math.floor(i / tiles) * px], light = (g: CanvasRenderingContext2D) => lightOf(g.getImageData(x, y, px, px).data), { mask } = strange(shape, light(all.g), light(own.g), px, HALF), trust = trustOf(shape, px, mask);
    for (let v = 0; v < px; v++) for (let u = 0; u < px; u++) { const o = ((y + v) * wide + x + u) * 2, k = v * px + u; far[o] = half(Math.min(shape[k * 4 + 2] || 1000, 1000)); far[o + 1] = half(trust[k]); }
    hide.push(mask.map((m, k) => (m === THING || shape[k * 4 + 3] === OUT ? 1 : 0))); // what was put before a window is not shown in the picture either, nor what was painted past the room
  });
  const paint = new THREE.CanvasTexture(all.c), ours = new THREE.CanvasTexture(own.c), depth = new THREE.DataTexture(far, wide, wide, THREE.RGFormat, THREE.HalfFloatType);
  for (const t of [paint, ours]) Object.assign(t, { flipY: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  depth.needsUpdate = true;
  const box = new THREE.Box3(new THREE.Vector3(plan.at[0] + ROUND, floor - 0.001, -plan.at[1] - plan.size[1] + ROUND), new THREE.Vector3(plan.at[0] + plan.size[0] - ROUND, floor + height + 0.001, -plan.at[1] - ROUND));
  const flat = unfold(trisIn(scene, box), box.min.toArray(), box.max.toArray(), SIZE), geo = new THREE.BufferGeometry(), eyes = sheets.map((s) => eyeOf(s.from)), seen = eyes.map((e) => new THREE.Matrix4().multiplyMatrices(e.projectionMatrix, e.matrixWorldInverse));
  geo.setAttribute('position', new THREE.BufferAttribute(flat.position, 3)).setAttribute('normal', new THREE.BufferAttribute(flat.normal, 3)).setAttribute('uv', new THREE.BufferAttribute(flat.uv, 2));
  const where = { plan: { value: plan.map }, where: { value: new THREE.Vector4(...plan.at, ...plan.size) } };
  const bake = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    uniforms: { ...where, paint: { value: paint }, depth: { value: depth }, eye: { value: null }, turn: { value: null }, stand: { value: null }, tile: { value: null }, px: { value: px }, half_: { value: HALF } },
    vertexShader: 'varying vec3 at, face; void main() { at = position; face = normal; gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }', fragmentShader: BAKE,
  });
  const once = new THREE.Mesh(geo, bake), stage = new THREE.Scene().add(once), nobody = new THREE.Camera(), was = gl.getRenderTarget(), xr = gl.xr.enabled, clear = gl.getClearColor(new THREE.Color()), alpha = gl.getClearAlpha();
  once.frustumCulled = false;
  const ask = (size: number, k: number, of: THREE.Texture) => {
    const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false }), out = new Uint8Array(size * size * 4), set = (o: Record<string, unknown>) => { for (const [name, value] of Object.entries(o)) bake.uniforms[name].value = value; };
    set({ paint: of, eye: seen[k], turn: new THREE.Matrix3().setFromMatrix4(eyes[k].matrixWorld), stand: eyes[k].position, tile: new THREE.Vector2(k % tiles, Math.floor(k / tiles)) });
    gl.setRenderTarget(target); gl.setClearColor(0, 0); gl.clear(); gl.render(stage, nobody);
    gl.readRenderTargetPixels(target, 0, 0, size, size, out); target.dispose();
    return out;
  };
  gl.xr.enabled = false;
  const rgba = new Uint8Array(SIZE * SIZE * 4), whole: Uint8Array[] = [];
  const as = mix(rgba, flat.faces, flat.fine, sheets.map((_, k) => ask(SIZE / STEP, k, paint)), sheets.map((_, k) => ask(SIZE / STEP, k, ours)), (k) => (whole[k] ??= ask(SIZE, k, paint)));
  gl.setRenderTarget(was); gl.xr.enabled = xr; gl.setClearColor(clear, alpha);
  for (const t of [paint, ours, depth, bake]) t.dispose();

  const map = new THREE.DataTexture(rgba, SIZE, SIZE, THREE.RGBAFormat), coat = new THREE.Group(), idx: Record<'solid' | 'light' | 'glass' | 'photo', number[]> = { solid: [], light: [], glass: [], photo: [] };
  Object.assign(map, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  flat.faceOf.forEach((f, i) => { const to = as[f] === 'light' && flat.faces[f].how === 'glass' ? 'glass' : as[f], three = [i * 3, i * 3 + 1, i * 3 + 2]; if (to) idx[to].push(...three); idx.photo.push(...three); });
  // the colours are those of the screen already, so they are put there as they are. Each point of the screen is painted once: a wall may have two skins
  const wear = (list: number[], order: number, ref: number, how: THREE.ShaderMaterialParameters) => {
    const g = new THREE.BufferGeometry(), mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: PUT, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc, stencilRef: ref, stencilZPass: THREE.ReplaceStencilOp, ...how }));
    for (const k of ['position', 'uv']) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(list); mesh.renderOrder = order; mesh.visible = list.length > 0;
    coat.add(mesh);
    return mesh;
  };
  const twice = { blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor } as const, sheet = { ...where, map: { value: map } };
  wear(idx.solid, -1, 1, { uniforms: sheet, fragmentShader: WORN }); wear(idx.light, -1, 1, { uniforms: sheet, fragmentShader: WORN, ...twice });
  wear(idx.glass, 8, 2, { uniforms: sheet, fragmentShader: WORN, ...twice }); // after the glass itself, and what is seen through it
  const fit = <T,>(list: T[]) => Array.from({ length: MOST }, (_, i) => list[Math.min(i, n - 1)]);
  const photo = wear(idx.photo, 9, 3, { uniforms: { ...where, paint: { value: null }, eye: { value: fit(seen) }, stand: { value: fit(eyes.map((e) => e.position)) }, many: { value: n }, tiles: { value: tiles } }, fragmentShader: PHOTO }), u = (photo.material as THREE.ShaderMaterial).uniforms;
  photo.visible = false; coat.name = 'Imagined look';
  const photos = (on: boolean) => {
    photo.visible = on;
    if (!on) { u.paint.value?.dispose(); u.paint.value = null; } else if (!u.paint.value) {
      const { c, g } = atlas((s) => s.picture), t = new THREE.CanvasTexture(c);
      hide.forEach((m, i) => { const [x, y] = [(i % tiles) * px, Math.floor(i / tiles) * px], im = g.getImageData(x, y, px, px); for (let k = 0; k < m.length; k++) if (m[k]) im.data[k * 4 + 3] = 0; g.putImageData(im, x, y); });
      Object.assign(t, { flipY: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      u.paint.value = t;
    }
  };
  return { coat, photos, dispose: () => { photos(false); geo.dispose(); map.dispose(); plan.map.dispose(); for (const m of coat.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } } };
}
