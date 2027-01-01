// The lucky cat that waves in shop windows: a white cat sitting on a red stand, a gold
// coin under one paw, and the other paw raised and beckoning on a servo's shaft. The
// electronics are inside the stand. z is up, the cat looks towards x. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";

// A servo's shaft, which its shape has along z, turned to point along y.
const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// The shoulder that the raised paw turns about.
const SHOULDER = [0, 52, 92];

export const cat: Definition = {
  key: "waving-cat",
  name: "Waving cat",
  tagline: "Beckons good luck your way",
  summary:
    "A lucky cat like the ones in shop windows: white with a red collar and a gold bell and coin, its left paw raised. An Arduino Uno makes the paw beckon with a servo, and a red light blinks with it.",
  brand: { tagline: "Come in, come in", shape: "circle", letters: "CT", ink: "#8c1c22", paper: "#fdf3e1" },
  brief: `# Waving cat

A lucky cat, the kind that waves in shop windows. It sits on a red stand with a gold coin, and beckons with its raised left paw. The button on the stand stops it and sets it going again.

1. Open **Model**. The cat starts waving by itself on a simulated Uno.
2. Ask for a change, such as a new colour or a slower wave.

## How you work it

- **The button:** press it to stop the paw, press again to wave.
- **In openform:** the **Wave** and **Stop** buttons over the model work the simulated cat.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servo. All of it sits inside the stand, which is open at the back.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, then power the Uno from a USB charger. The cat waves.",
  chassis: {
    name: "Stand",
    code: `// The stand, hollow and open at the back for the electronics. All sizes are in mm, z is
// up, the cat looks towards x.
function main(cad) {
  const stand = cad.makeBox([-75, -68, 0], [68, 68, 36]).cut(cad.makeBox([-75, -63, 4], [63, 63, 32]));
  return [{ shape: stand, name: "Stand", colour: "#a81e28" }];
}
`,
  },
  // One part for each colour, which is how a figure like this is printed and glued.
  custom: [
    {
      id: "cat",
      name: "Cat",
      code: `// The sitting cat, which is glued on the stand. All sizes are in mm.
function main(cad) {
  const ball = (r, x, y, z) => cad.makeSphere(r).translate([x, y, z]);
  // Wide at the haunches and narrow at the neck.
  const body = cad
    .draw([0, 36]).lineTo([36, 36]).lineTo([40, 50]).lineTo([37, 72]).lineTo([28, 94]).lineTo([20, 106]).lineTo([0, 106])
    .close()
    .sketchOnPlane("XZ")
    .revolve([0, 0, 1]);
  const feet = ball(13, 32, 20, 49).fuse(ball(13, 32, -20, 49));
  const ear = (side) =>
    cad
      .draw([side * 8, 150]).lineTo([side * 33, 140]).lineTo([side * 29, 176]).close()
      .sketchOnPlane("YZ", -6)
      .extrude(12);
  // The shoulder, and in it the pocket that the paw's servo is pushed into.
  const shoulder = cad.makeCylinder(11, 24, [0, 19, 92], [0, 1, 0]).fuse(cad.makeBox([-24, 19, 82], [14, 43, 102]));
  const pocket = cad.makeBox([-21.4, 16.3, 85.6], [11, 43.5, 98.4]);
  // The other arm, with its paw on the coin.
  const arm = cad.makeCylinder(9, 26, [24, -24, 88], [12, 0, -14]).fuse(ball(11, 36, -24, 74));
  const shape = body.fuse(feet).fuse(ball(34, 0, 0, 130)).fuse(ear(1)).fuse(ear(-1)).fuse(shoulder).fuse(arm).cut(pocket);
  return [{ shape, name: "Cat", colour: "#f4f1e8" }];
}
`,
    },
    {
      id: "red",
      name: "Collar and coin writing",
      code: `// The red collar and the writing down the coin. All sizes are in mm.
function main(cad) {
  const collar = cad.makeCylinder(26, 7, [0, 0, 96]);
  const line = (y0, y1, z0, z1) => cad.makeBox([42, y0, z0], [43, y1, z1]);
  // Three signs one above the other, as on the gold coin that such a cat holds.
  const strokes = [
    line(-11, -1, 83, 84.5), line(-13, 1, 79, 80.5), line(-7, -5.5, 72, 83),
    line(-13, 1, 69, 70.5), line(-9, -7.5, 60, 69), line(-9, -2, 65, 66.5), line(-3.5, -2, 60, 66.5),
    line(-13, 1, 55.5, 57), line(-11, -9.5, 46, 54), line(-2.5, -1, 46, 54), line(-11, -1, 52.5, 54), line(-7, -5.5, 46, 57),
  ];
  const mark = strokes.slice(1).reduce((all, one) => all.fuse(one), strokes[0]);
  return [
    { shape: collar, name: "Collar", colour: "#c4202c" },
    { shape: mark, name: "Coin writing", colour: "#8a1a1a" },
  ];
}
`,
    },
    {
      id: "gold",
      name: "Coin and bell",
      code: `// The oval gold coin under the cat's paw and the bell under its chin. All sizes are in mm.
function main(cad) {
  const coin = cad.drawEllipse(24, 17).rotate(90).translate([-6, 68]).sketchOnPlane("YZ", 37).extrude(5);
  const bell = cad.makeSphere(7).translate([28, 2, 92]);
  return [
    { shape: coin, name: "Coin", colour: "#e2ac1f" },
    { shape: bell, name: "Bell", colour: "#e2ac1f" },
  ];
}
`,
    },
    {
      id: "pink",
      name: "Nose and ears",
      code: `// The nose and the insides of the ears. All sizes are in mm.
function main(cad) {
  const inner = (side) =>
    cad
      .draw([side * 15, 152]).lineTo([side * 28, 147]).lineTo([side * 27, 167]).close()
      .sketchOnPlane("YZ", 6)
      .extrude(1.5);
  const nose = cad.makeSphere(3.2).translate([33.5, 0, 125]);
  return [{ shape: inner(1).fuse(inner(-1)).fuse(nose), name: "Nose and ears", colour: "#ee8ea0" }];
}
`,
    },
    {
      id: "face",
      name: "Face and patches",
      code: `// The eyes, whiskers, mouth and the orange and black patches, all lying on the head.
// All sizes are in mm.
function main(cad) {
  const ball = (r, x, y, z) => cad.makeSphere(r).translate([x, y, z]);
  // A ball a little larger than the head, which keeps what is painted on it from floating in front of it.
  // Not a thin shell: the simulation would need thousands of pieces to find contact with one.
  const skin = () => ball(34.8, 0, 0, 130);
  // Flat dots, which take the simulation far fewer pieces than balls do.
  const eye = (side) => cad.makeCylinder(4.4, 3.4, [29, side * 12, 134], [1, 0, 0]);
  const line = (y0, y1, z) => cad.makeBox([15, Math.min(y0, y1), z], [40, Math.max(y0, y1), z + 1]).intersect(skin());
  let black = eye(1).fuse(eye(-1));
  for (const side of [1, -1]) {
    black = black.fuse(line(side * 13, side * 27, 124)).fuse(line(side * 13, side * 26, 119));
    black = black.fuse(line(0, side * 8, 117));
  }
  const orange = ball(12, 4, 20, 161).intersect(skin());
  const dark = ball(11, -7, -27, 149).intersect(skin());
  return [
    { shape: black, name: "Face", colour: "#22222a" },
    { shape: orange, name: "Orange patch", colour: "#e08a2c" },
    { shape: dark, name: "Black patch", colour: "#33302f" },
  ];
}
`,
    },
    {
      id: "paw",
      name: "Waving paw",
      code: `// The raised left arm and paw, which fit on the servo's shaft: the paw is up beside the
// ear, and its pink pads face forward. All sizes are in mm.
function main(cad) {
  const ball = (r, x, y, z) => cad.makeSphere(r).translate([x, y, z]);
  // The hub is pressed over the end of the servo's shaft.
  const joint = cad.makeCylinder(9, 14.5, [0, 44, 92], [0, 1, 0]).cut(cad.makeCylinder(2.5, 2, [0, 44, 92], [0, 1, 0]));
  const arm = cad.makeCylinder(9, 56, [0, 53, 92], [12, -1, 55]);
  const paw = ball(14, 12, 52, 149);
  // Flat round pads on the front of the paw.
  const pad = (r, x, y, z, deep) => cad.makeCylinder(r, deep, [x, y, z], [1, 0, 0]);
  const pads = () =>
    pad(6, 22, 52, 146, 4).fuse(pad(2.8, 20, 44, 154, 3)).fuse(pad(2.8, 21, 52, 158, 2.4)).fuse(pad(2.8, 20, 60, 154, 3));
  // Without where the pads sit, or its weight cannot be worked out.
  const white = () => joint.clone().fuse(arm.clone()).fuse(paw.clone());
  return [
    { shape: white().cut(pads()), name: "Arm", colour: "#f4f1e8" },
    { shape: pads().cut(white()), name: "Paw pads", colour: "#ee8ea0" },
  ];
}
`,
    },
  ],
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [-52, -58, 4]],
    ["paw-servo", "servo-sg90", "Paw servo", [0, 16.5, SHOULDER[2]!], SHAFT_ALONG_Y],
    ["battery", "battery-4aa-nimh", "Batteries for the servo", [-40, 30, 4]],
    ["button", "push-button", "Cat button", [52, 52, 39.5]],
    ["light", "led-red-5mm", "Lucky light", [52, -52, 41]],
    ["resistor", "resistor", "Resistor", [35, -30, 4]],
  ],
  turns: [
    {
      id: "wave",
      name: "Paw",
      motor: "paw-servo",
      child: "paw",
      about: SHOULDER as [number, number, number],
      axis: [0, 1, 0],
      range: [0, 35],
    },
  ],
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "paw-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
  },
  wires: [
    ["paw-servo.power", "battery.plus", "red"],
    ["paw-servo.ground", "battery.minus", "black"],
    ["battery.minus", "board.gnd-1", "black"],
    ["board.d9", "paw-servo.signal", "orange"],
    ["board.d6", "resistor.a", "yellow"],
    ["resistor.b", "light.plus", "white"],
    ["light.minus", "board.gnd-2", "black"],
    ["board.d2", "button.a1", "green"],
    ["button.b1", "board.gnd-3", "black"],
  ],
  sketch: `// The paw beckons by itself, and the light blinks with it. The button stops it and sets
// it going again.
#include <Servo.h>

const int BUTTON = 2, LIGHT = 6, PAW = 9;
const int FORWARD = 35;

Servo paw;
bool waving = true;
bool wasDown = false;
int angle = 0;
int way = 1;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LIGHT, OUTPUT);
  Serial.begin(9600);
  paw.write(angle);
  paw.attach(PAW, 500, 2400);
}

void loop() {
  bool down = digitalRead(BUTTON) == LOW;
  bool was = waving;
  if (down && !wasDown) waving = !waving;
  wasDown = down;
  // The app on the computer sends 1 to wave and 0 to stop.
  int command = Serial.read();
  if (command == '1') waving = true;
  if (command == '0') waving = false;
  if (waving != was) Serial.println(waving ? F("Waving") : F("Resting"));
  // Resting, the paw goes back upright and stays there.
  if (waving || angle > 0) {
    if (angle >= FORWARD) way = -1;
    if (angle <= 0) way = 1;
    angle += way;
    paw.write(angle);
  }
  digitalWrite(LIGHT, waving && way > 0);
  delay(10);
}
`,
  run: { name: "Watch it wave", seconds: 4 },
  app: [
    ["Wave", "1"],
    ["Stop", "0"],
  ],
};
