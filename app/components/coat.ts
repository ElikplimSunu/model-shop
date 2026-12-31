// The painted pictures of a room, put on the room's own faces, once and for all: the room is unfolded on to a sheet, every point of the sheet
// takes its colour from the pictures that show just that point and no other thing before it, and the sheet is folded back. So the edges stay the
// model's own, what was painted stays where it is while one walks about, and a painted room costs hardly more to draw than a plain one, in a headset too.
import * as THREE from 'three';
import { outlineOf, type Building, type Point } from '@/lib/building';
import { floorsOf } from '@/lib/edit';
import { HALF, type From } from '@/lib/imagine';
import { LEAF } from '@/lib/look';
import { roomsOf, type Room } from '@/lib/rooms';
import { CELL, ROUND, SIZE, STEP, work, type Mixed, type Told, type Work } from '@/lib/coat';
import { unfold, type Tri } from '@/lib/unfold';
import { eyeOf, partOf, read, takePlates, turn } from './plates';

/** A painted picture on its way to the wall, and where it was taken from. */
export type Sheet = { from: From; picture: CanvasImageSource };

export const FINE = 90; // points for a metre of wall: more than that a painted picture does not hold

/** The plan of a room as a picture, white where the room is and in the thickness of its walls, so that a point can ask whether it is in it. The next room is not: its floor and its side of the wall between have a light of their own. */
function planOf(b: Building, level: number, { outline, holes, at: middle }: Room) {
  const others = roomsOf(b, b.levels[level]).filter((o) => o.at[0] !== middle[0] || o.at[1] !== middle[1]);
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]), at: [number, number] = [Math.min(...xs) - ROUND * 2, Math.min(...ys) - ROUND * 2], size: [number, number] = [Math.max(...xs) + ROUND * 2 - at[0], Math.max(...ys) + ROUND * 2 - at[1]];
  const px = Math.min(512, Math.ceil(Math.max(...size) * 40));
  const drawn = (...all: [Point[][], string, number][]) => {
    const c = document.createElement('canvas'), g = c.getContext('2d')!;
    c.width = c.height = px;
    g.fillStyle = '#000'; g.fillRect(0, 0, px, px);
    g.scale(px / size[0], px / size[1]); g.translate(-at[0], -at[1]);
    for (const [rings, tone, wide] of all) {
      g.beginPath();
      for (const ring of rings) { ring.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); }
      g.fillStyle = g.strokeStyle = tone; g.lineWidth = wide || 1; g.lineJoin = 'miter';
      g.fill('evenodd'); if (wide) g.stroke();
    }
    return { c, g };
  };
  const { c, g } = drawn([[outline, ...holes], '#fff', ROUND * 2], ...others.map((o): [Point[][], string, number] => [[o.outline, ...o.holes], '#000', 0]));
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'multiply'; g.drawImage(drawn([[outlineOf(b.levels[level])], '#fff', b.wallThickness]).c, 0, 0); // and nothing out of doors
  const map = new THREE.CanvasTexture(c), { data } = g.getImageData(0, 0, px, px);
  map.flipY = false; map.generateMipmaps = false; map.minFilter = THREE.LinearFilter;
  const inside = (x: number, z: number) => { const [i, j] = [Math.floor(((x - at[0]) / size[0]) * px), Math.floor(((-z - at[1]) / size[1]) * px)]; return i >= 0 && j >= 0 && i < px && j < px && data[(j * px + i) * 4] > 127; };
  return { map, at, size, inside };
}

const way = new THREE.Vector3();
/** Of which side of which thing a corner is (Solids.tsx), if it is of any. */
const sideOf = (s: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, i: number, o: THREE.Object3D): Pick<Tri, 'side' | 'small'> => (!s?.getW(i) ? {} : s.getW(i) < 0 ? { small: true } : { side: { key: `${o.id} ${s.getW(i)}`, n: way.fromBufferAttribute(s, i).transformDirection(o.matrixWorld).toArray() } });
/** Everything that lies in a box, of all that is drawn of the building and what stands in it. Models that somebody brought wear their own pictures and keep them. */
function trisIn(scene: THREE.Object3D, box: THREE.Box3): Tri[] {
  const out: Tri[] = [], v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], one = new THREE.Box3();
  const owned = (o: THREE.Object3D | null): boolean => !!o && (o.userData.owned === true || owned(o.parent));
  scene.traverseVisible((o) => {
    const part = partOf(o);
    if (!(o instanceof THREE.Mesh) || part === undefined || owned(o)) return;
    const g = o.geometry as THREE.BufferGeometry, p = g.attributes.position, side = g.attributes.side, k = g.index, n = k ? k.count : p.count, stuff = [o.material].flat()[0].uuid as string;
    g.computeBoundingBox();
    if (!one.copy(g.boundingBox!).applyMatrix4(o.matrixWorld).intersectsBox(box)) return;
    for (let i = 0; i < n; i += 3) {
      v.forEach((q, j) => q.fromBufferAttribute(p, k ? k.getX(i + j) : i + j).applyMatrix4(o.matrixWorld));
      if (!one.makeEmpty().expandByPoint(v[0]).expandByPoint(v[1]).expandByPoint(v[2]).intersectsBox(box)) continue;
      out.push({ p: v.map((q) => q.toArray()) as Tri['p'], stuff, how: part === 2.5 ? 'glass' : part === 2 ? 'frame' : part >= 1 ? 'wall' : part === LEAF ? 'board' : 'thing', ...sideOf(side, k ? k.getX(i) : i, o) });
    }
  });
  return out;
}

/** What one picture says of every point of the sheet: its colour, and how far that is to be trusted. With `many`, all pictures are added up, each as light as `gain` says, and by how well it saw that point: from near, and not from the side. */
const BAKE = /* glsl */ `
  uniform sampler2D paint, depth, plan, gain, base;
  uniform mat4 eye; uniform mat3 turn; uniform vec3 stand;
  uniform int px; uniform float half_; uniform bool many;
  uniform vec4 where; // the corner and the size of the plan
  varying vec3 at, face; varying vec2 on; varying vec4 cells;
  /** Whether a point of the picture shows the same flat face as this one: the face's own distance along that line of sight is known to the millimetre. */
  bool same(ivec2 k, vec3 n) {
    k = clamp(k, ivec2(0), ivec2(px - 1));
    vec2 q = (vec2(k) + 0.5) / float(px) * 2.0 - 1.0;
    float z = dot(n, at - stand) / dot(n, turn * vec3(q.x * half_, -q.y * half_, -1.0)), d = texelFetch(depth, k, 0).r;
    return z > 0.0 && abs(z - d) < 0.012 + 0.007 * z;
  }
  void main() {
    gl_FragColor = vec4(0.0);
    vec3 n = normalize(face), to = stand - at; vec4 p = eye * vec4(at, 1.0);
    if (p.w < 0.05 || dot(normalize(to), n) < 0.02 || texture2D(plan, (vec2(at.x + n.x * 0.04, -at.z - n.z * 0.04) - where.xy) / where.zw).r < 0.5) return;
    float fine = float(px) * 0.5 / half_ * dot(normalize(to), n) / length(to); // points of the picture for a metre of the face, the way it has the fewest
    if (fine < 16.0) return; // the far end of a floor is a smear in it: better the plain floor in its light, until a picture shows it from near
    vec2 q = p.xy / p.w;
    if (max(abs(q.x), abs(q.y)) > 0.995) return;
    vec2 t = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5) * float(px) - 0.5, f = fract(t); ivec2 k = ivec2(floor(t)); // from the top, as pictures are
    vec3 c = vec3(0.0); float got = 0.0, trust = 0.0;
    for (int j = 0; j < 4; j++) { // only from points that show this face: the colour of the desk before it stays on the desk
      ivec2 o = ivec2(j % 2, j / 2), h = clamp(k + o, ivec2(0), ivec2(px - 1));
      float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 1e-4;
      if (same(k + o, n)) { c += texelFetch(paint, h, 0).rgb * w; trust += texelFetch(depth, h, 0).g * w; got += w; }
    }
    if (got <= 0.0) return;
    c /= got; trust /= got;
    if (!many) { gl_FragColor = vec4(c, max(trust, 1.0 / 255.0)); return; }
    vec4 g = texture2D(gain, clamp(on, cells.xy, cells.zw));
    float w = trust * (1.0 - smoothstep(0.4, 0.8, max(g.r, max(g.g, g.b)))) * max(dot(normalize(to), n), 0.0) / (0.3 + dot(to, to)); // in a deep shadow there is little but grain, and made two or three times lighter it would lie there like gravel
    w *= w * 1000.0 * smoothstep(13.0, 32.0, fine);
    c *= exp(g.rgb); if (g.a > 0.0) c = mix(exp(texture2D(base, clamp(on, cells.xy, cells.zw)).rgb), c, g.a); // its grain, no coarser than what is beside it
    gl_FragColor = vec4(c * w, w);
  }`;
/** All of it together: what was painted, and close by, the colour that carries on from there. How far it covers the plain room is kept with it. */
const DONE = /* glsl */ `
  uniform sampler2D sum, base; varying vec2 on; varying vec4 cells;
  float dust(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; } // a little noise, or the steps from one level to the next would show
  void main() {
    vec4 b = texture2D(base, clamp(on, cells.xy, cells.zw)), s = vec4(0.0);
    s = textureLod(sum, on, 0.0); if (s.a < 0.002) s += textureLod(sum, on, 2.0);
    float a = max(b.a, s.a / (s.a + 0.002));
    gl_FragColor = vec4((s.rgb + exp(b.rgb) * 0.002) / (s.a + 0.002) + dust(gl_FragCoord.xy) / 255.0, 1.0) * a;
  }`;
const SHEET = 'attribute vec4 cell; varying vec3 at, face; varying vec2 on; varying vec4 cells; void main() { at = position; face = normal; on = uv; cells = cell; gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }';
const PUT = 'attribute vec4 cell; varying vec2 on; varying vec4 cells; varying vec3 at, face; void main() { on = uv; cells = cell; face = normal; at = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
/** Not where it is not of this room: a face belongs to the side it looks to. */
const HERE = 'uniform sampler2D plan, map; uniform vec4 where; varying vec2 on; varying vec4 cells; varying vec3 at, face; void main() { vec3 p = at + normalize(face) * 0.04; if (texture2D(plan, (vec2(p.x, -p.z) - where.xy) / where.zw).r < 0.5) discard; ';
const WORN = `${HERE}gl_FragColor = texture2D(map, on); if (gl_FragColor.a < 0.004) discard; }`;
const LIT = `${HERE}gl_FragColor = vec4(exp(texture2D(map, clamp(on, cells.xy, cells.zw)).rgb) * 0.5, 1.0); }`; // what is there already, times twice this

export type Coat = { coat: THREE.Object3D; /** What it takes of the graphics card's memory, about. */ bytes: number; /** Kept, but not seen, while somebody looks at the plain rooms. */ show: (on: boolean) => void; dispose: () => void };
/** What reads the pictures on to the sheet, one at a time, and what puts them together. Kept from room to room: making them ready for the graphics card takes as long as using them. */
let tools: Record<'bake' | 'add' | 'done', THREE.ShaderMaterial> | null = null;
const toolsOf = () => (tools ??= (() => {
  const flat = { side: THREE.DoubleSide, depthTest: false, depthWrite: false, vertexShader: SHEET }, of = (names: string[]) => Object.fromEntries(names.map((k) => [k, { value: null }])), eyes = () => ({ half_: { value: HALF }, ...of(['plan', 'where', 'paint', 'depth', 'eye', 'turn', 'stand', 'px', 'many', 'gain', 'base']) });
  return {
    bake: new THREE.ShaderMaterial({ ...flat, blending: THREE.NoBlending, uniforms: eyes(), fragmentShader: BAKE }),
    add: new THREE.ShaderMaterial({ ...flat, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: eyes(), fragmentShader: BAKE }),
    done: new THREE.ShaderMaterial({ ...flat, blending: THREE.NoBlending, uniforms: of(['sum', 'base']), fragmentShader: DONE }),
  };
})());

export type Helper = { /** `hand`: what the page can do without from now on. */ ask: <T>(job: Work, hand?: Transferable[]) => Promise<T>; close: () => void };
/** Does the arithmetic beside the page, or in it where a browser lets nothing run beside. */
export function helper(): Helper {
  const open = new Map<number, [(v: never) => void, (e: Error) => void]>();
  let n = 0, w: Worker | null = null;
  const runs = new Promise<boolean>((ok) => {
    try { w = new Worker(new URL('./coat.worker.ts', import.meta.url), { type: 'module' }); } catch { return ok(false); }
    w.onerror = () => { ok(false); for (const [, no] of open.values()) no(new Error('The painted walls could not be worked out.')); open.clear(); };
    w.onmessage = ({ data }) => { if (data.ready) return ok(true); const [yes, no] = open.get(data.id)!; open.delete(data.id); if (data.wrong) no(new Error(data.wrong)); else yes(data.answer as never); };
  });
  return {
    ask: async <T,>(job: Work, hand: Transferable[] = []) => ((await runs) ? new Promise<T>((...both) => { open.set(++n, both); w!.postMessage({ id: n, job }, hand); }) : (work(job).answer as T)),
    close: () => w?.terminate(),
  };
}

/** Three numbers a point, as the graphics card may mix them. */
const halves = (from: Uint16Array<ArrayBuffer>) => { const px = Math.sqrt(from.length / 4), t = new THREE.DataTexture(from, px, px, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };

type Job = { gl: THREE.WebGLRenderer; scene: THREE.Scene; help: Helper; b: Building; level: number; room: Room; sheets: Sheet[]; /** Points across, of each picture. */ px: number; /** Points that a metre of wall gets on the sheet, */ points: number; /** and how many across it may have at most. */ most: number; /** What is not to be seen on the pictures that are taken for it. */ without: () => THREE.Object3D[]; /** Asked after every step whether it is still wanted; if not, nothing comes of it. */ go: () => boolean };
/** The pictures of a room put together on its faces. Between one step and the next the view goes on. */
async function putTogether({ gl, scene, help, b, level, room, sheets, px, points, most, without, go }: Job) {
  const own: Uint8ClampedArray<ArrayBuffer>[] = [], painted: Uint8ClampedArray<ArrayBuffer>[] = [], shapes: Float32Array<ArrayBuffer>[] = [], one = document.createElement('canvas'), pen = one.getContext('2d', { willReadFrequently: true })!;
  one.width = one.height = px;
  for (const s of sheets) {
    const [plate] = await takePlates(gl, scene, [s.from], px, without());
    pen.clearRect(0, 0, px, px); pen.drawImage(s.picture, 0, 0, px, px); // it may be transparent in places
    own.push(plate.rgba); shapes.push(plate.shape); painted.push(pen.getImageData(0, 0, px, px).data);
    await turn();
    if (!go()) return null;
  }
  const told = await help.ask<Told[]>({ trust: { b, level, room, px, sheets: sheets.map(({ from }, i) => ({ from, own: own[i], painted: painted[i], shape: shapes[i] })) } }, shapes.map((s) => s.buffer));
  await turn();
  if (!go()) return null;

  const floor = floorsOf(b)[level], plan = planOf(b, level, room), geo = new THREE.BufferGeometry(), eyes = sheets.map((s) => eyeOf(s.from));
  const box = new THREE.Box3(new THREE.Vector3(plan.at[0] + ROUND, floor - 0.001, -plan.at[1] - plan.size[1] + ROUND), new THREE.Vector3(plan.at[0] + plan.size[0] - ROUND, floor + b.levels[level].height + 0.001, -plan.at[1] - ROUND));
  const flat = unfold(trisIn(scene, box), box.min.toArray(), box.max.toArray(), SIZE, { cell: CELL, inside: plan.inside }), where = { plan: { value: plan.map }, where: { value: new THREE.Vector4(...plan.at, ...plan.size) } };
  const size = Math.max(SIZE, Math.min(most, Math.ceil((SIZE * points) / flat.fine / 64) * 64));
  const cell = new Float32Array(flat.faceOf.length * 12);
  flat.faceOf.forEach((f, i) => { const { x, y, w, h } = flat.faces[f], [a, z] = [CELL / 2, (n: number) => (Math.ceil(n / CELL) - 0.5) * CELL], four = [x + a, y + a, x + z(w), y + z(h)].map((v) => v / SIZE); for (let k = 0; k < 3; k++) cell.set(four, i * 12 + k * 4); });
  geo.setAttribute('position', new THREE.BufferAttribute(flat.position, 3)).setAttribute('normal', new THREE.BufferAttribute(flat.normal, 3)).setAttribute('uv', new THREE.BufferAttribute(flat.uv, 2)).setAttribute('cell', new THREE.BufferAttribute(cell, 4));
  await turn();

  const { bake, add, done } = toolsOf(), put = (m: THREE.ShaderMaterial, o: Record<string, unknown>) => { for (const [name, value] of Object.entries(o)) m.uniforms[name].value = value; }, once = new THREE.Mesh(geo, bake), stage = new THREE.Scene().add(once), nobody = new THREE.Camera();
  once.frustumCulled = false;
  /** Draw on to the sheet: all is as it was before this comes back. */
  const draw = <T,>(what: () => T): T => {
    const was = { target: gl.getRenderTarget(), xr: gl.xr.enabled, clear: gl.getClearColor(new THREE.Color()), alpha: gl.getClearAlpha(), auto: gl.autoClear };
    gl.xr.enabled = false; gl.autoClear = false; gl.setClearColor(0, 0);
    try { return what(); } finally { gl.setRenderTarget(was.target); gl.xr.enabled = was.xr; gl.autoClear = was.auto; gl.setClearColor(was.clear, was.alpha); }
  };
  const pictureAs = (of: Uint8ClampedArray<ArrayBuffer>) => { const t = new THREE.DataTexture(of, px, px); t.needsUpdate = true; return t; }, depthOf = (k: number) => { const t = new THREE.DataTexture(told[k].far as Float32Array<ArrayBuffer>, px, px, THREE.RGFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const from = (k: number) => ({ plan: plan.map, where: where.where.value, eye: new THREE.Matrix4().multiplyMatrices(eyes[k].projectionMatrix, eyes[k].matrixWorldInverse), turn: new THREE.Matrix3().setFromMatrix4(eyes[k].matrixWorld), stand: eyes[k].position, px });
  const seen: { painted: Uint8Array<ArrayBuffer>[]; plain: Uint8Array<ArrayBuffer>[] } = { painted: [], plain: [] };
  for (let k = 0; k < sheets.length && go(); k++) {
    const depth = depthOf(k), ask = (size: number, of: Uint8ClampedArray<ArrayBuffer>) => {
      const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false }), paint = pictureAs(of);
      put(bake, { ...from(k), paint, depth, many: false });
      gl.setRenderTarget(target); gl.clear(); gl.render(stage, nobody);
      const got = read(gl, target, size, new Uint8Array(size * size * 4));
      target.dispose(); paint.dispose();
      return got;
    };
    const [a, o] = await Promise.all(draw(() => [ask(SIZE, painted[k]), ask(SIZE / STEP, own[k])]));
    depth.dispose();
    seen.painted.push(a); seen.plain.push(o);
    await turn();
  }
  const mix = go() ? await help.ask<Mixed>({ mix: { faces: flat.faces, fine: flat.fine, ...seen } }, [...seen.painted, ...seen.plain].map((x) => x.buffer)) : null;
  const gone = () => { geo.dispose(); plan.map.dispose(); };
  await turn();
  if (!mix || !go()) { gone(); return null; }

  // and now as fine as it is to be seen
  const sum = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapNearestFilter, generateMipmaps: true }), whole = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8 });
  const base = halves(mix.base);
  for (let k = 0; k < sheets.length && go(); k++) {
    const depth = depthOf(k), paint = pictureAs(painted[k]), gain = halves(mix.gain[k]);
    once.material = add; put(add, { ...from(k), paint, depth, gain, base, many: true });
    sum.texture.generateMipmaps = k === sheets.length - 1;
    draw(() => { gl.setRenderTarget(sum); if (!k) gl.clear(); gl.render(stage, nobody); });
    for (const t of [depth, paint, gain]) t.dispose();
    await turn();
  }
  if (go()) { once.material = done; put(done, { sum: sum.texture, base }); draw(() => { gl.setRenderTarget(whole); gl.clear(); gl.render(stage, nobody); }); }
  sum.dispose(); base.dispose();
  for (const m of [bake, add, done]) for (const u of Object.keys(m.uniforms)) if (u !== 'half_') m.uniforms[u].value = null;
  await turn();
  if (!go()) { gone(); whole.dispose(); return null; }
  return { flat, geo, plan, where, whole, lift: halves(mix.lift), how: mix.how };
}
/** A coat of paint for a room. */
export async function coatOf(job: Job): Promise<Coat | null> {
  const got = await putTogether(job); // in a function of its own, so that the pictures it works with, hundreds of megabytes for a floor, are not kept with the coat
  if (!got) return null;
  const { flat, geo, plan, where, how, whole, lift } = got, coat = new THREE.Group(), idx: Record<'solid' | 'light' | 'glass', number[]> = { solid: [], light: [], glass: [] };
  flat.faceOf.forEach((f, i) => { const to = how[f]; for (const k of !to ? [] : to === 'both' ? ['light', 'solid'] as const : to === 'light' && flat.faces[f].how === 'glass' ? ['glass'] as const : [to]) idx[k].push(i * 3, i * 3 + 1, i * 3 + 2); });
  // the colours are those of the screen already, so they are put there as they are. Each point of the screen is painted once: a wall may have two skins
  const wear = (list: number[], map: THREE.Texture, order: number, ref: number, as: THREE.ShaderMaterialParameters) => {
    const g = new THREE.BufferGeometry(), mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: PUT, uniforms: { ...where, map: { value: map } }, transparent: true, blending: THREE.CustomBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc, stencilRef: ref, stencilZPass: THREE.ReplaceStencilOp, ...as }));
    for (const k of ['position', 'normal', 'uv', 'cell']) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(list); mesh.renderOrder = order; mesh.visible = list.length > 0;
    coat.add(mesh);
  };
  const twice = { fragmentShader: LIT, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor } as const;
  wear(idx.light, lift, -2, 1, twice); wear(idx.solid, whole.texture, -1, 2, { fragmentShader: WORN, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  wear(idx.glass, lift, 8, 3, twice); // after the glass itself, and what is seen through it
  coat.name = 'Imagined look';
  const { width } = whole, side = lift.image.width as number;
  return { coat, bytes: (width * width * 4 * 4) / 3 + side * side * 8, show: (on) => { coat.visible = on; }, dispose: () => { geo.dispose(); whole.dispose(); lift.dispose(); plan.map.dispose(); for (const m of coat.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } } };
}
