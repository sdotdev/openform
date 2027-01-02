// The boxes of the opening: real shapes on a floor with light and shadow, drawn in ASCII characters.
// One timeline in seconds moves them, so a skip or reduced motion only has to set the time.

import { shapes, type Trade } from "@openform/crew";
import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPixelatedPass } from "three/addons/postprocessing/RenderPixelatedPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { type Colour, DOODLES, drawDoodle } from "./doodles";
import { play, type Sound } from "./sounds";

/** The characters, from the least ink to the most: the light on a surface picks one. */
const RAMP = " .:-=+*#%@";
/** How large one character's square is, in screen points. */
const CELL = 5;
const [WIDE, TALL, DEEP] = [2.4, 1.4, 1.8];

const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** How far `t` is from `from` to `to`, as 0 to 1. */
const span = (t: number, from: number, to: number) => clamp((t - from) / (to - from));
const ease = (v: number) => v * v * (3 - 2 * v);
/** Goes past the end and settles back. */
const spring = (v: number) => 1 + 2.4 * (v - 1) ** 3 + 1.4 * (v - 1) ** 2;
const mix = (a: number, b: number, v: number) => a + (b - a) * v;

/** Redraws the picture as characters in the surface's own colour, `cell` canvas pixels each. */
function ascii(cell: number) {
  const atlas = texture(cell * RAMP.length, cell, (at) => {
    at.fillStyle = "white";
    at.font = `bold ${cell * 1.15}px ui-monospace, Menlo, monospace`;
    at.textAlign = "center";
    at.textBaseline = "middle";
    for (const [i, c] of [...RAMP].entries()) at.fillText(c, (i + 0.5) * cell, cell / 2);
  });
  atlas.generateMipmaps = false;
  atlas.minFilter = THREE.LinearFilter;
  return new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      glyphs: { value: atlas },
      size: { value: new THREE.Vector2(1, 1) },
      cell: { value: cell },
      pale: { value: !document.documentElement.classList.contains("dark") },
    },
    vertexShader:
      "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `
      uniform sampler2D tDiffuse, glyphs;
      uniform vec2 size;
      uniform float cell;
      uniform bool pale;
      varying vec2 vUv;
      void main() {
        vec2 px = vUv * size;
        vec2 from = floor(px / cell) * cell;
        vec4 c = vec4(0.0);
        for (int x = 0; x < 2; x++)
          for (int y = 0; y < 2; y++)
            c += texture2D(tDiffuse, (from + (vec2(x, y) + 0.5) * cell * 0.5) / size);
        c /= 4.0;
        // Shadows and faint glows on the floor stay empty.
        float solid = step(0.3, c.a);
        vec3 colour = c.rgb / max(c.a, 0.001);
        float light = sqrt(clamp(dot(colour, vec3(0.299, 0.587, 0.114)), 0.0, 1.0));
        // Ink on a pale page: the darker the surface, the denser the character.
        if (pale) light = 1.0 - light;
        float i = min(floor(light * ${RAMP.length}.0), ${RAMP.length - 1}.0);
        float ink = texture2D(glyphs, vec2((i + fract(px.x / cell)) / ${RAMP.length}.0, fract(px.y / cell))).a * solid;
        // The character's density already says how lit it is, so its colour can stay bright.
        vec3 tint = mix(colour, colour / max(max(colour.r, colour.g), max(colour.b, 0.001)), 0.5);
        // A dim square of the surface's own colour behind it keeps the shape as solid as a pixel.
        float under = (pale ? 0.7 : 0.4) * solid;
        if (pale) tint = colour * 0.55;
        gl_FragColor = vec4(mix(colour * under, tint, ink), mix(under, 1.0, ink));
      }`,
  });
}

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

  // A hand hole in the side that is seen, with light behind it and someone looking out.
  const hole = new THREE.Group();
  hole.position.set(WIDE / 2 + 0.035, TALL * 0.64, 0);
  hole.rotation.y = Math.PI / 2;
  const pill = (w: number, h: number, material: THREE.Material, z: number) => {
    const shape = new THREE.Shape();
    const r = h / 2;
    shape.absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, false);
    shape.absarc(r - w / 2, 0, r, Math.PI / 2, (Math.PI * 3) / 2, false);
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
    mesh.position.z = z;
    hole.add(mesh);
    return mesh;
  };
  const lit = new THREE.MeshBasicMaterial({ color: colour("--glow"), transparent: true });
  pill(0.82, 0.36, lit, 0);
  pill(0.74, 0.28, new THREE.MeshBasicMaterial({ color: colour("--ink") }), 0.004);
  const white = new THREE.MeshBasicMaterial({ color: colour("--paper") });
  const eyes = [-1, 1].map((side) => {
    const eye = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.15), white);
    eye.position.set(side * 0.12, 0, 0.008);
    hole.add(eye);
    return eye;
  });
  root.add(hole);

  // The light that gets out under the lid while it is being pushed from inside.
  const seam = new THREE.MeshBasicMaterial({ color: colour("--glow"), transparent: true, opacity: 0 });
  for (const [w, d, x, z] of [
    [WIDE, 0.05, 0, DEEP / 2 + 0.035],
    [0.05, DEEP, WIDE / 2 + 0.035, 0],
  ] as const) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), seam);
    line.position.set(x, TALL - 0.01, z);
    root.add(line);
  }

  /** What the shut box does: `push` lifts the lid from inside, `look` is where the eyes go. */
  const stir = (push: number, warm: number, look: number, blink: number) => {
    front.rotation.x = push * 0.3;
    back.rotation.x = -push * 0.3;
    left.rotation.z = push * 0.16;
    right.rotation.z = -push * 0.16;
    tape.position.set(0, TALL + 0.09 + Math.sin(push * 0.3) * (DEEP / 2), 0);
    seam.opacity = clamp(warm * 0.12 + push * 1.5);
    lit.opacity = 0.35 + warm * 0.65;
    glow.intensity = 3 * warm + 7 * push;
    for (const [i, eye] of eyes.entries()) {
      eye.position.x = (i ? 1 : -1) * 0.12 + look * 0.13;
      eye.scale.y = blink;
    }
  };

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
    const gone = 1 - span(v, 0, 0.3);
    seam.opacity *= gone;
    // The eyes leave the hole, for who had them is coming out.
    hole.visible = v < 0.4;
  };
  return { root, open, stir };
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
    for (const [i, finger] of fingers.entries()) finger.rotation.z = (i ? 1 : -1) * (v * 0.75 - 0.42);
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
  /** Whether the pointer is on the box, which wakes what is inside. */
  near: (on: boolean) => void;
  /** Moves the whole picture up and makes it smaller, to leave room underneath. */
  raise: () => void;
  stop: () => void;
}

interface Scene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Puts everything where it is at `t` seconds. */
  pose: (t: number) => void;
  /** What is heard, and at which second. */
  cues: [number, Sound][];
  /** Set where something goes on while the story waits at its start. */
  idle?: (clock: number, near: number) => void;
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
  /** While it is shut: something inside wants out. `near` is 1 with the pointer on it. */
  const idle = (clock: number, near: number) => {
    // A double knock every few seconds, and without end while the pointer is on it.
    const beat = (clock + 1.6) % mix(3.4, 1.1, near);
    const knock = Math.sin(Math.PI * span(beat, 0, 0.22)) + 0.6 * Math.sin(Math.PI * span(beat, 0.28, 0.5));
    const push = knock * mix(0.55, 0.85, near) + near * 0.25;
    const warm = 0.5 + 0.5 * Math.sin(clock * 2.2);
    // The eyes go left, right and back to the front, and blink.
    const look = Math.sin(clock * 0.9) > 0.35 ? 1 : Math.sin(clock * 0.9) < -0.35 ? -1 : 0;
    const blink = clock % 2.7 < 0.12 || knock > 0.5 ? 0.15 : 1 + near * 0.35;
    box.stir(push, mix(warm * 0.6, 1, near), look * (1 - near), blink);
    box.root.position.y = knock * mix(0.1, 0.17, near);
    box.root.rotation.z = Math.sin(clock * 38) * 0.035 * knock;
    const swell = 1 + near * 0.04;
    box.root.scale.set(swell, swell, swell);
  };
  return {
    scene,
    camera,
    idle,
    cues: [
      [0.02, "tape"],
      [0.34, "thud"],
      [1.0, "paper"],
      [1.9, "chime"],
    ],
    pose: (t) => {
      const v = span(t, 0, 1.6);
      box.open(v);
      // It crouches, then jumps as the tape goes.
      const crouch = Math.sin(Math.PI * span(t, 0, 0.3));
      const hop = Math.sin(Math.PI * span(t, 0.3, 0.75));
      box.root.scale.set(1 + crouch * 0.07, 1 - crouch * 0.1 + hop * 0.05, 1 + crouch * 0.07);
      box.root.position.y = hop * 0.3;
      box.root.rotation.set(0, -0.5, 0);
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
  [0.95, 2.05, 0.12],
  [2.75, 1.15, -0.2],
  [-2.3, -1.45, 0.22],
  [-3.2, 0.05, -0.16],
  [-2.75, 1.25, 0.3],
  [-0.95, 2.05, -0.14],
  [2.3, -1.45, -0.26],
  [3.2, 0.05, 0.18],
];

/** Where the picked drawing is held up. */
const shown = new THREE.Vector3(0, 2.3, 2.7);

/** Where the claw is at a second, and how wide it is open. */
type Key = [t: number, x: number, y: number, z: number, grip: number];

function follow(keys: Key[], t: number): Key {
  const next = keys.findIndex((k) => k[0] >= t);
  if (next === 0) return keys[0] as Key;
  if (next < 0) return keys.at(-1) as Key;
  const a = keys[next - 1] as Key;
  const b = keys[next] as Key;
  const v = ease(span(t, a[0], b[0]));
  return a.map((from, i) => mix(from, b[i] as number, v)) as Key;
}

/** How high the claw's middle is over what its tips hold. */
const REACH = 0.2;
/** The place of the picked drawing. Which example is drawn there differs. */
const PICKED = 0;
/** The examples that openform comes with, and which drawing each one is. */
export const EXAMPLES = [
  { key: "robot-arm", drawing: "arm", said: "A robot arm!", is: "The example robot arm." },
  { key: "waving-cat", drawing: "cat", said: "A waving cat!", is: "The example cat that waves." },
  { key: "desk-lamp", drawing: "lamp", said: "A desk lamp!", is: "The example lamp that looks up." },
  { key: "rocket", drawing: "rocket", said: "A rocket!", is: "The example rocket that lifts off." },
  { key: "car", drawing: "car", said: "A little car!", is: "The example car that you drive." },
  { key: "flower", drawing: "plant", said: "A plant!", is: "The example flower that opens when you press its button." },
  { key: "desk-robot", drawing: "robot", said: "A desk robot!", is: "The example robot that talks to you." },
  { key: "drawing-robot", drawing: "pen", said: "A drawing robot!", is: "The example robot that draws with a pen." },
] as const;
export type Example = (typeof EXAMPLES)[number];

/** How large a drawing lies, so that eight of them have room. */
const SIZE = 0.9;

/**
 * The four arms: which way each one reaches in from, where in the chest it takes hold,
 * and the two drawings it brings out. They set off in this order, one just after another.
 */
const ARMS: { from: number; at: [number, number]; takes: [number, number] }[] = [
  { from: 0.55, at: [0.6, -0.75], takes: [6, 7] },
  { from: Math.PI + 0.25, at: [-0.55, -0.1], takes: [4, 5] },
  // The picked one comes out last, by the arm that then shows it.
  { from: -0.25, at: [0.55, -0.1], takes: [1, PICKED] },
  { from: Math.PI - 0.55, at: [-0.6, -0.75], takes: [2, 3] },
];
const PICKER = 2;
const STAGGER = 0.22;

/** The claws' whole story: each carries two drawings out, then one shows the picked one. */
function errands() {
  /** When each drawing is taken and let go of, and by which arm. */
  const held: [number, number][] = [];
  const carrier: number[] = [];
  const done = 1.25 + STAGGER * (ARMS.length - 1) + 1.15 + 1;
  const [px, pz] = LIE[PICKED] as [number, number, number];
  const grab = done + 0.75;
  const change = grab + 1.3;
  const arms = ARMS.map(({ from, at: [bx, bz], takes }, n) => {
    /** Off the picture, back along the way it reaches from. */
    const away = (far: number): [number, number, number] => [bx + Math.cos(from) * far, 6.5, bz - Math.sin(from) * far];
    let t = 1.25 + STAGGER * n;
    const keys: Key[] = [
      [0, ...away(4), 1],
      [t - 0.25, ...away(1.5), 1],
    ];
    for (const [round, i] of takes.entries()) {
      const long = round ? 1 : 1.15;
      const [x, z] = LIE[i] as [number, number, number];
      keys.push([t + long * 0.24, bx, 0.95, bz, 1]);
      keys.push([t + long * 0.36, bx, 0.95, bz, 0]);
      // Each arm lifts to a height of its own, so that two sheets do not cut each other.
      keys.push([t + long * 0.58, (bx + x) / 2, 2.4 + n * 0.25, (bz + z) / 2, 0]);
      keys.push([t + long * 0.84, x, 0.7, z, 0]);
      keys.push([t + long * 0.92, x, 0.7, z, 1]);
      held[i] = [t + long * 0.34, t + long * 0.86];
      carrier[i] = n;
      t += long;
    }
    if (n !== PICKER) {
      keys.push([t + 0.3, x0(keys), 2.6, z0(keys), 1]);
      keys.push([t + 1, ...away(5), 1]);
      return keys;
    }
    // It waits for the others, looks them all over, and goes down on the one it wants.
    keys.push([t + 0.25, px, 1.7, pz, 1]);
    keys.push([grab - 0.05, px, REACH, pz - 0.4, 1]);
    keys.push([grab + 0.12, px, REACH, pz - 0.4, 0]);
    // Held by its top edge, up in front of the eyes.
    const top: [number, number] = [shown.y + 0.78 + REACH, shown.z - 0.67];
    keys.push([grab + 0.85, shown.x, top[0], top[1], 0]);
    keys.push([change, shown.x, top[0], top[1], 0]);
    keys.push([change + 0.2, shown.x, top[0] + 0.2, top[1], 1]);
    keys.push([change + 0.9, 3.2, 8, top[1] - 1, 1]);
    return keys;
  });
  return { arms, held, carrier, grab, change, end: change + 1.5 };
}

/** Across and towards us, where an arm last was. */
const x0 = (keys: Key[]) => (keys.at(-1) as Key)[1];
const z0 = (keys: Key[]) => (keys.at(-1) as Key)[3];

const PLAN = errands();
/** When the drawing turns into the thing, and when the story is over. */
export const CHOSEN = PLAN.change;
export const SURPRISED = PLAN.end;

/** The example in the flesh, roughly: what the picked drawing turns into. */
function makeModel(colour: Colour, which: Example["key"]) {
  const root = new THREE.Group();
  const part = (geometry: THREE.BufferGeometry, name: string, x: number, y: number, turn = 0) => {
    const mesh = new THREE.Mesh(geometry, matte(colour(name), 0.45, 0.15));
    mesh.position.set(x, y, 0);
    mesh.rotation.z = turn;
    mesh.castShadow = true;
    root.add(mesh);
    return mesh;
  };
  const pin = (r: number, deep: number) => new THREE.CylinderGeometry(r, r, deep, 20).rotateX(Math.PI / 2);
  // From the bottom up, which is the order they arrive in.
  part(new THREE.BoxGeometry(1.7, 0.4, 1.1), "--crate", 0, -0.75);
  if (which === "waving-cat") {
    part(new THREE.CylinderGeometry(0.42, 0.55, 0.75, 20), "--arm", -0.25, -0.17);
    part(new THREE.SphereGeometry(0.4, 20, 16), "--arm", -0.25, 0.55);
    for (const side of [-1, 1]) {
      part(new THREE.ConeGeometry(0.16, 0.34, 4), "--arm", -0.25 + side * 0.25, 0.94, -side * 0.35);
      part(new THREE.SphereGeometry(0.06, 8, 8), "--floor", -0.25 + side * 0.15, 0.6).position.z = 0.38;
    }
    part(new THREE.BoxGeometry(0.2, 0.75, 0.2), "--sleeve", 0.45, 0.15, -0.35).position.z = 0.35;
    part(new THREE.SphereGeometry(0.19, 16, 12), "--metal", 0.6, 0.55).position.z = 0.35;
  } else if (which === "desk-lamp") {
    part(new THREE.CylinderGeometry(0.34, 0.38, 0.12, 24), "--metal", -0.35, -0.49);
    part(new THREE.BoxGeometry(0.12, 1.25, 0.12), "--metal", -0.15, 0.1, -0.38);
    part(pin(0.12, 0.3), "--sleeve", 0.08, 0.68);
    part(new THREE.BoxGeometry(0.85, 0.12, 0.12), "--metal", 0.45, 0.85, 0.42);
    part(new THREE.ConeGeometry(0.42, 0.5, 24, 1, true), "--arm", 0.88, 0.86, 0.3);
    part(new THREE.SphereGeometry(0.14, 12, 10), "--crate", 0.95, 0.63);
  } else if (which === "rocket") {
    part(new THREE.BoxGeometry(0.16, 0.5, 0.16), "--metal", -0.3, -0.3);
    part(new THREE.CylinderGeometry(0.26, 0.26, 0.85, 24), "--metal", 0.1, 0.38);
    part(new THREE.ConeGeometry(0.26, 0.45, 24), "--arm", 0.1, 1.03);
    part(pin(0.12, 0.06), "--crate", 0.1, 0.5).position.z = 0.27;
    for (const side of [-1, 1]) part(new THREE.ConeGeometry(0.14, 0.42, 4), "--arm", 0.1 + side * 0.32, 0.08);
  } else if (which === "car") {
    part(new THREE.BoxGeometry(1.7, 0.14, 0.9), "--metal", 0.05, -0.05);
    part(new THREE.BoxGeometry(0.6, 0.26, 0.6), "--sleeve", -0.45, 0.15);
    part(new THREE.BoxGeometry(0.55, 0.14, 0.55), "--arm", 0.35, 0.09);
    part(new THREE.BoxGeometry(0.12, 0.26, 0.6), "--crate", 0.9, 0.15);
    for (const side of [-1, 1]) part(pin(0.33, 0.2), "--arm", -0.45, -0.2).position.z = side * 0.56;
    part(new THREE.SphereGeometry(0.11, 12, 10), "--metal", 0.7, -0.42);
  } else if (which === "desk-robot") {
    part(new THREE.CylinderGeometry(0.5, 0.6, 0.35, 8), "--sleeve", 0, -0.37);
    part(new THREE.BoxGeometry(0.18, 0.4, 0.18), "--metal", 0, 0);
    part(new THREE.BoxGeometry(1.05, 0.7, 0.55), "--sleeve", 0, 0.55);
    for (const side of [-1, 1])
      part(new THREE.BoxGeometry(0.18, 0.24, 0.04), "--metal", side * 0.22, 0.55).position.z = 0.29;
    part(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 8), "--floor", 0, 1.05);
    part(new THREE.SphereGeometry(0.09, 12, 10), "--floor", 0, 1.22);
  } else if (which === "drawing-robot") {
    part(new THREE.BoxGeometry(1.6, 0.14, 1.1), "--sleeve", 0, -0.48);
    part(new THREE.BoxGeometry(0.95, 0.04, 0.6), "--metal", 0.2, -0.38).position.z = 0.18;
    part(pin(0.17, 0.4), "--metal", -0.6, -0.22).position.z = -0.3;
    part(new THREE.BoxGeometry(0.8, 0.16, 0.22), "--arm", -0.25, 0.02).position.z = -0.3;
    part(pin(0.13, 0.24), "--metal", 0.1, 0.2).position.z = -0.3;
    part(new THREE.BoxGeometry(0.22, 0.16, 0.75), "--arm", 0.1, 0.38);
    part(new THREE.CylinderGeometry(0.07, 0.07, 0.6, 12), "--crate", 0.1, 0.18).position.z = 0.35;
    part(new THREE.ConeGeometry(0.07, 0.18, 12), "--floor", 0.1, -0.21, Math.PI).position.z = 0.35;
  } else if (which === "flower") {
    part(new THREE.CylinderGeometry(0.3, 0.22, 0.4, 20), "--crate", -0.45, -0.35);
    part(new THREE.ConeGeometry(0.16, 0.75, 4), "--floor", -0.5, 0.2, 0.2);
    part(new THREE.BoxGeometry(0.09, 1.1, 0.09), "--floor", 0.2, 0);
    for (let n = 0; n < 6; n++) {
      const turn = (n * Math.PI) / 3;
      part(pin(0.15, 0.08), "--arm", 0.2 + 0.26 * Math.cos(turn), 0.75 + 0.26 * Math.sin(turn));
    }
    part(pin(0.17, 0.18), "--sleeve", 0.2, 0.75);
  } else {
    part(new THREE.BoxGeometry(1.74, 0.12, 1.14), "--metal", 0, -0.49);
    part(new THREE.BoxGeometry(0.42, 0.34, 0.42), "--sleeve", -0.35, -0.26);
    part(pin(0.2, 0.5), "--metal", -0.35, -0.05);
    part(new THREE.BoxGeometry(0.26, 1.15, 0.26), "--arm", -0.12, 0.44, -0.44);
    part(pin(0.17, 0.4), "--metal", 0.13, 0.95);
    part(new THREE.BoxGeometry(0.95, 0.22, 0.22), "--arm", 0.55, 0.88, -0.14);
    part(new THREE.BoxGeometry(0.2, 0.3, 0.3), "--metal", 1.04, 0.79, -0.14);
  }
  const pieces = root.children.map((mesh) => [mesh, mesh.position.y] as const);
  /** 0 is nothing, 1 is whole. Each piece drops into place in its turn. */
  const build = (v: number) => {
    root.visible = v > 0;
    for (const [i, [mesh, y]] of pieces.entries()) {
      const own = span(v, i * 0.08, i * 0.08 + 0.36);
      mesh.visible = own > 0;
      mesh.scale.setScalar(spring(own));
      mesh.position.y = y + (1 - ease(own)) * 0.9;
    }
  };
  return { root, build };
}

/** The second box: a claw takes the drawings out one by one, picks one, and it becomes real. */
function secondBox(colour: Colour, which: Example["key"]): Scene {
  // The claws always do the same: the drawing of the example changes places with the arm's.
  const drawing = EXAMPLES.find((e) => e.key === which)?.drawing ?? "arm";
  const drawings = DOODLES.map((d) => (d === "arm" ? drawing : d === drawing ? "arm" : d));
  const scene = world(colour);
  const box = makeChest(colour);
  const claws = ARMS.map(({ from }) => {
    const claw = makeClaw(colour);
    claw.root.scale.setScalar(1.1);
    claw.root.rotation.y = from;
    return claw;
  });
  const contact = patch("black", 3.8, 0.7);
  contact.position.set(0, 0.005, -0.4);
  const model = makeModel(colour, which);
  model.root.position.copy(shown);
  scene.add(box.root, ...claws.map((c) => c.root), contact, model.root);
  const sheets = drawings.map((doodle) => {
    const map = new THREE.CanvasTexture(drawDoodle(doodle, colour));
    map.colorSpace = THREE.SRGBColorSpace;
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.31, 12, 8),
      new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 1 }),
    );
    sheet.castShadow = true;
    sheet.receiveShadow = true;
    scene.add(sheet);
    return sheet;
  });
  /** Paper that is pinched sags on both sides of the pinch. */
  const flat = (sheets[0] as (typeof sheets)[number]).geometry.attributes.position?.array.slice() as Float32Array;
  const sag = (sheet: (typeof sheets)[number], v: number) => {
    const at = sheet.geometry.attributes.position as THREE.BufferAttribute;
    if (sheet.userData.sag === v) return;
    sheet.userData.sag = v;
    for (let i = 0; i < at.count; i++) {
      const x = (flat[i * 3] as number) / 0.875;
      at.setZ(i, v * (0.16 * Math.exp(-x * x * 26) - 0.5 * x * x));
    }
    at.needsUpdate = true;
    sheet.geometry.computeVertexNormals();
  };
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
  const cues: [number, Sound][] = [
    [0.45, "thud"],
    [0.65, "clank"],
    [PLAN.grab, "paper"],
    [PLAN.change, "chime"],
  ];
  for (const [taken, dropped] of PLAN.held) cues.push([taken, "clank"], [dropped + 0.1, "paper"]);
  return {
    scene,
    camera,
    cues,
    pose: (t) => {
      // It drops in, and opens.
      const drop = span(t, 0, 0.45);
      const land = Math.sin(Math.PI * span(t, 0.45, 0.7));
      box.open(span(t, 0.6, 1.35));
      // It shakes a little each time the claw takes something.
      const tug = PLAN.held.reduce(
        (most, [taken]) => Math.max(most, Math.sin(Math.PI * span(t, taken - 0.1, taken + 0.2))),
        0,
      );
      box.root.position.set(0, (1 - drop * drop) * 6, -0.4);
      // Its work done, the box makes room for what came out of it.
      const left = 1 - ease(span(t, PLAN.change, PLAN.change + 0.7));
      box.root.scale.set(1 + land * 0.08, 1 - land * 0.12 + tug * 0.04, 1 + land * 0.08).multiplyScalar(left);
      box.root.visible = left > 0;
      box.root.rotation.set(0, -0.35, Math.sin(t * 40) * 0.035 * tug);
      contact.visible = drop === 1 && left > 0;

      for (const [n, claw] of claws.entries()) {
        const [, x, y, z, grip] = follow(PLAN.arms[n] as Key[], t);
        claw.root.position.set(x, y, z);
        claw.grip(grip);
      }

      for (const [i, sheet] of sheets.entries()) {
        const [lx, lz, turn] = LIE[i] as [number, number, number];
        const [taken, dropped] = PLAN.held[i] as [number, number];
        sheet.visible = t >= taken;
        const keys = PLAN.arms[PLAN.carrier[i] as number] as Key[];
        const [, x, y, z] = follow(keys, t);
        if (t < dropped) {
          // In the claw, and growing as it comes out of the box.
          const out = span(t, taken, taken + 0.25);
          const swing = Math.sin((t - taken) * 11) * 0.18;
          sheet.position.set(x, y - REACH, z);
          sheet.rotation.set(-Math.PI / 2 + 0.5, swing * 0.5, turn + swing);
          sheet.scale.setScalar(mix(0.45, SIZE, ease(out)));
          sag(sheet, ease(out));
          continue;
        }
        // Let go of, it slides down the last bit and lies flat.
        const fall = ease(span(t, dropped, dropped + 0.28));
        const [, , hy] = follow(keys, dropped);
        sheet.position.set(lx, mix(hy - REACH, 0.02 + i * 0.006, fall), lz);
        sheet.rotation.set(mix(-Math.PI / 2 + 0.5, -Math.PI / 2, fall), 0, turn);
        sheet.scale.setScalar(SIZE);
        sag(sheet, 1 - fall);
        if (i !== PICKED || t < PLAN.grab) continue;
        const up = ease(span(t, PLAN.grab + 0.05, PLAN.grab + 0.85));
        sheet.position.lerp(shown, up);
        // It turns over itself on the way out of the drawing, and is gone.
        const gone = ease(span(t, PLAN.change, PLAN.change + 0.3));
        sheet.rotation.set(mix(-Math.PI / 2, -0.72, up), 0, mix(turn, 0, up));
        const grown = mix(SIZE, 1.55, up);
        sheet.scale.set(grown * (1 - gone), grown * (1 - gone * 0.4), 1);
        sheet.visible = gone < 1;
      }
      model.build(span(t, PLAN.change + 0.1, PLAN.change + 1.2));
      model.root.rotation.set(0.1, mix(-2.4, -0.35, ease(span(t, PLAN.change, PLAN.end))), 0);
      model.root.scale.setScalar(1.25);
      const over = ease(span(t, 1.0, 2.4));
      const close = ease(span(t, PLAN.change, PLAN.end));
      camera.position.set(0, mix(mix(6.4, 9, over), 6.4, close), mix(mix(13.5, 10.5, over), 10, close));
      camera.lookAt(0, mix(mix(1.7, 0.4, over), 1.6, close), mix(0, 1.4, close));
    },
  };
}

/** Undefined where the computer cannot draw in 3D. */
export function makeStage(
  host: HTMLElement,
  which: "first" | "surprise",
  still: boolean,
  example: Example["key"] = "robot-arm",
): Stage | undefined {
  const colour: Colour = (name) => getComputedStyle(host).getPropertyValue(name).trim();
  let renderer: THREE.WebGLRenderer;
  try {
    // The picture rests after a few seconds. Software graphics then lose a buffer that is not
    // drawn again, and the box went blank, so the last picture is kept.
    renderer = new THREE.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true });
  } catch {
    return;
  }
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.style.cssText = "display:block;width:100%;height:100%";
  host.append(renderer.domElement);
  const { scene, camera, pose, cues, idle } = which === "first" ? firstBox(colour) : secondBox(colour, example);
  const composer = new EffectComposer(renderer);
  const cell = Math.round(CELL * window.devicePixelRatio);
  const characters = ascii(cell);
  // One drawn pixel for each character, with the edges picked out.
  const pixels = new RenderPixelatedPass(cell, scene, camera, { normalEdgeStrength: 0.25, depthEdgeStrength: 0.35 });
  composer.addPass(pixels);
  composer.addPass(new OutputPass());
  composer.addPass(characters);

  let t = 0;
  let end = 0;
  let then: (() => void) | undefined;
  let last: number | undefined;
  let frame = 0;
  let warm = false;
  /** How far the picture has been moved up, 0 to 1, and whether it should be. */
  let high = 0;
  let want = 0;
  /** The life of the shut box: its own clock, and how close the pointer is, 0 to 1. */
  let clock = 0;
  let close = 0;
  let hovered = false;
  // Its life rests after a few seconds unless the pointer is on it: without a graphics
  // chip, drawing for ever takes whole processors.
  const waiting = () => !still && idle !== undefined && end === 0 && (clock < 8 || hovered || close > 0);
  const lens = () => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    camera.aspect = w / h;
    // A narrow window keeps the whole width of the scene in view, a low one its height.
    const fit = Math.min(1, camera.aspect / (which === "first" ? 1.1 : 1.35));
    const move = ease(high);
    // The first start's list is tall: its box ends up smaller and higher, clear of the heading.
    camera.zoom = fit * mix(1, which === "first" ? 0.5 : 0.62, move);
    // The box sits a little above the middle, over its button, and near the top once raised.
    camera.setViewOffset(w, h, 0, h * mix(which === "first" ? 0.07 : 0, which === "first" ? 0.33 : 0.29, move), w, h);
    camera.updateProjectionMatrix();
  };
  const draw = () => {
    pose(t);
    if (waiting()) idle?.(clock, ease(close));
    lens();
    composer.render();
  };
  const tick = (now: number) => {
    // A slow or hidden moment does not jump the story ahead.
    const passed = Math.min(0.1, (now - (last ?? now)) / 1000);
    // Waiting needs no more than thirty pictures a second.
    if (waiting() && last !== undefined && passed < 0.031) {
      frame = requestAnimationFrame(tick);
      return;
    }
    clock += passed;
    close = clamp(close + (hovered ? passed : -passed) / 0.25);
    for (const [at, sound] of cues) if (t < at && at <= Math.min(end, t + passed)) play(sound);
    t = Math.min(end, t + passed);
    high = Math.min(want, high + passed / 0.8);
    last = now;
    draw();
    const done = t >= end ? then : undefined;
    if (done) then = undefined;
    if (t < end || high < want || waiting()) frame = requestAnimationFrame(tick);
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
    renderer.getDrawingBufferSize(characters.uniforms.size?.value);
    // Everything is drawn once before the story begins: a shader made when its thing
    // first shows halts the picture for as long as that takes.
    if (!warm) {
      warm = true;
      const hidden: THREE.Object3D[] = [];
      scene.traverse((o) => {
        if (!o.visible) hidden.push(o);
        o.visible = true;
      });
      composer.render();
      for (const o of hidden) o.visible = false;
    }
    draw();
  });
  size.observe(host);
  // A lost context comes back empty, and a resting picture is not drawn again by itself.
  renderer.domElement.addEventListener("webglcontextrestored", draw);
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
    near: (on) => {
      hovered = on;
      if (on && !frame && waiting()) frame = requestAnimationFrame(tick);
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
      characters.uniforms.glyphs?.value.dispose();
      characters.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
