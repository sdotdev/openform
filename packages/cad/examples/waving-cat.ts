// The gold lucky cat of Chinese shops: round, smiling with closed eyes, a big coin on its
// belly, on a red stand, its left paw swinging up and down on a servo inside its body, which
// goes in from the side under the arm. The wires run down inside the cat into the stand, where
// the electronics are. z is up, the cat looks towards x. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";
import { type Tie, tied } from "./tied.ts";

// A servo's shaft, which its shape has along z, turned to point along y.
const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// The shoulder that the raised paw turns about.
const SHOULDER = [0, 52, 92];

// The servo's three wires: back out of the servo, down the way inside the cat, and out of the hole
// in the stand's top.
const down = (y: number): Tie[] => [[[-23, y, 91]], [[-20.5, y, 70]], [[-20.5, y, 24]]];

export const cat: Definition = {
  key: "waving-cat",
  name: "Waving cat",
  tagline: "Beckons good luck your way",
  summary:
    "The gold lucky cat of Chinese shops, smiling, with a red collar, a gold bell and a big coin. An Arduino Uno swings its left paw up and down with a servo, and a red light blinks with it.",
  brand: { tagline: "Come in, come in", shape: "circle", letters: "CT", ink: "#8c1c22", paper: "#fdf3e1" },
  brief: `# Waving cat

A gold lucky cat, the kind that waves in Chinese shops. It sits on a red stand holding a big coin, and swings its raised left paw down and up. The button on the stand stops it and sets it going again.

1. Open **Model**. The cat starts waving by itself on a simulated Uno.
2. Ask for a change, such as a new colour or a slower wave.

## How you work it

- **The button:** press it to stop the paw, press again to wave.
- **In openform:** the **Wave** and **Rest** buttons over the model work the simulated cat.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servo. All of it sits inside the stand, which is open at the back.

**Putting the servo in:** push it into the side of the cat, under the waving arm, wires first, and hold its two ears with screws. Feed its three wires down through the cat and the hole in the stand's top, and join them from the open back. Then screw the horn on the shaft and the arm on the horn.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, then power the Uno from a USB charger. The cat waves.",
  fit: {
    "paw-servo":
      "Under the cat's raised arm is a slot. Push the three servo wires down it into the stand, then push the servo in after them and screw its two ears.",
    paw: "Screw the white servo horn onto the shaft, which points out of the cat's side. Then screw the waving arm to the horn through the hole in its shoulder.",
    button:
      "Feed the button's two wires down through the small hole in the stand's top, then press the button over the hole and hold it with hot glue.",
    light:
      "Feed the light's two wires down through the other small hole in the stand's top, then press the light over it and hold it with hot glue.",
    resistor: "Turn the stand to its open back. Lay the soldered resistor inside and tape it down.",
    board:
      "Turn the stand round: its back is open. Slide the Uno in, USB socket towards the opening, and the battery holder beside it. Tape both down.",
    cat: "Glue the gold cat on the stand over the square hole, facing away from the open back.",
  },
  finish:
    "Turn the stand to its open back and push the spare wire in, clear of the Uno. Then turn the cat to face you. The back stays open for the USB cable and cells.",
  // The cat is a shell with little inside, so that it is light on the stand, and the paw
  // lighter still, because its small servo holds it up.
  print: {
    cat: { walls: 2, infill: 0.08, top_layers: 3, bottom_layers: 3 },
    paw: { walls: 2, infill: 0.08, top_layers: 3, bottom_layers: 3 },
  },
  chassis: {
    name: "Stand",
    code: `// The stand, hollow and open at the back for the electronics. All sizes are in mm, z is
// up, the cat looks towards x.
function main(cad) {
  // Holes in its top for wires: the servo's, under the cat, and those of the button and the light.
  const stand = cad
    .makeBox([-75, -68, 0], [68, 68, 36])
    .cut(cad.makeBox([-75, -63, 4], [63, 63, 32]))
    .cut(cad.makeBox([-26, 2, 30], [-16, 13, 37]))
    .cut(cad.makeBox([50, 50.5, 30], [54, 53.5, 37]))
    .cut(cad.makeBox([50, -53.5, 30], [54, -50.5, 37]));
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
  // Rounded cones, leaning out.
  const ear = (side) =>
    cad
      .draw([0, 0]).lineTo([15, 0]).lineTo([4, 25]).lineTo([0, 27]).close()
      .sketchOnPlane("XZ")
      .revolve([0, 0, 1])
      .rotate(-side * 28, [0, 0, 0], [1, 0, 0])
      .translate([0, side * 19, 156]);
  // Room inside for the paw's servo, which goes in from the left side until its ears sit on the
  // ledge and two screws hold them, and for its wires: back from the servo, then down into the stand.
  const box = (x0, y0, z0, x1, y1, z1) => cad.makeBox([x0, y0, z0], [x1, y1, z1]);
  const room = box(-17, 2.6, 85.6, 6.6, 45, 98.4)
    .fuse(box(-21.6, 18.4, 85.6, 11.2, 45, 98.4))
    .fuse(box(-24, 3, 85.6, -17, 15, 98.4))
    .fuse(box(-24, 3, 36, -17, 12, 86));
  // The other arm, with its paw on the coin.
  const arm = cad.makeCylinder(9, 26, [24, -24, 88], [12, 0, -14]).fuse(ball(11, 36, -24, 74));
  const shape = body.fuse(feet).fuse(ball(36, 0, 0, 131)).fuse(ear(1)).fuse(ear(-1)).fuse(arm).cut(room);
  return [{ shape, name: "Cat", colour: "#e0a216" }];
}
`,
    },
    {
      id: "red",
      name: "Collar and coin writing",
      code: `// The red collar and the writing down the coin. All sizes are in mm.
function main(cad) {
  // Open where the paw's servo goes in.
  const collar = cad
    .makeCylinder(26, 7, [0, 0, 96])
    .cut(cad.makeBox([-24, 2.6, 85.6], [11.2, 45, 98.4]));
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
    { shape: mark, name: "Coin writing", colour: "#b3131b" },
  ];
}
`,
    },
    {
      id: "gold",
      name: "Coin and bell",
      code: `// The oval gold coin under the cat's paw and the bell under its chin. All sizes are in mm.
function main(cad) {
  const coin = cad.drawEllipse(26, 20).rotate(90).translate([-6, 68]).sketchOnPlane("YZ", 37).extrude(5);
  const bell = cad.makeSphere(8).translate([29, 0, 94]);
  return [
    { shape: coin, name: "Coin", colour: "#ffd65a" },
    { shape: bell, name: "Bell", colour: "#ffd65a" },
  ];
}
`,
    },
    {
      id: "pink",
      name: "Nose, mouth and ears",
      code: `// The red insides of the ears, the nose and the smiling mouth. All sizes are in mm.
function main(cad) {
  const inner = (side) =>
    cad
      .draw([0, 0]).lineTo([9, 0]).lineTo([2, 18]).lineTo([0, 19]).close()
      .sketchOnPlane("XZ")
      .revolve([0, 0, 1])
      .translate([7, 0, 3])
      .rotate(-side * 28, [0, 0, 0], [1, 0, 0])
      .translate([0, side * 19, 156]);
  const nose = cad.makeSphere(3.4).translate([36, 0, 126]);
  // The lower half of a disc, lying on the head.
  const mouth = cad
    .makeCylinder(8, 25, [15, 0, 121], [1, 0, 0])
    .cut(cad.makeBox([10, -10, 121], [45, 10, 132]))
    .intersect(cad.makeSphere(36.9).translate([0, 0, 131]));
  return [{ shape: inner(1).fuse(inner(-1)).fuse(nose).fuse(mouth), name: "Nose, mouth and ears", colour: "#c4202c" }];
}
`,
    },
    {
      id: "face",
      name: "Face",
      code: `// The closed smiling eyes and the whiskers, lying on the head. All sizes are in mm.
function main(cad) {
  // A ball a little larger than the head, which keeps what is painted on it from floating in front of it.
  // Not a thin shell: the simulation would need thousands of pieces to find contact with one.
  const skin = () => cad.makeSphere(36.9).translate([0, 0, 131]);
  const eye = (side) =>
    cad
      .makeCylinder(7, 25, [15, side * 14, 136], [1, 0, 0])
      .cut(cad.makeCylinder(4.6, 25, [15, side * 14, 136], [1, 0, 0]))
      .cut(cad.makeBox([10, side * 14 - 9, 126], [45, side * 14 + 9, 137]))
      .intersect(skin());
  const line = (y0, y1, z) => cad.makeBox([15, Math.min(y0, y1), z], [40, Math.max(y0, y1), z + 1]).intersect(skin());
  let black = eye(1).fuse(eye(-1));
  for (const side of [1, -1]) black = black.fuse(line(side * 14, side * 29, 125)).fuse(line(side * 14, side * 28, 120));
  return [{ shape: black, name: "Face", colour: "#2a1a10" }];
}
`,
    },
    {
      id: "paw",
      name: "Waving paw",
      code: `// The raised left arm and paw, which fit on the servo's shaft: the paw is up beside the
// ear and curls forward. All sizes are in mm.
function main(cad) {
  const ball = (r, x, y, z) => cad.makeSphere(r).translate([x, y, z]);
  // The servo's own horn: a strip screwed onto the shaft's end, which the arm is screwed to. A
  // press fit alone would work loose under the arm's weight.
  const horn = cad
    .makeCylinder(3.6, 3, [0, 30.5, 92], [0, 1, 0])
    .fuse(cad.makeBox([-2, 30.5, 92], [2, 33.5, 106]))
    .cut(cad.makeCylinder(2.4, 2, [0, 30.5, 92], [0, 1, 0]));
  // The round shoulder over the horn, with a way through it for the screwdriver.
  const joint = cad
    .makeCylinder(10, 23, [0, 33.5, 92], [0, 1, 0])
    .cut(cad.makeCylinder(2.6, 23, [0, 33.5, 92], [0, 1, 0]));
  const arm = cad.makeCylinder(11, 54, [0, 56.5, 92], [12, -1, 53]);
  const paw = ball(16, 12, 55.5, 147).fuse(ball(13, 22, 55.5, 146));
  // The three toes, and the pad under them.
  const pad = (r, x, y, z, deep) => cad.makeCylinder(r, deep, [x, y, z], [1, 0, 0]);
  const pads = () =>
    pad(5, 31, 55.5, 143, 4.5).fuse(pad(2.4, 30, 48.5, 150, 4)).fuse(pad(2.4, 31, 55.5, 153, 3.6)).fuse(pad(2.4, 30, 62.5, 150, 4));
  // Without where the pads sit, or its weight cannot be worked out.
  const gold = () => joint.clone().fuse(arm.clone()).fuse(paw.clone());
  return [
    { shape: gold().cut(pads()), name: "Arm", colour: "#e0a216" },
    { shape: pads().cut(gold()), name: "Paw pads", colour: "#c4202c" },
    { shape: horn, name: "Servo horn", colour: "#f4f4f2" },
  ];
}
`,
    },
  ],
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [-52, -58, 4]],
    ["paw-servo", "servo-sg90", "Paw servo", [0, 3, SHOULDER[2]!], SHAFT_ALONG_Y],
    ["battery", "battery-4aa-nimh", "Batteries for the servo", [-40, 30, 4]],
    ["button", "push-button", "Cat button", [52, 52, 39.5]],
    ["light", "led-red-5mm", "Lucky light", [52, -52, 41]],
    ["resistor", "resistor", "Resistor", [35, -30, 4]],
  ],
  // The collar, coin, bell, face and the rest are colours of the one print: a collar could not be
  // slid over its head. So they come with the cat, not as steps of their own.
  with: {
    cat: {
      pieces: ["red", "gold", "pink", "face"],
      says: "Set the gold cat on the stand. Its collar, bell, coin writing, nose, mouth and face are other colours of the same print: a multi-colour printer does them, or paint them on.",
    },
  },
  // What is glued or screwed to the cat, not to the stand.
  on: { red: "cat", gold: "cat", pink: "cat", face: "cat", "paw-servo": "cat" },
  turns: [
    {
      id: "wave",
      name: "Paw",
      motor: "paw-servo",
      child: "paw",
      about: SHOULDER as [number, number, number],
      axis: [0, 1, 0],
      range: [0, 55],
    },
  ],
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "paw-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
  },
  wires: [
    tied("paw-servo.power", "battery.plus", "red", down(8)),
    tied("paw-servo.ground", "battery.minus", "black", down(6)),
    ["battery.minus", "board.gnd-1", "black"],
    tied("board.d9", "paw-servo.signal", "orange", down(10).reverse()),
    ["board.d6", "resistor.a", "yellow"],
    tied("resistor.b", "light.plus", "white", [[[52, -52, 26]]]),
    tied("light.minus", "board.gnd-2", "black", [[[52, -52, 26]]]),
    tied("board.d2", "button.a1", "green", [[[52, 52, 26]]]),
    tied("button.b1", "board.gnd-3", "black", [[[52, 52, 26]]]),
  ],
  sketch: `// The paw beckons by itself, and the light blinks with it. The button stops it and sets
// it going again.
#include <Servo.h>

const int BUTTON = 2, LIGHT = 6, PAW = 9;
const int FORWARD = 55;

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
  delay(11);
}
`,
  run: { name: "Watch it wave", seconds: 4 },
  app: [
    ["Wave", "1"],
    ["Rest", "0"],
  ],
};
