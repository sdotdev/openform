// The boxes of the opening: real shapes on a floor with light and shadow, drawn in large pixels.
// One timeline in seconds moves them, so a skip or reduced motion only has to set the time.

import { shapes, type Trade } from "@openform/crew";
import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPixelatedPass } from "three/addons/postprocessing/RenderPixelatedPass.js";
import { type Colour, DOODLES, drawDoodle } from "./doodles";

/** How large one pixel of the picture is, in screen pixels. */
const PIXEL = 3;
const [WIDE, TALL, DEEP] = [2.4, 1.4, 1.8];

const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** How far `t` is from `from` to `to`, as 0 to 1. */
const span = (t: number, from: number, to: number) => clamp((t - from) / (to - from));
const ease = (v: number) => v * v * (3 - 2 * v);
/** Goes past the end and settles back. */
const spring = (v: number) => 1 + 2.4 * (v - 1) ** 3 + 1.4 * (v - 1) ** 2;
const mix = (a: number, b: number, v: number) => a + (b - a) * v;

function texture(w: number, h: number, paint: (at: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const at = canvas.getContext("2d");
  if (at) paint(at);
  const made = new THREE.CanvasTexture(canvas);
  made.colorSpace = THREE.SRGBColorSpace;
  // Its own dots stay hard.
  made.magFilter = THREE.NearestFilter;
  return made;
}

/** Numbers that look thrown, and are the same each time. */
function dice(seed: number) {
  let n = seed;
  return () => {
    n = (n * 16807) % 2147483647;
    return n / 2147483647;
  };
}

/** A face of cardboard or painted wood, with its print in hard dots. */
function face(colour: Colour, base: string, edge: string, mark?: string) {
  return texture(96, 72, (at) => {
    at.fillStyle = colour(base);
    at.fillRect(0, 0, 96, 72);
    const roll = dice(3);
    at.fillStyle = colour(edge);
    at.globalAlpha = 0.22;
    for (let i = 0; i < 130; i++) at.fillRect(Math.floor(roll() * 96), Math.floor(roll() * 72), 2, 1);
    at.globalAlpha = 0.8;
    at.strokeStyle = colour(edge);
    at.lineWidth = 3;
    at.strokeRect(0, 0, 96, 72);
    at.globalAlpha = 1;
    if (!mark) return;
    at.fillStyle = colour(base === "--crate" ? "--paper" : "--ink");
    at.textAlign = "center";
    at.textBaseline = "middle";
    at.font = `700 ${mark.length > 1 ? 17 : 46}px 'Geist Variable', sans-serif`;
    at.fillText(mark, 48, 39);
  });
}

function slab(w: number, h: number, d: number, faces: THREE.Material | THREE.Material[]) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), faces);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const matte = (color: string, roughness = 0.9, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

/** The open body that both boxes have: four walls, a bottom, and a light inside. */
function body(colour: Colour, base: string, edge: string, mark: string) {
  const root = new THREE.Group();
  const plain = new THREE.MeshStandardMaterial({ map: face(colour, base, edge), roughness: 0.95 });
  const printed = new THREE.MeshStandardMaterial({ map: face(colour, base, edge, mark), roughness: 0.95 });
  const inside = matte(colour(edge), 1);
  const wall = (w: number, d: number, x: number, z: number, faces: THREE.Material[]) => {
    const mesh = slab(w, TALL, d, faces);
    mesh.position.set(x, TALL / 2, z);
    root.add(mesh);
  };
  const t = 0.06;
  // The faces of a slab are: right, left, top, bottom, front, back.
  wall(WIDE, t, 0, DEEP / 2, [plain, plain, plain, plain, printed, inside]);
  wall(WIDE, t, 0, -DEEP / 2, [plain, plain, plain, plain, inside, plain]);
  wall(t, DEEP, WIDE / 2, 0, [plain, inside, plain, plain, plain, plain]);
  wall(t, DEEP, -WIDE / 2, 0, [inside, plain, plain, plain, plain, plain]);
  const floor = slab(WIDE, t, DEEP, inside);
  floor.position.y = t / 2;
  root.add(floor);
  const glow = new THREE.PointLight(colour("--glow"), 0, 6, 1.5);
  glow.position.set(0, TALL * 0.6, 0);
  root.add(glow);
  return { root, plain, inside, glow };
}

/** The first box: cardboard, four flaps and a strip of tape. */
function makeCarton(colour: Colour) {
  const { root, plain, inside, glow } = body(colour, "--cardboard", "--cardboard-dark", "openform");
  /** A flap turns on the top edge of its wall. */
  const flap = (w: number, d: number, at: [number, number, number], off: [number, number, number]) => {
    const hinge = new THREE.Group();
    hinge.position.set(...at);
    const mesh = slab(w, 0.045, d, [plain, plain, plain, inside, plain, plain]);
    mesh.position.set(...off);
    hinge.add(mesh);
    root.add(hinge);
    return hinge;
  };
  const left = flap(WIDE / 2, DEEP, [-WIDE / 2, TALL, 0], [WIDE / 4, 0, 0]);
  const right = flap(WIDE / 2, DEEP, [WIDE / 2, TALL, 0], [-WIDE / 4, 0, 0]);
  const front = flap(WIDE, DEEP / 2, [0, TALL + 0.05, DEEP / 2], [0, 0, -DEEP / 4]);
  const back = flap(WIDE, DEEP / 2, [0, TALL + 0.05, -DEEP / 2], [0, 0, DEEP / 4]);
  const tape = slab(WIDE + 0.08, 0.02, 0.3, matte(colour("--tape"), 0.4));
  root.add(tape);

  /** 0 is taped shut, 1 is wide open. The tape comes off first. */
  const open = (v: number) => {
    const peel = ease(span(v, 0, 0.25));
    tape.position.set(peel * 1.2, TALL + 0.09 + peel * 1.6, peel * 0.6);
    tape.rotation.z = -peel * 1.4;
    tape.scale.setScalar(1 - peel);
    tape.visible = peel < 1;
    front.rotation.x = 2.25 * spring(span(v, 0.18, 0.7));
    back.rotation.x = -2.05 * spring(span(v, 0.26, 0.78));
    left.rotation.z = 2.3 * spring(span(v, 0.4, 0.92));
    right.rotation.z = -2.3 * spring(span(v, 0.46, 1));
    glow.intensity = 9 * ease(span(v, 0.35, 0.8));
  };
  return { root, open };
}

/** The second one is another thing altogether: a blue chest with a lid and metal corners. */
function makeChest(colour: Colour) {
  const { root, plain, inside, glow } = body(colour, "--crate", "--crate-dark", "?");
  const metal = matte(colour("--metal"), 0.35, 0.6);
  for (const x of [-WIDE / 2, WIDE / 2])
    for (const z of [-DEEP / 2, DEEP / 2]) {
      const post = slab(0.16, TALL + 0.02, 0.16, metal);
      post.position.set(x, TALL / 2, z);
      root.add(post);
    }
  const hinge = new THREE.Group();
  hinge.position.set(0, TALL, -DEEP / 2);
  const lid = slab(WIDE + 0.14, 0.22, DEEP + 0.1, [plain, plain, plain, inside, plain, plain]);
  lid.position.set(0, 0.11, DEEP / 2);
  const band = slab(0.22, 0.25, DEEP + 0.12, matte(colour("--crate-dark"), 0.5, 0.4));
  band.position.copy(lid.position);
  const latch = slab(0.3, 0.36, 0.06, metal);
  latch.position.set(0, 0, DEEP + 0.08);
  hinge.add(lid, band, latch);
  root.add(hinge);
  const open = (v: number) => {
    hinge.rotation.x = -2.45 * spring(span(v, 0.1, 1));
    glow.intensity = 9 * ease(span(v, 0.3, 0.8));
  };
  return { root, open };
}

/** One of the crew as a solid thing: its own outline given depth, in its own colour. */
function makeAgent(colour: Colour, trade: Trade) {
  const root = new THREE.Group();
  const outline = (path: string, deep: number, material: THREE.Material, z: number) => {
    const parsed = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${path}"/></svg>`);
    for (const shape of parsed.paths.flatMap((p) => SVGLoader.createShapes(p))) {
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: deep,
        bevelSize: 3,
        bevelThickness: 5,
        bevelSegments: 2,
        curveSegments: 10,
      });
      // Drawings count downwards, and the world counts up.
      const mesh = new THREE.Mesh(geometry.translate(0, 0, -deep / 2).rotateX(Math.PI), material);
      mesh.position.z = z;
      mesh.castShadow = true;
      root.add(mesh);
    }
  };
  const own = colour(`--crew-${trade}`);
  const { body: shape, behind, face: at } = shapes[trade];
  outline(shape, 22, matte(own, 0.55), 0);
  if (behind) outline(behind, 10, matte(`#${new THREE.Color(own).multiplyScalar(0.6).getHexString()}`, 0.7), -6);
  const eye = matte(colour("--ink"), 0.3);
  for (const side of [-1, 1]) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(8, 13, 6), eye);
    mesh.position.set(side * at.gap, -at.y, 19);
    root.add(mesh);
  }
  return root;
}

/** A robot's arm from above, with a claw. Its place is the middle of what the claw holds. */
function makeClaw(colour: Colour) {
  const root = new THREE.Group();
  const metal = matte(colour("--metal"), 0.35, 0.6);
  const dark = matte(colour("--crate-dark"), 0.5, 0.4);
  const paint = matte(colour("--arm"), 0.45, 0.2);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, turn = 0, to = root) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, 0);
    mesh.rotation.z = turn;
    mesh.castShadow = true;
    to.add(mesh);
    return mesh;
  };
  const joint = (x: number, y: number, r: number) =>
    add(new THREE.CylinderGeometry(r, r, r * 1.7, 16).rotateX(Math.PI / 2), dark, x, y);
  add(new THREE.BoxGeometry(0.62, 0.22, 0.4), dark, 0, 0.55);
  add(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 12), metal, 0, 0.8);
  joint(0, 1.02, 0.22);
  // Two lengths with an elbow, going up and out of sight.
  add(new THREE.BoxGeometry(0.3, 1.5, 0.3), paint, 0.3, 1.7, -0.4);
  joint(0.6, 2.4, 0.25);
  add(new THREE.BoxGeometry(0.34, 3, 0.34), paint, 1.1, 3.8, -0.34);
  const fingers = [-1, 1].map((side) => {
    const finger = new THREE.Group();
    finger.position.set(side * 0.22, 0.48, 0);
    root.add(finger);
    add(new THREE.BoxGeometry(0.1, 0.42, 0.24), metal, side * 0.1, -0.16, side * 0.5, finger);
    add(new THREE.BoxGeometry(0.1, 0.36, 0.24), metal, side * 0.1, -0.48, -side * 0.45, finger);
    return finger;
  });
  /** 0 is shut, 1 is wide open. */
  const grip = (v: number) => {
    for (const [i, finger] of fingers.entries()) finger.rotation.z = (i ? 1 : -1) * (v * 0.6 - 0.15);
  };
  return { root, grip };
}

/** A soft round patch on the floor: a shadow right under a thing, or light around it. */
function patch(colour: string, size: number, strength: number) {
  const map = texture(64, 64, (at) => {
    const fade = at.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, "white");
    fade.addColorStop(1, "black");
    at.fillStyle = fade;
    at.fillRect(0, 0, 64, 64);
  });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({
      color: colour,
      alphaMap: map,
      transparent: true,
      opacity: strength,
      depthWrite: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/** The floor of the world: lines that run away and fade, so that it has no edge. */
function ground(colour: Colour) {
  const map = texture(1024, 1024, (at) => {
    at.strokeStyle = colour("--sleeve");
    at.lineWidth = 3;
    for (let i = 0; i <= 1024; i += 40) {
      at.strokeRect(i, -4, 0, 1032);
      at.strokeRect(-4, i, 1032, 0);
    }
    at.globalCompositeOperation = "destination-in";
    const fade = at.createRadialGradient(512, 512, 40, 512, 512, 470);
    fade.addColorStop(0, "black");
    fade.addColorStop(1, "transparent");
    at.fillStyle = fade;
    at.fillRect(0, 0, 1024, 1024);
  });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 26),
    new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.12, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.02;
  return mesh;
}

export interface Stage {
  /** Plays up to `to` seconds, and calls `done` once when it is there. */
  play: (to: number, done?: () => void) => void;
  /** Moves the whole picture up and makes it smaller, to leave room underneath. */
  raise: () => void;
  stop: () => void;
}

interface Scene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Puts everything where it is at `t` seconds. */
  pose: (t: number) => void;
}

/** Light and floor, the same for both boxes: a soft key, and the app's blue from behind. */
function world(colour: Colour): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight("white", colour("--crate-dark"), 1.1));
  const key = new THREE.DirectionalLight("white", 1.7);
  key.position.set(-3, 7, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7 });
  const rim = new THREE.DirectionalLight(colour("--sleeve"), 3);
  rim.position.set(5, 3, -5);
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.45 }));
  shade.rotation.x = -Math.PI / 2;
  shade.receiveShadow = true;
  const pool = patch(colour("--sleeve"), 9, 0.16);
  pool.position.y = -0.01;
  scene.add(key, rim, ground(colour), pool, shade);
  return scene;
}

export const CREW: Trade[] = [
  "mechanical",
  "electronics",
  "firmware",
  "lead",
  "software",
  "brand",
  "packaging",
  "tester",
];
/** When the crew is all out and the first scene is still again. */
export const OPENED = 3.4;

/** The first box: shut until pressed, then it opens and the crew comes up out of it. */
function firstBox(colour: Colour): Scene {
  const scene = world(colour);
  const box = makeCarton(colour);
  const contact = patch("black", 3.8, 0.7);
  contact.position.y = 0.005;
  const crew = CREW.map((trade) => makeAgent(colour, trade));
  scene.add(box.root, contact, ...crew);
  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 80);
  return {
    scene,
    camera,
    pose: (t) => {
      const v = span(t, 0, 1.6);
      box.open(v);
      // It crouches, then jumps as the tape goes.
      const crouch = Math.sin(Math.PI * span(t, 0, 0.3));
      const hop = Math.sin(Math.PI * span(t, 0.3, 0.75));
      box.root.scale.set(1 + crouch * 0.07, 1 - crouch * 0.1 + hop * 0.05, 1 + crouch * 0.07);
      box.root.position.y = hop * 0.3;
      box.root.rotation.y = -0.5;
      for (const [i, agent] of crew.entries()) {
        const side = i - (CREW.length - 1) / 2;
        const out = span(t, 0.85 + i * 0.13, 1.85 + i * 0.13);
        const rise = ease(span(out, 0, 0.45));
        const fan = ease(span(out, 0.25, 1));
        agent.visible = out > 0;
        // Straight up out of the box first, then each to its own place in an arc.
        agent.position.set(side * 0.7 * fan, mix(0.5, 2.5, rise) + (0.75 - side * side * 0.07) * fan, mix(0, 0.3, fan));
        agent.scale.setScalar(0.0062 * spring(span(out, 0, 0.6)));
        agent.rotation.set(0, (1 - fan) * Math.PI * 2 - side * 0.09 * fan, 0);
      }
      const back = ease(span(t, 0.4, 2.2));
      camera.position.set(0, mix(5.6, 6.6, back), mix(11, 14, back));
      camera.lookAt(0, mix(0.7, 1.75, back), 0);
    },
  };
}

/** Where each drawing comes to lie: across, towards us, and how it is turned. */
const LIE: [number, number, number][] = [
  [-0.55, 1.75, 0.16],
  [-2.7, 0.7, -0.3],
  [2.55, -0.4, 0.34],
  [1.9, 1.6, -0.14],
  [-2.2, -1.2, 0.22],
  [0.5, -1.9, -0.26],
];

/** Where the picked drawing is held up. */
const shown = new THREE.Vector3(0, 2.4, 2.7);

/** The second box: a claw rummages in it, the drawings come out, and one is picked. */
function secondBox(colour: Colour): Scene {
  const scene = world(colour);
  const box = makeChest(colour);
  const claw = makeClaw(colour);
  claw.root.scale.setScalar(1.45);
  const contact = patch("black", 3.8, 0.7);
  contact.position.set(0, 0.005, -0.4);
  scene.add(box.root, claw.root, contact);
  const sheets = DOODLES.map((doodle) => {
    const map = new THREE.CanvasTexture(drawDoodle(doodle, colour));
    map.colorSpace = THREE.SRGBColorSpace;
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.31),
      new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 1 }),
    );
    sheet.castShadow = true;
    sheet.receiveShadow = true;
    scene.add(sheet);
    return sheet;
  });
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
  return {
    scene,
    camera,
    pose: (t) => {
      // It drops in, and opens.
      const drop = span(t, 0, 0.45);
      const land = Math.sin(Math.PI * span(t, 0.45, 0.7));
      box.open(span(t, 0.6, 1.35));
      const rummage = span(t, 1.9, 2.0) * (1 - span(t, 2.75, 2.85));
      box.root.position.set(0, (1 - drop * drop) * 6, -0.4);
      box.root.scale.set(1 + land * 0.08, 1 - land * 0.12, 1 + land * 0.08);
      box.root.rotation.set(0, -0.35, Math.sin(t * 34) * 0.04 * rummage);
      contact.visible = drop === 1;

      // The claw: in, about, out with a flick, away, and back to point.
      const down = ease(span(t, 1.3, 1.9));
      const out = ease(span(t, 2.8, 3.1));
      const away = ease(span(t, 3.3, 3.8));
      const point = ease(span(t, 4.5, 5.0)) * (1 - ease(span(t, 5.55, 6.0)));
      const [px, pz] = LIE[0] as [number, number, number];
      let x = mix(2.6, 0, down) + Math.sin(t * 13) * 0.18 * rummage;
      let y = mix(6, 0.6, down) + out * 2.4 + away * 4;
      let z = -0.1 + Math.cos(t * 11) * 0.12 * rummage;
      let grip = 1 - span(t, 2.6, 2.8) + span(t, 3.0, 3.15);
      if (t > 4) {
        const tap = Math.sin(Math.PI * span(t, 5.05, 5.45));
        x = mix(3.4, px + 0.2, point);
        y = mix(6, 0.55 - tap * 0.35, point);
        z = mix(1, pz, point);
        grip = 1 - tap;
      }
      claw.root.position.set(x, y, z);
      claw.grip(clamp(grip));

      for (const [i, sheet] of sheets.entries()) {
        const [lx, lz, turn] = LIE[i] as [number, number, number];
        const fly = span(t, 2.9 + i * 0.09, 3.85 + i * 0.09);
        sheet.visible = fly > 0;
        const v = 1 - (1 - fly) ** 2;
        const flutter = (1 - v) * (i % 2 ? 1 : -1);
        sheet.position.set(
          mix(0, lx, v),
          mix(TALL, 0.02 + i * 0.006, v * v) + Math.sin(Math.PI * fly) * 2.6,
          mix(-0.4, lz, v),
        );
        sheet.rotation.set(-Math.PI / 2 + flutter * 2.4, flutter * 1.3, turn + flutter * 3.5);
        sheet.scale.setScalar(mix(0.4, 1, ease(span(fly, 0, 0.5))));
        if (i === 0) {
          // The picked one comes up to be seen.
          const up = ease(span(t, 5.5, 6.4));
          sheet.position.lerp(shown, up);
          sheet.rotation.set(mix(sheet.rotation.x, -0.72, up), sheet.rotation.y, mix(sheet.rotation.z, 0, up));
          sheet.scale.multiplyScalar(1 + up * 0.55);
        }
      }
      const over = ease(span(t, 2.8, 4.2));
      camera.position.set(0, mix(6.4, 8.4, over), mix(13.5, 8.4, over));
      camera.lookAt(0, mix(1.7, 0.4, over), mix(0, 0.2, over));
    },
  };
}

/** Undefined where the computer cannot draw in 3D. */
export function makeStage(host: HTMLElement, which: "first" | "surprise", still: boolean): Stage | undefined {
  const colour: Colour = (name) => getComputedStyle(host).getPropertyValue(name).trim();
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true });
  } catch {
    return;
  }
  renderer.shadowMap.enabled = true;
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.style.cssText = "display:block;width:100%;height:100%;image-rendering:pixelated";
  host.append(renderer.domElement);
  const { scene, camera, pose } = which === "first" ? firstBox(colour) : secondBox(colour);
  const composer = new EffectComposer(renderer);
  const pixels = new RenderPixelatedPass(PIXEL, scene, camera, { normalEdgeStrength: 0.25, depthEdgeStrength: 0.35 });
  composer.addPass(pixels);
  composer.addPass(new OutputPass());

  let t = 0;
  let end = 0;
  let then: (() => void) | undefined;
  let last: number | undefined;
  let frame = 0;
  /** How far the picture has been moved up, 0 to 1, and whether it should be. */
  let high = 0;
  let want = 0;
  const lens = () => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    camera.aspect = w / h;
    // A narrow window keeps the whole width of the scene in view, a low one its height.
    const fit = Math.min(1, camera.aspect / (which === "first" ? 1.1 : 1.35));
    const move = ease(high);
    camera.zoom = fit * mix(1, 0.62, move);
    // The box sits a little above the middle, over its button, and near the top once raised.
    camera.setViewOffset(w, h, 0, h * mix(which === "first" ? 0.07 : 0, 0.29, move), w, h);
    camera.updateProjectionMatrix();
  };
  const draw = () => {
    pose(t);
    lens();
    composer.render();
  };
  const tick = (now: number) => {
    // A slow or hidden moment does not jump the story ahead.
    const passed = Math.min(0.05, (now - (last ?? now)) / 1000);
    t = Math.min(end, t + passed);
    high = Math.min(want, high + passed / 0.8);
    last = now;
    draw();
    const done = t >= end ? then : undefined;
    if (done) then = undefined;
    if (t < end || high < want) frame = requestAnimationFrame(tick);
    else {
      last = undefined;
      frame = 0;
    }
    done?.();
  };
  const size = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    draw();
  });
  size.observe(host);
  return {
    play: (to, done) => {
      end = to;
      then = done;
      if (still) {
        t = to;
        draw();
        done?.();
      } else if (!frame) frame = requestAnimationFrame(tick);
    },
    raise: () => {
      want = 1;
      if (still) {
        high = 1;
        draw();
      } else if (!frame) frame = requestAnimationFrame(tick);
    },
    stop: () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        for (const m of [o.material].flat()) {
          (m as THREE.MeshStandardMaterial).map?.dispose();
          m.dispose();
        }
      });
      pixels.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
