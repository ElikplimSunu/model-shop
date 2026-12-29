// Pictures of the building as it stands in the numbers, taken by the page's own renderer from where somebody stands: what an image model
// gets to paint over, and where the lines of the walls, doors and windows are in them. Look.tsx asks for them; lib/look.ts says from where.
import * as THREE from 'three';

import { SIGHT, type From } from '@/lib/imagine';

export type Plate = { from: From; px: number; picture: HTMLCanvasElement; shape: Float32Array };

/** The camera that takes it, or took it. */
export function eyeOf({ at, up, look, tilt = 0 }: From) {
  const eye = new THREE.PerspectiveCamera(SIGHT, 1, 0.05, 700);
  eye.position.set(at[0], up, -at[1]);
  eye.rotation.set(tilt, look - Math.PI / 2, 0, 'YXZ');
  eye.updateMatrixWorld();
  return eye;
}

/** What each point of a picture shows, instead of its colour: which way the surface faces (x and y of it, seen from the eye), how far off it is in metres, and whether it is of the building (1), of a window (2, its glass 2.5) or stands in it (0). */
const shapeMat = (own: number) => new THREE.ShaderMaterial({
  side: THREE.DoubleSide, uniforms: { own: { value: own } },
  vertexShader: 'varying vec3 at; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); at = p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: 'uniform float own; varying vec3 at; void main() { vec3 n = normalize(cross(dFdx(at), dFdy(at))); gl_FragColor = vec4(n.xy, -at.z, own); }',
});

/** Whether something is of the building (1), of a window (2) or stands in it (0): said by it or by what it hangs in. Undefined for what is only drawn to help, as the sky or a line of footsteps. */
export const partOf = (o: THREE.Object3D | null): number | undefined => (o ? (o.userData.part as number | undefined) ?? partOf(o.parent) : undefined);

/** Take the pictures. Not on the canvas that is on the screen, whose size may not be changed while somebody wears a headset. `without`: what is to be left out of them. */
export function takePlates(gl: THREE.WebGLRenderer, scene: THREE.Scene, all: From[], px: number, without: THREE.Object3D[] = []): Plate[] {
  const was = { target: gl.getRenderTarget(), back: scene.background, xr: gl.xr.enabled, clear: gl.getClearColor(new THREE.Color()), alpha: gl.getClearAlpha() }, swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [], hidden: THREE.Object3D[] = [];
  const hide = (o: THREE.Object3D) => { if (o.visible) { o.visible = false; hidden.push(o); } };
  const colours = new THREE.WebGLRenderTarget(px, px, { samples: 4, stencilBuffer: true, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' }), shapes = new THREE.WebGLRenderTarget(px, px, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), mats = new Map([0, 1, 2, 2.5].map((own) => [own, shapeMat(own)]));
  Object.assign(colours, { isXRRenderTarget: true }); // three then puts the colours down as it does on the screen, instead of leaving that to a later step
  const plates: Plate[] = [], row = px * 4;
  try {
    scene.traverse((o) => { if (o.userData.aid) hide(o); });
    without.forEach(hide);
    gl.xr.enabled = false;
    for (const from of all) {
      const picture = document.createElement('canvas'), g = picture.getContext('2d', { willReadFrequently: true })!, up = new Uint8Array(px * row), out = new ImageData(px, px);
      picture.width = picture.height = px;
      gl.setRenderTarget(colours); // each time: reading a picture leaves another buffer bound
      gl.clear(); gl.render(scene, eyeOf(from));
      gl.readRenderTargetPixels(colours, 0, 0, px, px, up);
      for (let y = 0; y < px; y++) out.data.set(up.subarray((px - 1 - y) * row, (px - y) * row), y * row); // WebGL counts from the bottom
      g.putImageData(out, 0, 0);
      plates.push({ from, px, picture, shape: new Float32Array(px * row) });
    }
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.visible) return;
      const part = partOf(o);
      if (part === undefined) { hide(o); return; } // the sky, the grid, soft shadows
      swapped.push([o, o.material]); o.material = mats.get(part)!;
    });
    scene.background = null;
    gl.setRenderTarget(shapes); gl.setClearColor(0, 0);
    for (const p of plates) {
      const up = new Float32Array(px * row);
      gl.clear(); gl.render(scene, eyeOf(p.from));
      gl.readRenderTargetPixels(shapes, 0, 0, px, px, up);
      for (let y = 0; y < px; y++) p.shape.set(up.subarray((px - 1 - y) * row, (px - y) * row), y * row);
    }
  } finally {
    for (const [o, m] of swapped) o.material = m;
    for (const o of hidden) o.visible = true;
    scene.background = was.back; gl.xr.enabled = was.xr; gl.setRenderTarget(was.target); gl.setClearColor(was.clear, was.alpha);
    colours.dispose(); shapes.dispose(); mats.forEach((m) => m.dispose());
  }
  return plates;
}
