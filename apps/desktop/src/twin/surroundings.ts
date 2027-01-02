// The places that a simulated camera sees around the product, drawn from plain
// forms: y is up, millimetres, and the product stands at the origin.

import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  SphereGeometry,
} from "three";
import type { SceneName } from "./camera";

type At = readonly [number, number, number];

export function surroundings(name: SceneName): { group: Group; sky: Color } {
  const group = new Group();
  const add = (form: BufferGeometry, colour: number, [x, y, z]: At) => {
    const mesh = new Mesh(form, new MeshLambertMaterial({ color: colour }));
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  /** A box by its size and the middle of its underside. */
  const box = (w: number, h: number, d: number, colour: number, [x, y, z]: At) =>
    add(new BoxGeometry(w, h, d), colour, [x, y + h / 2, z]);
  const post = (r: number, h: number, colour: number, [x, y, z]: At, top = r) =>
    add(new CylinderGeometry(top, r, h, 24), colour, [x, y + h / 2, z]);
  const ball = (r: number, colour: number, at: At) => add(new SphereGeometry(r, 24, 16), colour, at);
  /** A table top at the product's feet, with legs to the floor. */
  const table = (w: number, d: number, high: number, colour: number) => {
    box(w, 40, d, colour, [0, -40, 0]);
    for (const x of [-1, 1])
      for (const z of [-1, 1]) post(30, high - 40, 0x33343a, [x * (w / 2 - 60), -high, z * (d / 2 - 60)]);
  };
  /** A floor and four walls. */
  const room = (floor: number, wall: number, y: number) => {
    box(5000, 20, 5000, floor, [0, y - 20, 0]);
    for (const side of [-1, 1]) {
      box(5000, 2600, 40, wall, [0, y, side * 2500]);
      box(40, 2600, 5000, wall, [side * 2500, y, 0]);
    }
  };
  const window = (x: number, z: number, y: number) => {
    box(1300, 1000, 20, 0xf4f1ea, [x, y, z]);
    box(1200, 900, 30, 0x8fc3ea, [x, y + 50, z]);
    box(40, 900, 40, 0xf4f1ea, [x, y + 50, z]);
    ball(90, 0xffd76a, [x + 320, y + 720, z]);
  };
  const plant = (at: At, s: number) => {
    post(45 * s, 90 * s, 0xb5603c, at, 60 * s);
    ball(85 * s, 0x4f8a4a, [at[0], at[1] + 160 * s, at[2]]);
  };

  if (name === "office") {
    table(1600, 900, 750, 0x9a7650);
    room(0x6f6a64, 0xd9d2c3, -750);
    window(500, 2470, 100);
    // A screen and its keyboard on one side, and what else lies on a desk around.
    box(560, 330, 25, 0x1c1c1f, [0, 120, 380]);
    box(530, 300, 30, 0x4d8dff, [0, 135, 378]);
    box(70, 130, 40, 0x33343a, [0, 0, 390]);
    box(420, 18, 140, 0x2b2c30, [0, 0, 260]);
    post(42, 95, 0x3d6fd1, [-280, 0, 90]);
    plant([340, 0, 110], 1);
    post(70, 15, 0x33343a, [-460, 0, -160]);
    post(10, 380, 0x33343a, [-460, 0, -160]);
    post(90, 100, 0xffd27a, [-460, 360, -160], 40);
    box(210, 30, 290, 0xc0504d, [320, 0, -200]);
    box(190, 25, 270, 0xe8c15a, [330, 30, -190]);
    // The door, a shelf of folders and a picture on the walls.
    box(900, 2100, 40, 0x6f8f7a, [-1100, -750, -2460]);
    ball(35, 0xe8c15a, [-800, 300, -2420]);
    box(40, 30, 1400, 0x6b4f35, [-2460, 500, 0]);
    for (const [n, colour] of [0x7a5fa0, 0x3d6fd1, 0xc0504d, 0x4f8a4a, 0xe8c15a].entries())
      box(220, 320, 90, colour, [-2360, 530, -400 + n * 120]);
    box(30, 600, 900, 0x3b3b40, [2465, 200, -200]);
    box(40, 520, 820, 0xe9a07a, [2455, 240, -200]);
    return { group, sky: new Color(0xd9d2c3) };
  }
  if (name === "workshop") {
    table(2000, 900, 900, 0xb08a5a);
    room(0x77736d, 0xbfc3c4, -900);
    // A board of tools behind the bench.
    box(1600, 800, 30, 0xc9a877, [0, 100, 520]);
    for (const [n, colour] of [0xc0504d, 0x3d6fd1, 0xe8c15a, 0x33343a, 0x4f8a4a, 0xc0504d].entries()) {
      box(40, 260, 30, colour, [-600 + n * 240, 450, 490]);
      box(120, 70, 35, 0x8a8f96, [-600 + n * 240, 700 - (n % 2) * 80, 488]);
    }
    box(360, 180, 200, 0xc0504d, [-520, 0, 120]);
    box(380, 40, 220, 0x8f2f2c, [-520, 180, 120]);
    post(60, 140, 0x8a8f96, [430, 0, 100]);
    box(160, 90, 160, 0x2b2c30, [520, 0, -200]);
    ball(45, 0xe8861a, [260, 45, 240]);
    window(-600, -2470, 0);
    for (const y of [-200, 300, 800]) {
      box(60, 30, 1800, 0x6b4f35, [-2450, y, 0]);
      for (const z of [-600, 0, 600]) box(300, 260, 400, 0x5d7896, [-2300, y + 30, z]);
    }
    return { group, sky: new Color(0xbfc3c4) };
  }
  if (name === "home") {
    table(1100, 700, 450, 0x8a6a48);
    room(0xa5825c, 0xe6ddd0, -450);
    box(2200, 10, 1600, 0x9c4f45, [0, -450, 300]);
    window(-700, -2470, 300);
    // A sofa ahead, shelves to one side, a television to the other.
    box(2000, 420, 800, 0x5d7896, [0, -450, 1500]);
    box(2000, 500, 220, 0x4c6580, [0, -30, 1790]);
    for (const x of [-1000, 1000]) box(220, 620, 800, 0x4c6580, [x, -450, 1500]);
    for (const x of [-500, 500]) box(420, 300, 140, 0xe8c15a, [x, -30, 1620]);
    box(400, 1800, 900, 0x6b4f35, [-2250, -450, -300]);
    for (const [n, colour] of [0xc0504d, 0x3d6fd1, 0x4f8a4a, 0xe8c15a, 0x7a5fa0].entries())
      box(60, 260, 70, colour, [-2040, 350, -600 + n * 100]);
    box(60, 750, 1300, 0x1c1c1f, [2400, 100, 0]);
    box(450, 420, 1600, 0x33343a, [2250, -450, 0]);
    plant([1600, -450, -1600], 4);
    post(42, 95, 0xf4f1ea, [260, 0, 120]);
    box(300, 20, 210, 0x7a5fa0, [-300, 0, 100]);
    return { group, sky: new Color(0xe6ddd0) };
  }
  // Out of doors: grass, a path, a house, trees and a fence, under the sky.
  box(20_000, 20, 20_000, 0x6d9c4f, [0, -20, 0]);
  box(900, 4, 20_000, 0xbdb3a3, [0, -3, 0]);
  box(2400, 1500, 1600, 0xd8b48c, [-2600, 0, 2600]);
  post(1700, 900, 0x9c4f45, [-2600, 1500, 2600], 0);
  box(500, 900, 30, 0x6f8f7a, [-2300, 0, 1785]);
  for (const [x, z] of [
    [1800, 1700],
    [2600, -900],
    [-1900, -2200],
    [500, -3400],
  ] as const) {
    post(120, 900, 0x6b4f35, [x, 0, z]);
    ball(600, 0x3f7a3d, [x, 1300, z]);
  }
  for (let x = -3000; x <= 3000; x += 250) box(80, 600, 40, 0xf4f1ea, [x, 0, -1800]);
  box(6080, 60, 30, 0xf4f1ea, [0, 380, -1800]);
  ball(400, 0xffd76a, [3500, 4200, 5000]);
  ball(60, 0xc0504d, [300, 60, 380]);
  return { group, sky: new Color(0x9ecdf0) };
}
