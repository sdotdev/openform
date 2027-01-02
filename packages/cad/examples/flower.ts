// The flower of "Surprise me": a servo's gear lifts a toothed post, and the post turns
// the gear at the foot of each of four petals. The light stands beside the post. z is up.
// Sizes are in mm.

import type { Definition } from "../tests/make-examples.test.ts";
import { along, drawing, gear, rack } from "./gears.ts";

const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// The petals' hinges are this far from the middle, and this high.
const OUT = 30;
const HIGH = 80;
// Each gear has 16 teeth of module 2, 16 mm to its pitch circle, so that the post goes
// this far for each degree that the drive gear and the petals turn.
const MODULE = 2;
const PITCH = 16;
const MM_PER_DEGREE = (PITCH * Math.PI) / 180;
const TRAVEL = 65 * MM_PER_DEGREE;
// The drive gear's axle, under the head.
const DRIVE: [number, number] = [-PITCH, 32];

// Each petal stands on the side that (x, y) points to, hinged along the tangent there.
const sides: [x: number, y: number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

// A box given by its distance out from the middle and across from a side's middle line.
const box = ([x, y]: [number, number], [t0, t1]: number[], [w0, w1]: number[], [z0, z1]: number[]) => {
  const at = (t: number, w: number) => [x * t - y * w, y * t + x * w];
  const [a, b] = [at(t0!, w0!), at(t1!, w1!)];
  return `cad.makeBox([${Math.min(a[0]!, b[0]!)}, ${Math.min(a[1]!, b[1]!)}, ${z0}], [${Math.max(a[0]!, b[0]!)}, ${Math.max(a[1]!, b[1]!)}, ${z1}])`;
};
// A round pin along a side's tangent, from w0 to w1 across, at the hinge.
const pin = ([x, y]: [number, number], r: number, w0: number, w1: number) =>
  `cad.makeCylinder(${r}, ${w1 - w0}, [${x * OUT - y * w0}, ${y * OUT + x * w0}, ${HIGH}], [${-y}, ${x}, 0])`;

// A drawing in the upright plane through a side's middle line: points are [out, up].
const upright = ([x, y]: [number, number], points: [number, number][], half: number) =>
  `${drawing(points.map(([t, z]) => [x ? t * x : t * y, z]))}.sketchOnPlane("${x ? "XZ" : "YZ"}", ${-half}).extrude(${2 * half})`;

// The petal's gear has its teeth towards the middle, where the post is, and below, which
// come round to it as the petal opens.
const sector = gear(MODULE, 16, [157.5, 180, 202.5, 225, 247.5, 270]).map(([t, z]): [number, number] => [
  t + OUT,
  z + HIGH,
]);

const petal = (
  side: [number, number],
) => `// One petal: its blade, the axle that it hinges on and the gear that turns it. All sizes
// are in mm.
function main(cad) {
  const shape = ${upright(side, sector, 3)}
    .fuse(${pin(side, 1.9, -13, 13)})
    .fuse(${box(side, [OUT - 1, OUT + 1], [-7, 7], [HIGH, HIGH + 16])})
    .fuse(${box(side, [OUT - 1, OUT + 1], [-18, 18], [HIGH + 14, HIGH + 44])})
    .fuse(${box(side, [OUT - 1, OUT + 1], [-11, 11], [HIGH + 44, HIGH + 54])});
  return [{ shape, name: "Petal", colour: "#e8578c" }];
}
`;

// The two lugs that hold each petal's axle. Each hole is open upwards through a slot a little
// narrower than the axle, which is pressed down into it until it snaps in.
const lugs = sides
  .flatMap((side) =>
    [-1, 1].map(
      (s) =>
        `  head = head.fuse(${box(side, [OUT - 3, OUT + 3], [s * 9.2, s * 12.4], [55, HIGH + 4])}.cut(${pin(side, 2.2, s > 0 ? 8 : -14, s > 0 ? 14 : -8)}).cut(${box(side, [OUT - 1.6, OUT + 1.6], s > 0 ? [8, 14] : [-14, -8], [HIGH, HIGH + 5])}));`,
    ),
  )
  .join("\n");

// Where the teeth of the post's four faces and of the rod under it are.
const faceTeeth = along(MODULE, HIGH, 56.2, 88);
// From the head's top, where it rests, up.
const face = rack(MODULE, faceTeeth, 56.2, 88, 3).map(([x, z]): [number, number] => [OUT - PITCH - x, z]);
const faces = sides.map((side) => `.fuse(${upright(side, face, 3)})`).join("\n    ");
const rod = rack(MODULE, along(MODULE, DRIVE[1], 11, 59), 11, 59, 6);

const post = `// The post that slides: teeth on four sides for the petals' gears, and a rack down
// through the head for the drive gear. All sizes are in mm.
function main(cad) {
  const sleeve = cad
    .makeBox([-11.5, -11.5, 56.2], [11.5, 11.5, 88])
    ${faces}
    .cut(cad.makeBox([-8, -8, 59], [8, 8, 88]));
  const rod = ${drawing(rod)}.sketchOnPlane("XZ", -4).extrude(8);
  return [{ shape: sleeve.fuse(rod), name: "Post", colour: "#d9a12b" }];
}
`;

const drive = `// The gear on the servo's shaft, which lifts the post. All sizes are in mm.
function main(cad) {
  const disc = ${drawing(gear(MODULE, 16).map(([x, z]) => [x + DRIVE[0], z + DRIVE[1]]))}.sketchOnPlane("XZ", -3).extrude(8);
  // The end of the servo's shaft, which the gear is pressed onto.
  const bore = cad.makeCylinder(2.5, 2, [${DRIVE[0]}, -5, ${DRIVE[1]}], [0, 1, 0]);
  return [{ shape: disc.cut(bore), name: "Gear", colour: "#d9a12b" }];
}
`;

export const flower: Definition = {
  key: "flower",
  name: "Flower",
  tagline: "Opens its petals and glows",
  summary:
    "A flower with four petals and a light in the middle. Press its button and an Arduino Uno opens the petals with one servo: its gear lifts a toothed post, and the post turns a gear at the foot of each petal.",
  brand: { tagline: "Blooms when asked", shape: "circle", letters: "FL", ink: "#8a1f52", paper: "#fdf1f5" },
  brief: `# Flower

A flower that blooms. Press the button and its four petals open and the light in the middle comes on. Press it again and it closes. One servo turns a gear that lifts the post in the middle, and the teeth on the four sides of the post turn the gear at the foot of each petal.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Ask for a change, such as more petals or a slower bloom.

## How you work it

- **The button:** press it to open the flower, press again to close it.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servo.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, power the Uno from a USB charger, then press the bloom button.",
  // The stem and the head are parts of their own, each printed flat, so that nothing tall
  // stands on the wide base and the head needs no supports.
  chassis: {
    name: "Base",
    code: `// The base, with the block of the servo and the socket that the stem is pushed into.
// All sizes are in mm, z is up.
function main(cad) {
  const plate = cad.makeBox([-72, -80, 0], [92, 70, 4]);
  const block = cad.makeBox([-37, -30, 4], [-7, -10, 25.8]);
  const boss = cad.makeBox([4, -10.5, 4], [17.5, 10.5, 10]);
  // 0.2 mm wider than the stem on each side.
  const slot = cad.makeBox([6.1, -8.2, 1], [15.2, 8.2, 10]);
  return [{ shape: plate.fuse(block).fuse(boss).cut(slot), name: "Base", colour: "#a5552f" }];
}
`,
  },
  custom: [
    {
      id: "stem",
      name: "Stem",
      code: `// The stem that guides the post. Its ends are tabs, for the slots of the base and the
// head. Print it lying on its side. All sizes are in mm, z is up.
function main(cad) {
  return [{ shape: cad.makeBox([6.3, -8, 1], [15, 8, 56]), name: "Stem", colour: "#3f8a45" }];
}
`,
    },
    {
      id: "head",
      name: "Head",
      code: `// The head, with the lugs that hold the petals' axles and the slot that the top of the
// stem fits. All sizes are in mm, z is up.
function main(cad) {
  let head = cad
    .makeCylinder(37, 4, [0, 0, 52])
    .cut(cad.makeBox([-3, -4.3, 52], [6.3, 4.3, 56]))
    .cut(cad.makeBox([6.1, -8.2, 52], [15.2, 8.2, 56]));
${lugs}
  return [{ shape: head, name: "Head", colour: "#3f8a45" }];
}
`,
    },
    { id: "drive-gear", name: "Drive gear", code: drive },
    { id: "post", name: "Post", code: post },
    ...sides.map((side, i) => ({ id: `petal-${i + 1}`, name: `Petal ${i + 1}`, code: petal(side) })),
  ],
  on: {
    head: "stem",
    light: "head",
    post: "stem",
    ...Object.fromEntries(sides.map((_, i) => [`petal-${i + 1}`, "head"])),
  },
  fit: {
    stem: "Push the stem upright into the slot of the base until it stops. A drop of glue keeps it there.",
    head: "Push the head down onto the top of the stem until the two are level.",
  },
  print: {
    // The stem carries the head and guides the post.
    stem: { walls: 4, infill: 0.4 },
    "drive-gear": { infill: 0.4 },
    post: { infill: 0.15 },
    ...Object.fromEntries(sides.map((_, i) => [`petal-${i + 1}`, { walls: 2, infill: 0.1 }])),
  },
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [22, -68, 4]],
    ["bloom-servo", "servo-sg90", "Petal servo", [DRIVE[0], -32.5, DRIVE[1]], SHAFT_ALONG_Y],
    ["light", "led-white-5mm", "Light", [15.5, 15.5, 78]],
    ["resistor", "resistor", "Resistor", [20, 24, 4]],
    ["battery", "battery-4aa-nimh", "Batteries for the servo", [-36, 34, 4]],
    ["button", "push-button", "Bloom button", [55, 30, 7.5]],
  ],
  turns: [
    {
      id: "bloom",
      name: "Drive gear",
      motor: "bloom-servo",
      child: "drive-gear",
      about: [DRIVE[0], 0, DRIVE[1]],
      // So that the side that meets the rack moves up.
      axis: [0, -1, 0],
      range: [0, 65],
    },
    {
      id: "rise",
      name: "Post",
      follows: ["bloom", MM_PER_DEGREE],
      slides: true,
      child: "post",
      about: [0, 0, 0],
      axis: [0, 0, 1],
      range: [0, TRAVEL],
    },
    ...sides.map(([x, y], i) => ({
      id: `petal-${i + 1}-turn`,
      name: `Petal ${i + 1}`,
      follows: ["rise", 1 / MM_PER_DEGREE] as [string, number],
      child: `petal-${i + 1}`,
      about: [x * OUT, y * OUT, HIGH] as [number, number, number],
      axis: [-y, x, 0] as [number, number, number],
      range: [0, 65] as [number, number],
    })),
  ],
  // The post goes in last of all: its teeth turn the petals and the drive gear as it slides down.
  last: {
    post: "Slide the post down through the middle of the head. As it goes, its teeth turn the petals and the drive gear with it.",
  },
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "bloom-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
  },
  wires: [
    ["bloom-servo.power", "battery.plus", "red"],
    ["bloom-servo.ground", "battery.minus", "black"],
    ["battery.minus", "board.gnd-1", "black"],
    ["board.d9", "bloom-servo.signal", "orange"],
    ["board.d6", "resistor.a", "yellow"],
    ["resistor.b", "light.plus", "white"],
    ["light.minus", "board.gnd-2", "black"],
    ["board.d2", "button.a1", "green"],
    ["button.b1", "board.gnd-3", "black"],
  ],
  sketch: `// Press the button to open or close the flower. The servo lifts the post, whose teeth
// turn all four petals. The light in the middle shows while it is open.
#include <Servo.h>

const int BUTTON = 2, LIGHT = 6, BLOOM = 9;
const int OPEN = 65;

Servo bloom;
bool open = false;
bool wasDown = false;
int angle = 0;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LIGHT, OUTPUT);
  Serial.begin(9600);
  bloom.write(angle);
  bloom.attach(BLOOM, 500, 2400);
}

void loop() {
  bool down = digitalRead(BUTTON) == LOW;
  bool was = open;
  if (down && !wasDown) open = !open;
  wasDown = down;
  // The app on the computer sends 1 to open and 0 to close.
  int command = Serial.read();
  if (command == '1') open = true;
  if (command == '0') open = false;
  if (open != was) Serial.println(open ? F("Opening") : F("Closing"));
  // A degree at a time, so the petals move gently.
  int want = open ? OPEN : 0;
  if (angle < want) angle++;
  if (angle > want) angle--;
  bloom.write(angle);
  analogWrite(LIGHT, map(angle, 0, OPEN, 0, 255));
  delay(25);
}
`,
  run: { name: "Press the button and watch it bloom", press: "button", seconds: 4 },
  app: [
    ["Open", "1"],
    ["Close", "0"],
  ],
};
