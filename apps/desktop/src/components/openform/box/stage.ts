// The boxes of the opening: real shapes with light and shadow, drawn in large pixels.
// One timeline in seconds moves them, so a skip or reduced motion only has to set the time.

import * as THREE from "three";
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
  return made;
}

/** Cardboard: its colour, with fibres and the faint ridges of the flutes. */
function card(colour: Colour, mark?: string) {
  return texture(256, 192, (at) => {
    at.fillStyle = colour("--cardboard");
    at.fillRect(0, 0, 256, 192);
    for (let x = 0; x < 256; x += 16) {
      at.fillStyle = colour("--cardboard-light");
      at.globalAlpha = 0.16;
      at.fillRect(x, 0, 6, 192);
    }
    let n = 3;
    const roll = () => {
      n = (n * 16807) % 2147483647;
      return n / 2147483647;
    };
    for (let i = 0; i < 900; i++) {
      at.fillStyle = colour(roll() < 0.5 ? "--cardboard-dark" : "--cardboard-light");
      at.globalAlpha = 0.5;
      at.fillRect(roll() * 256, roll() * 192, 2 + roll() * 7, 2);
    }
    at.globalAlpha = 0.55;
    at.strokeStyle = colour("--cardboard-dark");
    at.lineWidth = 8;
    at.strokeRect(0, 0, 256, 192);
    at.globalAlpha = 1;
    if (mark) {
      at.fillStyle = colour("--ink");
      at.textAlign = "center";
      at.textBaseline = "middle";
      at.font = mark.length > 1 ? "600 42px 'Geist Variable', sans-serif" : "700 120px 'Geist Variable', sans-serif";
      at.fillText(mark, 128, 100);
    }
  });
}

function makeBox(colour: Colour, mark: string) {
  const root = new THREE.Group();
  const plain = new THREE.MeshStandardMaterial({ map: card(colour), roughness: 0.95 });
  const printed = new THREE.MeshStandardMaterial({ map: card(colour, mark), roughness: 0.95 });
  const inside = new THREE.MeshStandardMaterial({ color: colour("--cardboard-dark"), roughness: 1 });
  const slab = (w: number, h: number, d: number, face: THREE.Material | THREE.Material[]) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), face);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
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

  const tape = slab(
    WIDE + 0.08,
    0.02,
    0.34,
    new THREE.MeshStandardMaterial({ color: colour("--tape"), roughness: 0.35 }),
  );
  tape.position.set(0, TALL + 0.09, 0);
  root.add(tape);

  const glow = new THREE.PointLight(colour("--glow"), 0, 6, 1.5);
  glow.position.set(0, TALL * 0.6, 0);
  root.add(glow);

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

/** A cartoon hand in a sleeve, fingers down. */
function makeHand(colour: Colour) {
  const root = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: colour("--skin"), roughness: 0.8 });
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z = 0, turn = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.z = turn;
    mesh.castShadow = true;
    root.add(mesh);
  };
  add(new THREE.SphereGeometry(0.34, 16, 12).scale(1, 1.05, 0.6), skin, 0, 0.42);
  for (const [i, x] of [-0.24, -0.08, 0.08, 0.24].entries())
    add(new THREE.CapsuleGeometry(0.075, i === 0 || i === 3 ? 0.3 : 0.4, 4, 10), skin, x, 0.02, 0, x * 0.25);
  add(new THREE.CapsuleGeometry(0.09, 0.28, 4, 10), skin, -0.38, 0.28, 0.06, -0.8);
  const sleeve = new THREE.MeshStandardMaterial({ color: colour("--sleeve"), roughness: 0.9 });
  add(
    new THREE.CylinderGeometry(0.3, 0.26, 0.16, 18),
    new THREE.MeshStandardMaterial({ color: colour("--paper") }),
    0,
    0.8,
  );
  add(new THREE.CylinderGeometry(0.4, 0.3, 2.6, 18), sleeve, 0, 2.15);
  return root;
}

export interface Stage {
  /** Plays up to `to` seconds, and calls `done` once when it is there. */
  play: (to: number, done?: () => void) => void;
  stop: () => void;
}

interface Scene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Puts everything where it is at `t` seconds. */
  pose: (t: number) => void;
}

function lit(): Scene["scene"] {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight("white", "slategray", 1.5));
  const sun = new THREE.DirectionalLight("white", 2.2);
  sun.position.set(-3, 7, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.32 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  return scene;
}

/** The first box: it breathes while shut, and opens over 1.6 seconds. */
function firstBox(colour: Colour): Scene {
  const scene = lit();
  const box = makeBox(colour, "openform");
  scene.add(box.root);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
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
      box.root.position.y = hop * 0.35;
      box.root.rotation.y = -0.5 + 0.2 * ease(v);
      camera.position.set(0, mix(3.9, 4.8, ease(v)), mix(6, 6.9, ease(v)));
      camera.lookAt(0, mix(0.8, 1.15, ease(v)), 0);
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
const shown = new THREE.Vector3(0, 3.1, 2.5);

/** The second box: a hand rummages in it, the drawings come out, and one is picked. */
function secondBox(colour: Colour): Scene {
  const scene = lit();
  const box = makeBox(colour, "?");
  const hand = makeHand(colour);
  hand.scale.setScalar(1.3);
  scene.add(box.root, hand);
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
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 60);
  return {
    scene,
    camera,
    pose: (t) => {
      // It drops in, and opens.
      const drop = span(t, 0, 0.45);
      const land = Math.sin(Math.PI * span(t, 0.45, 0.7));
      box.open(span(t, 0.55, 1.35));
      const rummage = span(t, 1.9, 2.0) * (1 - span(t, 2.75, 2.85));
      box.root.position.set(0, (1 - drop * drop) * 6, -0.4);
      box.root.scale.set(1 + land * 0.08, 1 - land * 0.12, 1 + land * 0.08);
      box.root.rotation.set(0, -0.35, Math.sin(t * 34) * 0.05 * rummage);

      // The hand: in, about, out with a flick, away, and back to point.
      const down = ease(span(t, 1.3, 1.9));
      const out = ease(span(t, 2.8, 3.1));
      const away = ease(span(t, 3.3, 3.8));
      const point = ease(span(t, 4.5, 5.0)) * (1 - ease(span(t, 5.55, 6.0)));
      const [px, pz] = LIE[0] as [number, number, number];
      let x = mix(2.6, 0, down) + Math.sin(t * 13) * 0.22 * rummage;
      let y = mix(5.5, 0.55, down) + out * 2.6 + away * 3;
      let z = -0.4 + Math.cos(t * 11) * 0.15 * rummage;
      if (t > 4) {
        const tap = Math.sin(Math.PI * span(t, 5.05, 5.45));
        x = mix(3.4, px + 0.25, point);
        y = mix(5.5, 0.75 - tap * 0.45, point);
        z = mix(1, pz, point);
      }
      hand.position.set(x, y, z);
      hand.rotation.set(0, 0, mix(-0.55, -0.12, down) + out * 0.5 * (1 - away) + point * -0.25);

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
          sheet.scale.multiplyScalar(1 + up * 0.7);
        }
      }
      const over = ease(span(t, 2.8, 4.2));
      camera.position.set(0, mix(4.4, 7, over), mix(6.8, 5.6, over));
      camera.lookAt(0, mix(1.1, 0.2, over), mix(0, 0.2, over));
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
  const draw = () => {
    pose(t);
    composer.render();
  };
  const tick = (now: number) => {
    // A slow or hidden moment does not jump the story ahead.
    t = Math.min(end, t + Math.min(0.05, (now - (last ?? now)) / 1000));
    last = now;
    draw();
    if (t < end) frame = requestAnimationFrame(tick);
    else {
      last = undefined;
      frame = 0;
      then?.();
    }
  };
  const size = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    // A narrow window keeps the whole width of the scene in view.
    camera.zoom = Math.min(1, camera.aspect / (which === "first" ? 0.9 : 1.35));
    camera.updateProjectionMatrix();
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
