// The drawing robot: two arms turned by a servo each and a pen that a third servo lifts, on an A7
// card. It is the example whose app does the work: the Uno only moves the servos where it is told.
// z is up, the arms reach towards y. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";
import { tied } from "./tied.ts";

// A servo's shaft, which its shape has along z, turned to point along x.
const SHAFT_ALONG_X: [number, number, number, number] = [0.5, 0.5, 0.5, 0.5];
// A servo standing up with its body behind its shaft, towards -y.
const BODY_BEHIND: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

export const drawingRobot: Definition = {
  key: "drawing-robot",
  name: "Drawing robot",
  tagline: "Draws what you draw, write or pick",
  summary:
    "A small arm that draws on an A7 card with a real pen. Its app turns your finger strokes, words, patterns and SVG files into moves of the arm.",
  brand: { tagline: "Your lines, in ink", shape: "circle", letters: "DR", ink: "#14532d", paper: "#eefaf1" },
  brief: `# Drawing robot

A small arm with a shoulder, an elbow and a pen that lifts, drawing on an A7 card (105 × 74 mm). Nearly all of it is software: the app does the drawing tools and works out how the arm must bend for every point, and the Uno only moves the three servos where it is told.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Start the preview, open its window and choose **Simulated board**. Draw, write or pick a pattern, then press **Draw it**. The arm draws it over the model.
3. Ask for a change, such as a bigger card or a new pattern.

## The app

- **Draw** with a mouse or a finger. **Write** sets your words in single pen strokes. **Patterns** makes spirals, stars and flower curves. **Open SVG** takes the lines of a drawing file.
- It smooths your strokes, draws them in the order that moves the pen least, and shows how long it will take.
- **Pause** and **Stop** lift the pen. If the board goes away, the drawing waits and goes on once it is back.
- Drawings are saved in this browser.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**.

## What holds the arm up

A ring on the base carries the upper arm's disc, and a foot under the forearm slides on the card. Between them they take the arm's weight, so the servos only turn it: a small servo's own bearing would sag and wear under the whole arm hung from it. The servos are MG90S, with metal gears, which last longer than an SG90's plastic ones. A drop of grease or a wipe of candle wax on the ring lets the disc slide easily.

## How it is powered

The Uno takes its power from its USB socket. The four AA cells in the holder power the servos.

## Making it real

Tape an A7 card inside the marked rectangle and push a fine felt pen into the holder. No two MG90S servos are quite alike, so if a square comes out skewed, change the three numbers under **Fit to your robot** in the app.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, plug the Uno into the computer, open the app and press Connect, then draw.",
  chassis: {
    name: "Base",
    code: `// The base, which holds the shoulder's servo, the boards and the card. All sizes are in mm, z is up.
function main(cad) {
  // The shoulder's servo sits 2.5 mm down in a pocket.
  let plate = cad.makeBox([-80, -74, 0], [86, 130, 4]).cut(cad.makeBox([-6.3, -16.7, 1.5], [6.3, 6.3, 4]));
  // The bearing: a ring round the servo that the upper arm's disc slides on, so that the base carries
  // the arm and the servo only turns it. It is open at the back, for the wires.
  const side = (r) => cad.drawPolysides(r, 16).sketchOnPlane("XY").extrude(26.7).translate([0, 0, 4]);
  plate = plate.fuse(side(27).cut(side(23.5)).cut(cad.makeBox([-20, -30, 4], [20, -10, 31])));
  return [{ shape: plate, name: "Base", colour: "#2c3242" }];
}
`,
  },
  custom: [
    {
      id: "paper",
      name: "Card",
      code: `// The A7 card that is drawn on, 105 by 74 mm. All sizes are in mm.
function main(cad) {
  const card = cad.makeBox([-52.5, 50, 4], [52.5, 124, 4.6]);
  return [{ shape: card, name: "Card", colour: "#fbfbf7" }];
}
`,
    },
    {
      id: "upper-arm",
      name: "Upper arm",
      code: `// From the shoulder's shaft to the elbow, 70 mm on, where the elbow's servo sits in a pocket. A disc
// round the shaft slides on the base's bearing ring. All sizes are in mm.
function main(cad) {
  const disc = cad.drawPolysides(27, 16).sketchOnPlane("XY").extrude(2).translate([0, 0, 31]);
  const pocket = cad.makeBox([-6.3, 53.3, 33.5], [6.3, 76.3, 36]);
  const bar = cad.makeBox([-8, -8, 31], [8, 77, 36]).fuse(disc).cut(pocket);
  // The shoulder servo's shaft goes up into it. Eight sides, as a round hole is slow to simulate.
  const hole = cad.drawPolysides(2.6, 8).sketchOnPlane("XY").extrude(2.6).translate([0, 0, 31]);
  return [{ shape: bar.cut(hole), name: "Upper arm", colour: "#e8eaee" }];
}
`,
    },
    {
      id: "forearm",
      name: "Forearm",
      code: `// From the elbow's shaft to the guide that the pen slides in, 72 mm on, with the seat of the
// servo that lifts the pen. A leg with a narrow foot slides on the card, so that the table takes the
// arm's weight and the servos only turn it. All sizes are in mm.
function main(cad) {
  const hole = cad.drawPolysides(2.6, 8).sketchOnPlane("XY").extrude(2.6).translate([0, 70, 63]);
  const bar = cad.makeBox([-6, 62, 63], [6, 137, 68]).cut(hole);
  const guide = cad.makeBox([-7, 135.4, 58], [7, 149, 68]).cut(cad.makeBox([-4.15, 137.85, 57], [4.15, 146.15, 69]));
  const seat = cad.makeBox([-24, 114, 63], [-3, 124, 73.8]);
  // The foot stops 0.3 mm over the card, as the nib does: the arm rests on it once its play is taken up.
  const rod = (r, z, long) => cad.drawPolysides(r, 8).sketchOnPlane("XY").extrude(long).translate([0, 128, z]);
  const leg = rod(3.5, 5.9, 57.6).fuse(rod(2, 4.9, 1.1));
  return [{ shape: bar.fuse(guide).fuse(seat).fuse(leg), name: "Forearm", colour: "#2f8f5b" }];
}
`,
    },
    {
      id: "pinion",
      name: "Pinion",
      code: `// The gear on the lifting servo's shaft, which raises the pen's rack. All sizes are in mm.
function main(cad) {
  // Twelve teeth on a wheel that turns about x.
  const at = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
  const teeth = [...Array(12).keys()].flatMap((n) => {
    const deg = n * 30;
    return [at(6.6, deg - 9), at(8.6, deg - 4), at(8.6, deg + 4), at(6.6, deg + 9)];
  });
  const outline = teeth.slice(1).reduce((pen, point) => pen.lineTo(point), cad.draw(teeth[0]));
  const gear = outline.close().sketchOnPlane("YZ").extrude(4.7).translate([-1.7, 128, 80]);
  const hole = cad.makeBox([-2, 125.7, 77.7], [1.1, 130.3, 82.3]);
  return [{ shape: gear.cut(hole), name: "Pinion", colour: "#f08a24" }];
}
`,
    },
    {
      id: "pen",
      name: "Pen holder",
      code: `// The pen in its holder: a square shank that slides up and down in the forearm's guide, with a
// rack that the pinion works, and the pen below. Its axis is at x = 0, y = 142. All sizes are in mm.
function main(cad) {
  let shank = cad.makeBox([-4, 138, 45], [4, 146, 98]);
  // It rests on the guide when the pen is down.
  shank = shank.fuse(cad.makeBox([-6, 137, 68.1], [6, 148, 70.5]));
  // The rack's teeth, and opposite them a rib as deep, so that the weight sits over the pen.
  for (let z = 73; z < 95; z += 4.2) shank = shank.fuse(cad.makeBox([-3, 136, z], [3, 138.2, z + 2]));
  shank = shank.fuse(cad.makeBox([-1, 145.8, 72], [1, 148, 96]));
  // The nib stops 0.3 mm over the card, so that drawing does not count as a knock.
  const rod = (r, z, long) => cad.drawPolysides(r, 8).sketchOnPlane("XY").extrude(long).translate([0, 142, z]);
  return [
    { shape: shank, name: "Holder", colour: "#f08a24" },
    { shape: rod(3, 10, 35).fuse(rod(0.8, 4.9, 5.1)), name: "Pen", colour: "#14532d" },
  ];
}
`,
    },
  ],
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [12, -62, 4]],
    ["shoulder-servo", "servo-mg90s", "Shoulder servo", [0, 0, 1.5], BODY_BEHIND],
    ["elbow-servo", "servo-mg90s", "Elbow servo", [0, 70, 33.5], BODY_BEHIND],
    ["lift-servo", "servo-mg90s", "Pen servo", [-31, 128, 80], SHAFT_ALONG_X],
    ["battery", "battery-4aa-nimh", "Batteries for the servos", [-44, -40, 4]],
  ],
  on: { "elbow-servo": "upper-arm", "lift-servo": "forearm", pen: "forearm" },
  turns: [
    {
      id: "shoulder",
      name: "Shoulder",
      motor: "shoulder-servo",
      child: "upper-arm",
      about: [0, 0, 33],
      axis: [0, 0, 1],
      // The servo's 135° is straight ahead.
      range: [-135, 45],
      offset: -135,
      start: 0,
    },
    {
      id: "elbow",
      name: "Elbow",
      motor: "elbow-servo",
      child: "forearm",
      about: [0, 70, 65],
      axis: [0, 0, 1],
      range: [0, 150],
      start: 90,
    },
    {
      id: "lift",
      name: "Pen lift",
      motor: "lift-servo",
      child: "pinion",
      about: [0, 128, 80],
      axis: [1, 0, 0],
      // The servo's 30° has the pen on the card, and its 90° holds it 8 mm up.
      range: [0, 60],
      offset: -30,
      start: 60,
    },
    {
      id: "pen-height",
      name: "Pen",
      follows: ["lift", 0.14],
      slides: true,
      child: "pen",
      about: [0, 142, 60],
      axis: [0, 0, 1],
      range: [0, 8.4],
    },
  ],
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "shoulder-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
    "elbow-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
    "lift-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
  },
  wires: [
    ["shoulder-servo.power", "battery.plus", "red"],
    ["shoulder-servo.ground", "battery.minus", "black"],
    ["board.d9", "shoulder-servo.signal", "orange"],
    ["battery.minus", "board.gnd-1", "black"],
    ...(
      [
        ["elbow-servo.power", "battery.plus", "red"],
        ["elbow-servo.ground", "battery.minus", "black"],
        ["board.d10", "elbow-servo.signal", "yellow"],
      ] as const
    ).map(([from, to, colour], n) => {
      // Up from the elbow's servo, over the arm and down beside the shoulder's axis.
      const way: Parameters<typeof tied>[3] = [
        [[-10, 44, 40 + n], "upper-arm"],
        [[-9, 6, 40 + n], "upper-arm"],
        [[-24, -22, 37 + n]],
      ];
      return tied(from, to, colour, from.startsWith("board") ? way.reverse() : way);
    }),
    ...(
      [
        ["lift-servo.power", "battery.plus", "red"],
        ["lift-servo.ground", "battery.minus", "black"],
        ["board.d11", "lift-servo.signal", "white"],
      ] as const
    ).map(([from, to, colour], n) => {
      // Out beside the elbow, high over its servo, and down the upper arm.
      const way: Parameters<typeof tied>[3] = [
        [[-14, 96, 76 + n], "forearm"],
        [[-18, 70, 80 + n], "forearm"],
        [[-18, 56, 60 + n], "upper-arm"],
        [[-11, 6, 44 + n], "upper-arm"],
        [[-27, -20, 40 + n]],
      ];
      return tied(from, to, colour, from.startsWith("board") ? way.reverse() : way);
    }),
  ],
  sketch: `// Moves the drawing robot's three servos where the app says. One line at a time:
//   M a b   bend to these pulse widths, in microseconds, for the shoulder and the elbow
//   U       lift the pen
//   D       put the pen down
// It answers "ok" when the move is done, and the app then sends the next.
#include <Servo.h>

Servo shoulder, elbow, lift;

// Straight ahead and bent square, with the pen up.
int at[2] = {1925, 1450};
const int UP = 1450;    // 90 degrees
const int DOWN = 817;   // 30 degrees
int pen = UP;
char line[24];
byte length = 0;

// Both joints arrive together, a few microseconds at a time, which is about 75 degrees a second.
void bend(int a, int b) {
  a = constrain(a, 500, 2400);
  b = constrain(b, 500, 2400);
  int from[2] = {at[0], at[1]};
  int steps = max(abs(a - from[0]), abs(b - from[1])) / 4 + 1;
  for (int i = 1; i <= steps; i++) {
    at[0] = from[0] + (long)(a - from[0]) * i / steps;
    at[1] = from[1] + (long)(b - from[1]) * i / steps;
    shoulder.writeMicroseconds(at[0]);
    elbow.writeMicroseconds(at[1]);
    delay(5);
  }
}

void raise(int to) {
  int way = to > pen ? 20 : -20;
  while (abs(to - pen) > 20) {
    pen += way;
    lift.writeMicroseconds(pen);
    delay(5);
  }
  pen = to;
  lift.writeMicroseconds(pen);
  delay(40);
}

void obey() {
  if (line[0] == 'U') raise(UP);
  else if (line[0] == 'D') raise(DOWN);
  else if (line[0] == 'M') {
    char *next;
    int a = strtol(line + 1, &next, 10);
    int b = strtol(next, &next, 10);
    if (a < 500 || b < 500) return;  // a line that lost a piece on the way
    bend(a, b);
  } else return;
  Serial.println(F("ok"));
}

void setup() {
  Serial.begin(9600);
  shoulder.writeMicroseconds(at[0]);
  elbow.writeMicroseconds(at[1]);
  lift.writeMicroseconds(pen);
  shoulder.attach(9, 500, 2400);
  elbow.attach(10, 500, 2400);
  lift.attach(11, 500, 2400);
}

void loop() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\\n') {
      line[length] = 0;
      obey();
      length = 0;
    } else if (length < sizeof(line) - 1) line[length++] = c;
  }
}
`,
  // Its wires are tied by hand along the arm, across each joint close to its axis.
  routed: false,
  // Nothing is scripted: the arm waits for its app.
  run: { name: "Draw from the app", inputs: [], seconds: 9 },
  page: "packages/cad/examples/drawing-robot.html",
};
