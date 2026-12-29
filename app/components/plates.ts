// Pictures of the building as it stands in the numbers, taken by the page's own renderer from where somebody stands: what an image model
// gets to paint over, and where the lines of the walls, doors and windows are in them. Look.tsx asks for them; lib/look.ts says from where.
import * as THREE from 'three';

import { SIGHT, type From } from '@/lib/imagine';

export type Plate = { from: From; px: number; rgba: Uint8ClampedArray<ArrayBuffer>; shape: Float32Array<ArrayBuffer> };

/** The camera that takes it, or took it. */
export function eyeOf({ at, up, look, tilt = 0 }: From) {
  const eye = new THREE.PerspectiveCamera(SIGHT, 1, 0.05, 700);
  eye.position.set(at[0], up, -at[1]);
  eye.rotation.set(tilt, look - Math.PI / 2, 0, 'YXZ');
  eye.updateMatrixWorld();
  return eye;
}

/** What each point of a picture shows, instead of its colour: which way the surface faces (x and y of it, seen from the eye), how far off it is in metres, and whether it is of the building (1), of a window (2, its glass 2.5) or stands in it (0, the leaf of an open door 0.25). */
const shapeMat = (own: number) => new THREE.ShaderMaterial({
  side: THREE.DoubleSide, uniforms: { own: { value: own } },
  vertexShader: 'varying vec3 at; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); at = p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: 'uniform float own; varying vec3 at; void main() { vec3 n = normalize(cross(dFdx(at), dFdy(at))); gl_FragColor = vec4(n.xy, -at.z, own); }',
});

/** Whether something is of the building (1), of a window (2) or stands in it (0): said by it or by what it hangs in. Undefined for what is only drawn to help, as the sky or a line of footsteps. */
export const partOf = (o: THREE.Object3D | null): number | undefined => (o ? (o.userData.part as number | undefined) ?? partOf(o.parent) : undefined);

/** Let the view be drawn before going on. Not every window draws: one that nobody sees does not, nor does the page behind a headset. */
export const turn = () => new Promise<void>((ok) => { requestAnimationFrame(() => setTimeout(ok)); setTimeout(ok, 200); });
/** Until the graphics card is through with all that it was asked for so far. */
export async function through(gl: THREE.WebGLRenderer) {
  const g = gl.getContext() as WebGL2RenderingContext, mark = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
  g.flush();
  for (let is: number = g.TIMEOUT_EXPIRED; is === g.TIMEOUT_EXPIRED; is = g.clientWaitSync(mark, 0, 0)) { if (g.isContextLost()) throw new Error('The view was lost.'); await new Promise((ok) => setTimeout(ok, 4)); }
  g.deleteSync(mark);
}
/** What was drawn into a target, without the page standing still until the graphics card is through. The target may go right away. Three's own way of reading asks the card a question first, and waits for the answer. */
export async function read<T extends Uint8Array | Float32Array>(gl: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, px: number, into: T): Promise<T> {
  const g = gl.getContext() as WebGL2RenderingContext, kept = g.createBuffer(), bind = (b: WebGLBuffer | null) => g.bindBuffer(g.PIXEL_PACK_BUFFER, b);
  gl.state.bindFramebuffer(g.READ_FRAMEBUFFER, (gl.properties.get(target) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer);
  bind(kept); g.bufferData(g.PIXEL_PACK_BUFFER, into.byteLength, g.STREAM_READ);
  g.readPixels(0, 0, px, px, g.RGBA, into instanceof Float32Array ? g.FLOAT : g.UNSIGNED_BYTE, 0);
  bind(null);
  await through(gl);
  bind(kept); g.getBufferSubData(g.PIXEL_PACK_BUFFER, 0, into); bind(null);
  g.deleteBuffer(kept);
  return into;
}
/** The same picture from the top: WebGL counts from the bottom. */
const upright = <T extends Uint8Array | Float32Array, U extends Uint8ClampedArray | Float32Array>(up: T, out: U, px: number): U => { for (let y = 0; y < px; y++) out.set(up.subarray((px - 1 - y) * px * 4, (px - y) * px * 4), y * px * 4); return out; };

const shapeMats = new Map<number, THREE.ShaderMaterial>(), shapeOf = (own: number) => shapeMats.get(own) ?? shapeMats.set(own, shapeMat(own)).get(own)!;
/** Take the pictures, one after another. Not on the canvas that is on the screen, whose size may not be changed while somebody wears a headset. `without`: what is to be left out of them. */
export async function takePlates(gl: THREE.WebGLRenderer, scene: THREE.Scene, all: From[], px: number, without: THREE.Object3D[] = []): Promise<Plate[]> {
  const plates: Plate[] = [];
  for (const from of all) {
    const [colours, shapes] = await Promise.all(shoot(gl, scene, from, px, without));
    plates.push({ from, px, rgba: upright(colours, new Uint8ClampedArray(px * px * 4), px), shape: upright(shapes, new Float32Array(px * px * 4), px) });
  }
  return plates;
}
/** One picture, in its colours and in its shape. All is as it was before this comes back; the picture itself comes later. */
function shoot(gl: THREE.WebGLRenderer, scene: THREE.Scene, from: From, px: number, without: THREE.Object3D[]): [Promise<Uint8Array>, Promise<Float32Array>] {
  const was = { target: gl.getRenderTarget(), back: scene.background, xr: gl.xr.enabled, clear: gl.getClearColor(new THREE.Color()), alpha: gl.getClearAlpha() }, swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [], hidden: THREE.Object3D[] = [], eye = eyeOf(from);
  const hide = (o: THREE.Object3D) => { if (o.visible) { o.visible = false; hidden.push(o); } };
  const colours = new THREE.WebGLRenderTarget(px, px, { samples: 4, stencilBuffer: true, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' }), shapes = new THREE.WebGLRenderTarget(px, px, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  Object.assign(colours, { isXRRenderTarget: true }); // three then puts the colours down as it does on the screen, instead of leaving that to a later step
  try {
    scene.traverse((o) => { if (o.userData.aid) hide(o); });
    without.forEach(hide);
    gl.xr.enabled = false;
    gl.setRenderTarget(colours); gl.clear(); gl.render(scene, eye);
    const seen = read(gl, colours, px, new Uint8Array(px * px * 4));
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.visible) return;
      const part = partOf(o);
      if (part === undefined) { hide(o); return; } // the sky, the grid, soft shadows
      swapped.push([o, o.material]); o.material = shapeOf(part);
    });
    scene.background = null;
    gl.setRenderTarget(shapes); gl.setClearColor(0, 0); gl.clear(); gl.render(scene, eye);
    return [seen, read(gl, shapes, px, new Float32Array(px * px * 4))];
  } finally {
    for (const [o, m] of swapped) o.material = m;
    for (const o of hidden) o.visible = true;
    scene.background = was.back; gl.xr.enabled = was.xr; gl.setRenderTarget(was.target); gl.setClearColor(was.clear, was.alpha);
    colours.dispose(); shapes.dispose();
  }
}
