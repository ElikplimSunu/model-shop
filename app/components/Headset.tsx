'use client';

import { useFrame, useThree } from '@react-three/fiber';
import { RefObject, useEffect, useRef, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import type { Building, Point } from '@/lib/building';
import { stick } from '@/lib/controller';
import { called, landing, seen, sightsOf } from '@/lib/find';
import { roomsOf } from '@/lib/rooms';
import { follow, roomAt, walk, type Place, type Spot, type Stand } from '@/lib/walk';
import { PACE, stride, tell, type Way } from './Walk';

// The same walk with a headset on, in the headset's own browser (WebXR), so there is nothing to install. The building stands round the
// person at its true size. A view that moves when the head does not makes people sick: turning goes in steps, and the main way to get
// about is to point at the floor and be there. Real steps count too; a wall cannot stop those, so the view goes dark in one.

let there = false;
const told = new Set<() => void>();
const ask = () => { navigator.xr?.isSessionSupported('immersive-vr').catch(() => false).then((ok) => { if (ok !== there) { there = ok; told.forEach((f) => f()); } }); };
/** Whether a headset is here: the browser runs in one, or one is wired to this computer. */
export const useHeadset = () => useSyncExternalStore((on) => {
  told.add(on); ask(); navigator.xr?.addEventListener('devicechange', ask);
  return () => { told.delete(on); navigator.xr?.removeEventListener('devicechange', ask); };
}, () => there, () => false);

/** Moves the view into the headset. Asks nothing about hands or the room around: the page does not need to know. */
export async function putOn(gl: THREE.WebGLRenderer) {
  await gl.xr.setSession(await navigator.xr!.requestSession('immersive-vr', { requiredFeatures: ['local-floor'] }));
}

const PX = 0.00075; // a card's pixel, for each metre it is away: its words are as easy to read from near as from far
/** A card with a few words on it. A headset shows no page, so what is to be read hangs in the room. */
class Card {
  readonly body = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, toneMapped: false }));
  private page = document.createElement('canvas');
  private said = '';
  constructor() { this.body.renderOrder = 20; this.body.visible = false; }
  say([name, ...rest]: string[]) {
    const { page, body } = this, said = [name, ...rest].join('\n'), g = page.getContext('2d')!, font = getComputedStyle(document.body).fontFamily;
    if (said === this.said) return;
    this.said = said;
    const lines = [{ text: name, font: `600 44px ${font}`, high: 58 }, ...rest.map((text) => ({ text, font: `400 34px ${font}`, high: 46 }))];
    const wide = Math.max(...lines.map((l) => { g.font = l.font; return g.measureText(l.text).width; }));
    page.width = Math.ceil(wide) + 56; page.height = lines.reduce((s, l) => s + l.high, 34);
    g.fillStyle = '#fbfbf9'; g.beginPath(); g.roundRect(0, 0, page.width, page.height, 10); g.fill();
    g.fillStyle = '#1d2121'; g.textBaseline = 'middle';
    let y = 17;
    for (const l of lines) { g.font = l.font; g.fillText(l.text, 28, y + l.high / 2); y += l.high; }
    body.material.map?.dispose(); // a card of another size needs a picture of another size
    body.material.map = Object.assign(new THREE.CanvasTexture(page), { colorSpace: THREE.SRGBColorSpace });
    body.material.needsUpdate = true;
  }
  /** Hangs it there, turned to whoever reads it. */
  hang(at: THREE.Vector3, eye: THREE.Vector3) {
    const { body, page } = this, k = PX * body.parent!.localToWorld(at.clone()).distanceTo(eye);
    body.position.copy(at); body.scale.set(page.width * k, page.height * k, 1); body.lookAt(eye); body.visible = true;
  }
}

const GREEN = '#1f7a5c', GREY = '#8b908e'; // the colour of the arrows on the floor (Finding.tsx), and of a line that leads nowhere
const HELP = {
  sticks: ['Point at the floor, pull the trigger and', 'let go: you are there.', 'The left stick walks, the right one turns you.', 'A and B go from room to room.'],
  still: ['Point at the floor, pull the trigger and', 'let go: you are there.', 'The right stick turns you.', 'A and B go from room to room.'],
  pinch: ['Look at the floor and pinch to go there.', 'Or walk, as far as your own room lets you.'],
};
const vec = ({ x, y, z }: DOMPointReadOnly) => new THREE.Vector3(x, y, z), ahead = ({ x, y, z, w }: DOMPointReadOnly) => new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(x, y, z, w));
type World = { b: Building; place: Place; all: Stand[]; still: boolean; onRoom: (by: number) => void; /** Plain or imagined, once a room is painted. */ onLook?: () => void; /** To where the next picture of the room was taken. */ onNext?: () => void; /** Whether a room is seen as it was painted. */ imagined: (s: Stand) => boolean };

/** From putting the headset on to taking it off. `rig` is the floor the person really stands on, laid somewhere in the building. */
class Visit {
  private rig = new THREE.Group();
  private ring = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.21, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: GREEN, toneMapped: false }));
  private dark = new THREE.Mesh(new THREE.SphereGeometry(0.3), new THREE.MeshBasicMaterial({ color: '#0b0c0c', side: THREE.BackSide, transparent: true, depthTest: false, toneMapped: false }));
  private hands = [0, 1].map(() => ({
    held: new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.09).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#3b3f44', roughness: 0.6 })),
    beam: new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5), new THREE.MeshBasicMaterial({ toneMapped: false })),
  }));
  private name = new Card();
  private news = new Card();
  private spot: Spot | null = null; // where this put the person last: any other spot is somebody else's doing
  private told = { current: null as Spot | null };
  private aim: XRInputSource | null = null; // what has its trigger pulled, or its fingers pinched
  private down = new Set<number>();
  private turned = false;
  private age = 0; private until = 0; private read = 0; // seconds: since the start, when the news comes down, and when the name was last looked up
  private room: Stand | null = null;
  private painted = false; // how the room was seen last
  private known: { b: Building; sights: ReturnType<typeof sightsOf>; rooms: ReturnType<typeof roomsOf>[] } | null = null;
  private world: World | null = null;
  private session: XRSession;

  constructor(private gl: THREE.WebGLRenderer, private scene: THREE.Scene, private cam: THREE.PerspectiveCamera, private way: Way) {
    this.session = gl.xr.getSession()!;
    this.dark.renderOrder = 10;
    this.rig.add(cam, this.news.body, this.dark, ...this.hands.flatMap((h) => [h.held, h.beam]));
    scene.add(this.rig, this.ring, this.name.body);
    this.ring.visible = this.dark.visible = false;
    this.session.addEventListener('selectstart', this.pull); this.session.addEventListener('selectend', this.letGo); this.session.addEventListener('select', this.jump);
    gl.domElement.dataset.vr = 'on';
  }

  end() {
    this.session.removeEventListener('selectstart', this.pull); this.session.removeEventListener('selectend', this.letGo); this.session.removeEventListener('select', this.jump);
    this.rig.remove(this.cam); this.cam.updateProjectionMatrix(); // the headset had put its own lens in
    for (const o of [this.rig, this.ring, this.name.body]) { this.scene.remove(o); o.traverse((m) => { if (m instanceof THREE.Mesh) { m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose(); } }); }
    delete this.gl.domElement.dataset.vr;
  }

  private pull = (e: XRInputSourceEvent) => { this.aim = e.inputSource; };
  private letGo = (e: XRInputSourceEvent) => { if (this.aim === e.inputSource) this.aim = null; };
  private jump = (e: XRInputSourceEvent) => {
    const to = this.line(e.frame, e.inputSource)?.met.spot, head = e.frame.getViewerPose(this.gl.xr.getReferenceSpace()!);
    if (!to || !head) return;
    this.way.spot = this.spot = to; // there at once, and still facing the same way
    this.bring(to.at, head.transform.position); this.rig.position.y = to.feet;
  };

  /** Lays the floor so that the head is over this point of the plan. */
  private bring([x, y]: Point, head: { x: number; z: number }) {
    const { position: at, rotation } = this.rig, [c, s] = [Math.cos(rotation.y), Math.sin(rotation.y)];
    at.x = x - head.x * c - head.z * s; at.z = -y - head.z * c + head.x * s;
  }

  /** The line from a hand (or, with a pinch, from the eyes) and what it meets. */
  private line(frame: XRFrame, from: XRInputSource) {
    const p = frame.getPose(from.targetRaySpace, this.gl.xr.getReferenceSpace()!)?.transform;
    if (!p || !this.world) return null;
    this.rig.updateMatrixWorld();
    const at = vec(p.position).applyMatrix4(this.rig.matrixWorld), d = ahead(p.orientation).transformDirection(this.rig.matrixWorld);
    return { at, d, met: landing(this.world.place, [at.x, -at.z], at.y, [d.x, -d.z, d.y], this.way.spot.feet) };
  }

  step(frame: XRFrame, dt: number, world: World) {
    this.world = world;
    const { rig, way, news, session } = this, { b, place, all, still, onRoom, onLook, onNext, imagined } = world, t = Math.min(dt, 0.1), space = this.gl.xr.getReferenceSpace(), pose = space && frame.getViewerPose(space);
    if (!pose) return; // taken off for a moment
    this.age += t;
    const head = pose.transform.position, f = ahead(pose.transform.orientation), { x, y, z, w } = pose.transform.orientation;
    const flat = Math.abs(f.y) > 0.9 ? new THREE.Vector3(0, -Math.sign(f.y), 0).applyQuaternion(new THREE.Quaternion(x, y, z, w)) : f, yaw = Math.atan2(-flat.x, -flat.z); // who looks straight down faces where the top of their head points
    let blind = false;

    const pads = [...session.inputSources].filter((s) => s.gamepad && s.targetRayMode === 'tracked-pointer'), of = (s?: XRInputSource) => { const a = s?.gamepad?.axes ?? []; return a.length > 2 ? stick(a[2], a[3]) : stick(a[0], a[1]); };
    const pressed = new Set([1, 3, 4, 5].filter((k) => pads.some((s) => s.gamepad!.buttons[k]?.pressed))), fresh = [...pressed].filter((k) => !this.down.has(k));
    this.down = pressed;
    if (fresh.includes(1)) onLook?.(); // the grip
    if (fresh.includes(3)) onNext?.(); // a stick, pressed in
    const hop = fresh.find((k) => k > 3);
    if (hop) onRoom(hop === 4 ? 1 : -1);

    if (way.spot !== this.spot) { // just put on, or sent to another room
      rig.rotation.y = way.look - Math.PI / 2 - yaw; this.bring(way.spot.at, head); rig.position.y = way.spot.feet;
    } else {
      const [c, s] = [Math.cos(rig.rotation.y), Math.sin(rig.rotation.y)], at: Point = [rig.position.x + head.x * c + head.z * s, -(rig.position.z + head.z * c - head.x * s)];
      const walks = pads.find((p) => p.handedness === 'left') ?? pads[0], turns = pads.length > 1 ? pads.find((p) => p !== walks) : walks; // with one controller, its stick does both
      const own = follow(place, way.spot, at, Math.max(0.5, head.y)), [side, back] = of(walks), [turn] = of(turns);
      ({ blind } = own); way.spot = own.spot;
      if (Math.abs(turn) < 0.4) this.turned = false;
      else if (Math.abs(turn) > 0.7 && !this.turned) { this.turned = true; rig.rotation.y -= Math.sign(turn) * Math.PI / 6; this.bring(at, head); }
      const go: Point = [-back, turns === walks ? 0 : -side];
      if (!still && (go[0] || go[1])) { // from where they can stand: who leans over a table is brought back to its edge, softly, and who is in a wall at once
        const to = walk(place, own.spot, stride(yaw + rig.rotation.y + Math.PI / 2, go, PACE * t)), k = blind ? 1 : Math.min(1, t * 8);
        this.bring([0, 1].map((i) => at[i] + to.at[i] - own.spot.at[i] + (own.spot.at[i] - at[i]) * k) as Point, head);
        way.spot = to; blind = false;
      }
      const up = way.spot.feet - rig.position.y; // stairs are climbed smoothly
      rig.position.y += Math.abs(up) > 1 ? up : up * Math.min(1, t * 10);
    }
    this.spot = way.spot;
    way.look = yaw + rig.rotation.y + Math.PI / 2; way.tilt = Math.asin(Math.max(-1, Math.min(1, f.y)));
    rig.updateMatrixWorld();
    const eye = vec(head).applyMatrix4(rig.matrixWorld);

    // what one points at: a ring where a jump would end, and the name of anything else
    const from = this.aim ?? pads.find((p) => p.handedness === 'right') ?? pads[0], line = from && this.line(frame, from), lands = !!this.aim && line?.met.spot;
    this.ring.visible = !!lands;
    if (lands) this.ring.position.set(lands.at[0], lands.feet + 0.02, -lands.at[1]);
    this.hands.forEach(({ held, beam }, i) => {
      const s = pads[i], ray = s && frame.getPose(s.targetRaySpace, space)?.transform, grip = s?.gripSpace && frame.getPose(s.gripSpace, space)?.transform;
      held.visible = !!grip; beam.visible = !!ray && s === from;
      if (grip) { held.position.copy(vec(grip.position)); held.quaternion.set(grip.orientation.x, grip.orientation.y, grip.orientation.z, grip.orientation.w); }
      if (beam.visible) {
        beam.position.copy(vec(ray!.position)); beam.quaternion.set(ray!.orientation.x, ray!.orientation.y, ray!.orientation.z, ray!.orientation.w);
        beam.scale.z = Math.min(line?.met.far ?? 1, 14); beam.material.color.set(this.aim && lands ? GREEN : GREY);
      }
    });
    if (this.age > this.read + 0.1) {
      this.read = this.age;
      if (this.known?.b !== b) this.known = { b, sights: sightsOf(b), rooms: b.levels.map((lv) => roomsOf(b, lv)) };
      const it = line && !lands && !blind ? seen(b, this.known.sights, { at: [line.at.x, -line.at.z], up: line.at.y, look: Math.atan2(-line.d.z, line.d.x), tilt: Math.asin(line.d.y) }, this.known.rooms) : null;
      this.name.body.visible = false;
      if (it && it.far < 12) { this.name.say([it.name, it.doubt ? `${it.size}. To check` : it.size]); this.name.hang(line!.at.clone().addScaledVector(line!.d, it.far * 0.92).setY(line!.at.y + line!.d.y * it.far * 0.92 + 0.06 * it.far), eye); }
    }

    // what one is told: how to go about, and the name of a room on coming into it
    const say = (lines: string[], secs: number) => {
      news.say(lines); this.until = this.age + secs;
      const [fx, fz] = [-Math.sin(yaw), -Math.cos(yaw)];
      news.hang(new THREE.Vector3(head.x + fx * 1.6, head.y - 0.28, head.z + fz * 1.6), eye);
    };
    const room = way.spot === this.told.current ? this.room : roomAt(all, way.spot), first = !this.until, painted = !!room && imagined(room);
    if (first ? pads.length || this.age > 1 : room && (room !== this.room || painted !== this.painted)) say([room ? called(room.room) : b.name, ...(room && b.levels.length > 1 ? [b.levels[room.level].name] : []), ...(painted ? ['Imagined look: the walls, doors and windows', 'are from the drawing, the rest is made up.'] : []), ...(first && onLook && pads.length ? ['Squeeze the grip: plain or imagined.', 'Press a stick: the next picture.'] : []), ...(first ? HELP[!pads.length ? 'pinch' : still ? 'still' : 'sticks'] : [])], first ? 10 : painted ? 5 : 2.5);
    if (blind) say(['There is a wall here', 'Take a step back.'], 0.3);
    if (this.age > this.until) news.body.visible = false;
    this.room = room; this.painted = painted;
    this.gl.domElement.dataset.vr = blind ? 'dark' : 'on'; this.dark.visible = blind; this.dark.position.copy(vec(head));
    tell(way, this.told, this.gl.domElement);
  }
}

/** Waits inside the canvas, while someone walks, for the headset to be put on. */
export function Headset({ wayRef, ...world }: { wayRef: RefObject<Way> } & World) {
  const get = useThree((s) => s.get), visit = useRef<Visit | null>(null);
  useEffect(() => {
    const { gl, scene, camera } = get();
    const on = () => { visit.current ??= new Visit(gl, scene, camera as THREE.PerspectiveCamera, wayRef.current); }, off = () => { visit.current?.end(); visit.current = null; };
    gl.xr.addEventListener('sessionstart', on); gl.xr.addEventListener('sessionend', off);
    if (gl.xr.isPresenting) on();
    return () => { gl.xr.removeEventListener('sessionstart', on); gl.xr.removeEventListener('sessionend', off); gl.xr.getSession()?.end().catch(() => {}); off(); };
  }, [get, wayRef]);
  useFrame((_, dt, frame) => { if (frame) visit.current?.step(frame, dt, world); });
  return null;
}
