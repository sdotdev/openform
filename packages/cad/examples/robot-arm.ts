// The robot arm of "Surprise me": it turns at the waist, bends at the shoulder and the
// elbow, and picks things up with two jaws. z is up, the arm reaches towards x. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";
import { type Tie, tied } from "./tied.ts";

// A servo's shaft, which its shape has along z, turned to point along y.
const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// The elbow's servo points the other way, so that the forearm comes back to the other side of
// the waist's axis and the arm's weight stays over the middle.
const SHAFT_AGAINST_Y: [number, number, number, number] = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];

// The code for a rod of eight sides along y, r from its middle to each side.
const eight = (r: number, z: number, from: number, to: number) =>
  `cad.drawPolysides(${(r / Math.cos(Math.PI / 8)).toFixed(3)}, 8).sketchOnPlane("XY").extrude(${to - from}).rotate(90, [0, 0, 0], [1, 0, 0]).translate([70, ${to}, ${z}])`;

// A finger on a gear of 12 teeth, module 1. The two gears mesh, so that one servo closes both
// fingers towards the middle, at z = 116. toMiddle is -1 for the upper one and 1 for the lower.
const jaw = (name: string, how: string, pivot: number, toMiddle: 1 | -1) =>
  `// ${how} All sizes are in mm.
function main(cad) {
  const at = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
  // The two gears are half a tooth apart, so that the teeth of one go between those of the other.
  const teeth = [...Array(12).keys()].flatMap((n) => {
    const deg = n * 30 + ${toMiddle === 1 ? 15 : 0};
    return [at(4.75, deg - 8), at(7, deg - 3), at(7, deg + 3), at(4.75, deg + 8)];
  });
  const outline = teeth.slice(1).reduce((pen, point) => pen.lineTo(point), cad.draw(teeth[0]));
  // Drawn flat, then stood up: it turns about an axis along y.
  const gear = outline
    .close()
    .sketchOnPlane("XY")
    .extrude(4)
    .rotate(90, [0, 0, 0], [1, 0, 0])
    .translate([70, 12, ${pivot}]);
  const bar = cad.makeBox([70, 8, ${pivot - 1.5}], [110, 12, ${pivot + 1.5}]);
  const tip = cad.makeBox([103, 8, ${toMiddle === -1 ? 116.25 : 110}], [110, 12, ${toMiddle === -1 ? 122 : 115.75}]);
  // A hole for the ${toMiddle === -1 ? "servo's shaft" : "pin, with room to turn"}. It has eight sides, as a round one is slow to simulate.
  const hole = ${eight(toMiddle === -1 ? 2.5 : 1.7, pivot, 7, toMiddle === -1 ? 10.5 : 14)};
  return [{ shape: gear.fuse(bar).fuse(tip).cut(hole), name: "${name}", colour: "#f08a24" }];
}
`;

// Where the servos' wires run, from each servo back to the base. They cross each joint close to its axis, so that
// turning it hardly pulls them, and are tied along the arm between. `x` sets them side by side.
const acrossWaist = (x: number): Tie[] => [[[x - 4, 24, 42], "turntable"], [[x - 4, 24, 20]], [[x - 4, 42, 12]]];
const fromElbow = (x: number): Tie[] => [
  [[x - 14, 20, 118], "upper-arm"],
  [[x, 20, 70], "upper-arm"],
  [[x, 27, 56], "turntable"],
  ...acrossWaist(x),
];
// The gripper's crosses the elbow above its servo.
const fromGripper = (x: number): Tie[] => [
  [[55, -17, 132 + x], "forearm"],
  [[10, -17, 132 + x], "forearm"],
  [[x, -8, 136], "upper-arm"],
  [[x - 14, 20, 132], "upper-arm"],
  ...fromElbow(x),
];
const fromBoard: Tie[] = [[[50, 10, 12]], [[12, 30, 12]]];

export const robotArm: Definition = {
  key: "robot-arm",
  name: "Robot arm",
  tagline: "Turns, reaches and picks things up",
  summary:
    "A robot arm with a waist, a shoulder, an elbow and a gripper, each turned by its own servo. Steer it with the two joysticks of its hand remote, or press its button to pick up.",
  brand: { tagline: "A hand on your desk", shape: "square", letters: "AR", ink: "#1e3a8a", paper: "#eef2fc" },
  brief: `# Robot arm

A small robot arm with a waist, a shoulder, an elbow and a gripper. Steer it with its hand remote, or press the button and it reaches down and closes its jaws.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno. Steer with the app over the model: **A D** turn the waist, **W S** move the shoulder, the **left and right arrows** close and open the claw, and the **up and down arrows** bend the elbow. Space picks up or lets go. You can also drag a stick on the remote or hold the button.
2. Ask for a change, such as a longer forearm or a different grip.

## How you work it

- **The hand remote:** two joysticks on a cable. The left one turns the waist and moves the shoulder, the right one moves the elbow (up and down) and the gripper (left closes, right opens). Press the left stick to pick up or let go.
- **The button on the base:** press to pick up, press again to let go.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servos.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, power the Uno by USB, then steer with the two sticks of the remote.",
  chassis: {
    name: "Base",
    code: `// The base, on which the waist's servo stands. All sizes are in mm, z is up.
function main(cad) {
  let plate = cad.makeBox([-90, -90, 0], [100, 70, 4]);
  // Four pillars that the turntable slides on, so that the arm's weight rests on the base and the
  // waist servo only has to turn it.
  for (const x of [-15, 15]) {
    for (const y of [-15, 15]) plate = plate.fuse(cad.makeBox([x - 3, y - 3, 4], [x + 3, y + 3, 33.3]));
  }
  return [{ shape: plate, name: "Base", colour: "#2c3242" }];
}
`,
  },
  loose: ["remote"],
  custom: [
    {
      id: "remote",
      name: "Hand remote",
      code: `// A flat hand-held plate for the two joysticks, on a cable to the Uno. All sizes are in mm.
function main(cad) {
  let plate = cad.makeBox([-55, -150, 0], [55, -105, 8]);
  // A slot under each joystick for its legs.
  for (const x of [-28, 28]) plate = plate.cut(cad.makeBox([x - 6, -139, 1], [x + 6, -137, 9]));
  return [{ shape: plate, name: "Hand remote", colour: "#2f55b8" }];
}
`,
    },
    {
      id: "turntable",
      name: "Turntable",
      code: `// The plate on the waist servo's shaft, with the seat of the shoulder's servo, and opposite it the
// post whose pin holds the upper arm from the other side. All sizes are in mm.
function main(cad) {
  const disc = cad.makeBox([-22, -22, 33.5], [22, 22, 38]);  // flat sides: a turning round face is slow to simulate
  const seat = cad.makeBox([-21.2, -19, 38], [10.8, -1, 51.8]);
  const post = cad.makeBox([-4, 19, 38], [4, 22, 63]);
  const pin = cad.drawPolysides(1.624, 8).sketchOnPlane("XY").extrude(3.2).rotate(90, [0, 0, 0], [1, 0, 0]).translate([0, 19, 58]);
  return [{ shape: disc.fuse(seat).fuse(post).fuse(pin), name: "Turntable", colour: "#2f55b8" }];
}
`,
    },
    {
      id: "upper-arm",
      name: "Upper arm",
      code: `// From the shoulder's shaft up to the elbow. All sizes are in mm.
function main(cad) {
  // A hole at its foot for the turntable's pin, so that it is held on both sides.
  const hole = cad.drawPolysides(1.84, 8).sketchOnPlane("XY").extrude(4).rotate(90, [0, 0, 0], [1, 0, 0]).translate([0, 17.5, 58]);
  const bar = cad.makeBox([-7, 10.5, 51], [7, 17, 129]).cut(hole);
  return [{ shape: bar, name: "Upper arm", colour: "#e8eaee" }];
}
`,
    },
    {
      id: "forearm",
      name: "Forearm",
      code: `// From the elbow's shaft forward to the gripper, with the pin that the lower jaw turns on.
// All sizes are in mm.
function main(cad) {
  const bar = cad.makeBox([-7, -25.5, 116], [76, -19, 128]);
  const drop = cad.makeBox([64, -24, 106], [76, -19, 116]);
  const rail = cad.makeBox([64, -19, 106], [76, 6, 115.8]);  // the servo lies on it
  const plate = cad.makeBox([64, 6, 104], [76, 7.5, 113]);
  const pin = ${eight(1.5, 110, 7.5, 12.2)};
  // Its head, a little wider than the jaw's hole, keeps the jaw on: the jaw snaps over it.
  const head = ${eight(1.9, 110, 12.2, 13.5)};
  return [{ shape: bar.fuse(drop).fuse(rail).fuse(plate).fuse(pin).fuse(head), name: "Forearm", colour: "#e8eaee" }];
}
`,
    },
    {
      id: "jaw-1",
      name: "Upper jaw",
      code: jaw("Upper jaw", "The servo turns it: its gear sits on the shaft.", 122, -1),
    },
    {
      id: "jaw-2",
      name: "Lower jaw",
      code: jaw("Lower jaw", "The gear of the upper jaw turns it the other way, on a pin of the forearm.", 110, 1),
    },
  ],
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [30, -74, 4]],
    ["waist-servo", "servo-sg90", "Waist servo", [0, 0, 4]],
    ["shoulder-servo", "servo-sg90", "Shoulder servo", [0, -19, 58], SHAFT_ALONG_Y],
    ["elbow-servo", "servo-sg90", "Elbow servo", [0, 10.5, 122], SHAFT_AGAINST_Y],
    ["gripper-servo", "servo-sg90", "Gripper servo", [70, -19, 122], SHAFT_ALONG_Y],
    ["battery", "battery-4aa-nimh", "Batteries for the servos", [-55, 0, 4]],
    ["button", "push-button", "Pick up button", [80, -45, 7.5]],
    ["stick-left", "joystick", "Left stick", [-28, -127, 8]],
    ["stick-right", "joystick", "Right stick", [28, -127, 8]],
  ],
  on: {
    "shoulder-servo": "turntable",
    "elbow-servo": "upper-arm",
    "gripper-servo": "forearm",
    "stick-left": "remote",
    "stick-right": "remote",
    "jaw-2": "forearm",
  },
  last: {
    "upper-arm":
      "Press the foot of the arm onto the shoulder servo's shaft, then bend the turntable's post back a little and let its pin click into the hole on the other side.",
  },
  turns: [
    {
      id: "waist",
      name: "Waist",
      motor: "waist-servo",
      child: "turntable",
      about: [0, 0, 35],
      axis: [0, 0, 1],
      range: [0, 90],
    },
    {
      id: "shoulder",
      name: "Shoulder",
      motor: "shoulder-servo",
      child: "upper-arm",
      about: [0, 14, 58],
      axis: [0, 1, 0],
      range: [0, 35],
    },
    {
      id: "elbow",
      name: "Elbow",
      motor: "elbow-servo",
      child: "forearm",
      about: [0, -22, 122],
      axis: [0, 1, 0],
      range: [0, 30],
    },
    {
      id: "grip",
      name: "Gripper",
      motor: "gripper-servo",
      child: "jaw-1",
      about: [70, 10, 122],
      axis: [0, -1, 0],
      range: [0, 30],
    },
    {
      id: "grip-2",
      name: "Lower jaw",
      follows: ["grip", 1],
      child: "jaw-2",
      about: [70, 10, 110],
      axis: [0, 1, 0],
      range: [0, 30],
    },
  ],
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "waist-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
    "shoulder-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
    "elbow-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
    "gripper-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
  },
  wires: [
    ["waist-servo.power", "battery.plus", "red"],
    tied("shoulder-servo.power", "battery.plus", "red", acrossWaist(-2)),
    tied("elbow-servo.power", "battery.plus", "red", fromElbow(-2)),
    tied("gripper-servo.power", "battery.plus", "red", fromGripper(-2)),
    ["waist-servo.ground", "battery.minus", "black"],
    tied("shoulder-servo.ground", "battery.minus", "black", acrossWaist(-4)),
    tied("elbow-servo.ground", "battery.minus", "black", fromElbow(-4)),
    tied("gripper-servo.ground", "battery.minus", "black", fromGripper(-4)),
    ["battery.minus", "board.gnd-1", "black"],
    ["board.d9", "waist-servo.signal", "orange"],
    tied("board.d10", "shoulder-servo.signal", "yellow", [...fromBoard, ...acrossWaist(0).reverse()]),
    tied("board.d11", "elbow-servo.signal", "white", [...fromBoard, ...fromElbow(0).reverse()]),
    tied("board.d5", "gripper-servo.signal", "blue", [...fromBoard, ...fromGripper(2).reverse()]),
    ["board.d2", "button.a1", "green"],
    ["button.b1", "board.gnd-2", "black"],
    ["board.5v", "stick-left.power", "red"],
    ["stick-left.ground", "board.gnd-3", "black"],
    ["stick-left.x", "board.a0", "yellow"],
    ["stick-left.y", "board.a1", "green"],
    ["stick-left.press", "board.d4", "white"],
    ["board.5v", "stick-right.power", "red"],
    ["stick-right.ground", "board.gnd-3", "black"],
    ["stick-right.x", "board.a2", "blue"],
    ["stick-right.y", "board.a3", "orange"],
  ],
  sketch: `// Steer with the two joysticks of the remote, or press the button (or the left stick)
// to reach down and pick up, or to stand up and let go. Four servos turn the waist, the shoulder, the elbow and the gripper, a degree at a time.
#include <Servo.h>

const int BUTTON = 2;
const int STICK_PRESS = 4;
// Left stick: waist (x), shoulder (y). Right stick: gripper (x), elbow (y).
const int STICKS[4] = {A0, A1, A3, A2};
// Which way each joint goes when its stick's reading rises.
const int WAY[4] = {-1, 1, -1, 1};
const int PINS[4] = {9, 10, 11, 5};
const int MOST[4] = {90, 28, 30, 30};

Servo joints[4];
int angle[4] = {45, 15, 15, 30};
int want[4] = {45, 15, 15, 30};
// A stick of the app on the computer that is held over: -1, 0 or 1 for each joint.
int held[4] = {0, 0, 0, 0};
bool holding = false;
bool wasDown = false;

void aim(int waist, int shoulder, int elbow, int grip) {
  want[0] = waist;
  want[1] = shoulder;
  want[2] = elbow;
  want[3] = grip;
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(STICK_PRESS, INPUT_PULLUP);
  Serial.begin(9600);
  for (int i = 0; i < 4; i++) {
    joints[i].write(angle[i]);
    joints[i].attach(PINS[i], 500, 2400);
  }
}

void loop() {
  // The app on the computer sends a letter when a stick is pushed over, and another when it is let
  // go: l r for the waist, b f the shoulder, u d the elbow, o c the gripper, x y z w to let go.
  // p is the stick's press.
  bool pressed = false;
  while (Serial.available() > 0) {
    char command = Serial.read();
    if (command == 'p') pressed = true;
    for (int i = 0; i < 4; i++) {
      if (command == "lbuo"[i]) held[i] = -1;
      if (command == "rfdc"[i]) held[i] = 1;
      if (command == "xyzw"[i]) held[i] = 0;
    }
  }
  bool down = digitalRead(BUTTON) == LOW || digitalRead(STICK_PRESS) == LOW;
  if ((down && !wasDown) || pressed) {
    holding = !holding;
    if (holding) aim(75, 28, 30, 0);
    else aim(45, 15, 15, 30);
    Serial.println(holding ? F("Picking up") : F("Letting go"));
  }
  wasDown = down;
  for (int i = 0; i < 4; i++) {
    // A stick pushed well off its middle moves its joint, a degree at a time.
    int push = analogRead(STICKS[i]);
    int way = push > 800 ? WAY[i] : push < 220 ? -WAY[i] : 0;
    if (way > 0 || held[i] > 0) want[i] = min(want[i] + 1, MOST[i]);
    if (way < 0 || held[i] < 0) want[i] = max(want[i] - 1, 0);
  }
  for (int i = 0; i < 4; i++) {
    if (angle[i] < want[i]) angle[i]++;
    if (angle[i] > want[i]) angle[i]--;
    joints[i].write(angle[i]);
  }
  delay(20);
}
`,
  // Its wires are tied by hand along the arm, across each joint close to its axis. A point added to lead
  // one round a part stays put while the joint turns, and pulls it tight.
  routed: false,
  // Nothing is scripted: the arm waits to be steered, by its sticks or by its app.
  run: { name: "Steer it", inputs: [], seconds: 9 },
  sticks: [
    {
      name: "Left stick",
      keys: "w a s d",
      up: "f",
      left: "r",
      down: "b",
      right: "l",
      rest: "y x",
      does: "A D turn the waist, W S move the shoulder",
    },
    {
      name: "Right stick",
      keys: "ArrowUp ArrowLeft ArrowDown ArrowRight",
      up: "u",
      left: "o",
      down: "d",
      right: "c",
      rest: "z w",
      does: "Left and right close and open the claw, up and down bend the elbow",
    },
  ],
  app: [["Pick up or let go", "p"]],
};
