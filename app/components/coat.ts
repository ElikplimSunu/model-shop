// The painted pictures of a room, put on the room's own faces. From where a picture was taken one sees the picture itself. From anywhere else one
// sees the model with its own sharp edges and its own surfaces, in the light and the colours of the pictures: a picture pulled over a chair that
// one walks round would smear, light does not. All of it is ordinary textures, so walking costs hardly more than in the plain room, in a headset too.
import * as THREE from 'three';
import { outlineOf, type Building, type Point } from '@/lib/building';
import { floorsOf } from '@/lib/edit';
import { HALF, type From } from '@/lib/imagine';
import { roomsOf, type Room } from '@/lib/rooms';
import { ROUND, SIZE, STEP, work, type Mixed, type Told, type Work } from '@/lib/coat';
import { unfold, type Tri } from '@/lib/unfold';
import { eyeOf, partOf, read, takePlates, turn } from './plates';

/** A painted picture on its way to the wall, and where it was taken from. */
export type Sheet = { from: From; picture: CanvasImageSource };

export const MOST = 9; // pictures for one room
const NEAR = [0.12, 0.8]; // metres from where a picture was taken: how close one is there, and where nothing is left of the picture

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
  uniform mat4 eye; uniform mat3 turn; uniform vec3 stand;
  uniform int px; uniform float half_;
  uniform vec4 where; // the corner and the size of the plan
  varying vec3 at, face;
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
    vec2 q = p.xy / p.w;
    if (max(abs(q.x), abs(q.y)) > 0.995) return;
    vec2 t = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5) * float(px) - 0.5, f = fract(t); ivec2 k = ivec2(floor(t)); // from the top, as pictures are
    vec3 c = vec3(0.0); float got = 0.0, trust = 0.0;
    for (int j = 0; j < 4; j++) { // only from points that show this face: the colour of the desk before it stays on the desk
      ivec2 o = ivec2(j % 2, j / 2), h = clamp(k + o, ivec2(0), ivec2(px - 1));
      float w = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 1e-4;
      if (same(k + o, n)) { c += texelFetch(paint, h, 0).rgb * w; trust += texelFetch(depth, h, 0).g * w; got += w; }
    }
    if (got > 0.0) gl_FragColor = vec4(c / got, max(trust / got, 1.0 / 255.0));
  }`;
const PUT = 'varying vec2 on; varying vec3 at, face; void main() { on = uv; face = normal; at = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const IN = 'uniform sampler2D plan; uniform vec4 where; varying vec2 on; varying vec3 at; varying vec3 face; bool out_() { vec3 p = at + normalize(face) * 0.04; return texture2D(plan, (vec2(p.x, -p.z) - where.xy) / where.zw).r < 0.5; }'; // not of this room: a face belongs to the side it looks to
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

export type Coat = { coat: THREE.Object3D; /** The pictures themselves, a part of it. */ photo: THREE.Object3D; /** Whether the pictures themselves are there for who stands where they were taken: only in the room one is in, since they are large. */ photos: (on: boolean) => void; /** Kept, but not seen, while somebody looks at the plain rooms. */ show: (on: boolean) => void; dispose: () => void };
/** Reads the pictures on to the sheet, one at a time. Kept from room to room: making it ready for the graphics card takes as long as using it. */
let baker: THREE.ShaderMaterial | null = null;
const bakerOf = () => (baker ??= new THREE.ShaderMaterial({
  side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  uniforms: { half_: { value: HALF }, ...Object.fromEntries(['plan', 'where', 'paint', 'depth', 'eye', 'turn', 'stand', 'px'].map((k) => [k, { value: null }])) },
  vertexShader: 'varying vec3 at, face; void main() { at = position; face = normal; gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }', fragmentShader: BAKE,
}));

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

type Job = { gl: THREE.WebGLRenderer; scene: THREE.Scene; help: Helper; b: Building; level: number; room: Room; sheets: Sheet[]; /** Points across, of each picture. */ px: number; /** What is not to be seen on the pictures that are taken for it. */ without: () => THREE.Object3D[]; /** Asked after every step whether it is still wanted; if not, nothing comes of it. */ go: () => boolean };
/** The pictures of a room put together on its faces. Between one step and the next the view goes on. */
async function putTogether({ gl, scene, help, b, level, room, sheets, px, without, go }: Job) {
  const n = sheets.length, own: Uint8ClampedArray<ArrayBuffer>[] = [], painted: Uint8ClampedArray<ArrayBuffer>[] = [], shapes: Float32Array<ArrayBuffer>[] = [], one = document.createElement('canvas'), pen = one.getContext('2d', { willReadFrequently: true })!;
  one.width = one.height = px;
  for (const s of sheets) {
    const [plate] = await takePlates(gl, scene, [s.from], px, without());
    pen.drawImage(s.picture, 0, 0, px, px);
    own.push(plate.rgba); shapes.push(plate.shape); painted.push(pen.getImageData(0, 0, px, px).data);
    await turn();
    if (!go()) return null;
  }
  const told = await help.ask<Told[]>({ trust: { b, level, room, px, sheets: sheets.map(({ from }, i) => ({ from, own: own[i], painted: painted[i], shape: shapes[i] })) } }, shapes.map((s) => s.buffer));
  await turn();
  if (!go()) return null;

  const floor = floorsOf(b)[level], plan = planOf(b, level, room), geo = new THREE.BufferGeometry(), eyes = sheets.map((s) => eyeOf(s.from)), seen = eyes.map((e) => new THREE.Matrix4().multiplyMatrices(e.projectionMatrix, e.matrixWorldInverse));
  const box = new THREE.Box3(new THREE.Vector3(plan.at[0] + ROUND, floor - 0.001, -plan.at[1] - plan.size[1] + ROUND), new THREE.Vector3(plan.at[0] + plan.size[0] - ROUND, floor + b.levels[level].height + 0.001, -plan.at[1] - ROUND));
  const flat = unfold(trisIn(scene, box), box.min.toArray(), box.max.toArray(), SIZE), where = { plan: { value: plan.map }, where: { value: new THREE.Vector4(...plan.at, ...plan.size) } };
  geo.setAttribute('position', new THREE.BufferAttribute(flat.position, 3)).setAttribute('normal', new THREE.BufferAttribute(flat.normal, 3)).setAttribute('uv', new THREE.BufferAttribute(flat.uv, 2));
  await turn();

  const bake = bakerOf(), put = (o: Record<string, unknown>) => { for (const [name, value] of Object.entries(o)) bake.uniforms[name].value = value; }, once = new THREE.Mesh(geo, bake), stage = new THREE.Scene().add(once), nobody = new THREE.Camera(), sheet: { painted: Uint8Array<ArrayBuffer>[]; plain: Uint8Array<ArrayBuffer>[] } = { painted: [], plain: [] };
  once.frustumCulled = false;
  for (let k = 0; k < n && go(); k++) {
    const depth = new THREE.DataTexture(told[k].far as Float32Array<ArrayBuffer>, px, px, THREE.RGFormat, THREE.FloatType), was = { target: gl.getRenderTarget(), xr: gl.xr.enabled, clear: gl.getClearColor(new THREE.Color()), alpha: gl.getClearAlpha() };
    depth.needsUpdate = true;
    const ask = (size: number, of: Uint8ClampedArray<ArrayBuffer>) => {
      const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false }), paint = new THREE.DataTexture(of, px, px);
      paint.needsUpdate = true;
      put({ plan: plan.map, where: where.where.value, paint, depth, eye: seen[k], turn: new THREE.Matrix3().setFromMatrix4(eyes[k].matrixWorld), stand: eyes[k].position, px });
      gl.setRenderTarget(target); gl.clear(); gl.render(stage, nobody);
      const got = read(gl, target, size, new Uint8Array(size * size * 4));
      target.dispose(); paint.dispose();
      return got;
    };
    gl.xr.enabled = false; gl.setClearColor(0, 0);
    const got = [ask(SIZE, painted[k]), ask(SIZE / STEP, own[k])];
    gl.setRenderTarget(was.target); gl.xr.enabled = was.xr; gl.setClearColor(was.clear, was.alpha);
    depth.dispose(); put({ paint: null, depth: null });
    const [a, o] = await Promise.all(got);
    sheet.painted.push(a); sheet.plain.push(o);
    await turn();
  }
  const mix = go() ? await help.ask<Mixed>({ mix: { faces: flat.faces, fine: flat.fine, ...sheet } }, [...sheet.painted, ...sheet.plain].map((x) => x.buffer)) : null;
  await turn();
  if (!mix || !go()) { geo.dispose(); plan.map.dispose(); return null; }
  return { flat, geo, plan, where, eyes, seen, ...mix, hide: told.map((t) => t.hide) };
}
/** A coat of paint for a room. */
export async function coatOf(job: Job): Promise<Coat | null> {
  const { sheets, px } = job, got = await putTogether(job); // in a function of its own, so that the pictures it works with, hundreds of megabytes for a floor, are not kept with the coat
  if (!got) return null;
  const { flat, geo, plan, where, eyes, seen, rgba, how, hide } = got, n = sheets.length;
  const tiles = Math.ceil(Math.sqrt(n)), wide = px * tiles, map = new THREE.DataTexture(rgba, SIZE, SIZE, THREE.RGBAFormat), coat = new THREE.Group(), idx: Record<'solid' | 'light' | 'glass' | 'photo', number[]> = { solid: [], light: [], glass: [], photo: [] };
  Object.assign(map, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  flat.faceOf.forEach((f, i) => { const to = how[f] === 'light' && flat.faces[f].how === 'glass' ? 'glass' : how[f], three = [i * 3, i * 3 + 1, i * 3 + 2]; if (to) idx[to].push(...three); idx.photo.push(...three); });
  // the colours are those of the screen already, so they are put there as they are. Each point of the screen is painted once: a wall may have two skins
  const wear = (list: number[], order: number, ref: number, as: THREE.ShaderMaterialParameters) => {
    const g = new THREE.BufferGeometry(), mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: PUT, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc, stencilRef: ref, stencilZPass: THREE.ReplaceStencilOp, ...as }));
    for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(list); mesh.renderOrder = order; mesh.visible = list.length > 0;
    coat.add(mesh);
    return mesh;
  };
  const twice = { blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor } as const, worn = { ...where, map: { value: map } };
  wear(idx.solid, -1, 1, { uniforms: worn, fragmentShader: WORN }); wear(idx.light, -1, 1, { uniforms: worn, fragmentShader: WORN, ...twice });
  wear(idx.glass, 8, 2, { uniforms: worn, fragmentShader: WORN, ...twice }); // after the glass itself, and what is seen through it
  const fit = <T,>(list: T[]) => Array.from({ length: MOST }, (_, i) => list[Math.min(i, n - 1)]);
  const photo = wear(idx.photo, 9, 3, { uniforms: { ...where, paint: { value: null }, eye: { value: fit(seen) }, stand: { value: fit(eyes.map((e) => e.position)) }, many: { value: n }, tiles: { value: tiles } }, fragmentShader: PHOTO }), u = (photo.material as THREE.ShaderMaterial).uniforms;
  photo.visible = false; coat.name = 'Imagined look';
  const eye = new THREE.Vector3(); // away from where they were taken nothing of them is seen, so they are not drawn either
  photo.onBeforeRender = (_, __, camera, g) => { eye.setFromMatrixPosition(camera.matrixWorld); g.setDrawRange(0, eyes.some((e) => e.position.distanceTo(eye) < NEAR[1]) ? Infinity : 0); };
  const photos = (on: boolean) => {
    photo.visible = on;
    if (!on) { u.paint.value?.dispose(); u.paint.value = null; } else if (!u.paint.value) {
      const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true })!, t = new THREE.CanvasTexture(c);
      c.width = c.height = wide;
      sheets.forEach((s, i) => {
        const [x, y] = [(i % tiles) * px, Math.floor(i / tiles) * px], out = hide[i];
        g.drawImage(s.picture, x, y, px, px);
        const im = g.getImageData(x, y, px, px);
        for (let k = 0; k < out.length; k++) if (out[k]) im.data[k * 4 + 3] = 0;
        g.putImageData(im, x, y);
      });
      Object.assign(t, { flipY: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      u.paint.value = t;
    }
  };
  return { coat, photo, photos, show: (on) => { coat.visible = on; }, dispose: () => { photos(false); geo.dispose(); map.dispose(); plan.map.dispose(); for (const m of coat.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } } };
}
