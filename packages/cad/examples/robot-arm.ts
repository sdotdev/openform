// The robot arm of "Surprise me": it turns at the waist, bends at the shoulder and the
// elbow, and picks things up with two jaws. z is up, the arm reaches towards x. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";
import { type Tie, tied } from "./tied.ts";

// A servo's shaft, which its shape has along z, turned to point along y.
const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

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
    .translate([70, 89, ${pivot}]);
  const bar = cad.makeBox([70, 85, ${pivot - 1.5}], [110, 89, ${pivot + 1.5}]);
  const tip = cad.makeBox([103, 85, ${toMiddle === -1 ? 116.25 : 110}], [110, 89, ${toMiddle === -1 ? 122 : 115.75}]);
  // A hole for the ${toMiddle === -1 ? "servo's shaft" : "pin, with room to turn"}. It has eight sides, as a round one is slow to simulate.
  const hole = ${eight(toMiddle === -1 ? 2.5 : 1.7, pivot, 84, toMiddle === -1 ? 87.5 : 91)};
  return [{ shape: gear.fuse(bar).fuse(tip).cut(hole), name: "${name}", colour: "#f08a24" }];
}
`;

// A stick pushed to one end for a while, and let go: its spring takes it back to the middle.
const push = (at: number, stick: string, axis: "x" | "y", share: number, held: number) =>
  [
    [at, share],
    [Number((at + held).toFixed(3)), 0.5],
  ].map(([at_seconds, to]) => ({
    at_seconds: at_seconds as number,
    input: { input: "dial" as const, instance_id: stick, axis, share: to as number },
  }));

// Where the servos' wires run, from each servo back to the base. They cross each joint close to its axis, so that
// turning it hardly pulls them, and are tied along the arm between. `x` sets them side by side.
const acrossWaist = (x: number): Tie[] => [[[x - 4, 24, 42], "turntable"], [[x - 4, 24, 20]], [[x - 4, 42, 12]]];
const fromElbow = (x: number): Tie[] => [
  [[x, 25, 116], "upper-arm"],
  [[x, 25, 70], "upper-arm"],
  [[x, 26, 56], "turntable"],
  ...acrossWaist(x),
];
const fromGripper = (x: number): Tie[] => [
  [[55, 60, 132 + x], "forearm"],
  [[10, 60, 132 + x], "forearm"],
  [[x, 60, 122], "upper-arm"],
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

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno: the remote's sticks are pushed and the arm follows. In the run, drag a stick or hold the button yourself.
2. Ask for a change, such as a longer forearm or a different grip.

## How you work it

- **The hand remote:** two joysticks on a cable. The left one turns the waist and moves the shoulder, the right one the elbow and the gripper. Press the left stick to pick up or let go.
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
  const plate = cad.makeBox([-80, -90, 0], [100, 70, 4]);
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
      code: `// The plate on the waist servo's shaft, with the seat of the shoulder's servo. All sizes are in mm.
function main(cad) {
  const disc = cad.makeBox([-22, -22, 33.5], [22, 22, 38]);  // flat sides: a turning round face is slow to simulate
  const seat = cad.makeBox([-21.2, -14, 38], [10.8, 4, 51.8]);
  return [{ shape: disc.fuse(seat), name: "Turntable", colour: "#2f55b8" }];
}
`,
    },
    {
      id: "upper-arm",
      name: "Upper arm",
      code: `// From the shoulder's shaft up to the elbow. All sizes are in mm.
function main(cad) {
  const bar = cad.makeBox([-7, 15.5, 51], [7, 22, 129]);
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
  const bar = cad.makeBox([-7, 51.5, 116], [76, 58, 128]);
  const drop = cad.makeBox([64, 53, 106], [76, 58, 116]);
  const rail = cad.makeBox([64, 58, 106], [76, 83, 115.8]);  // the servo lies on it
  const plate = cad.makeBox([64, 83, 104], [76, 84.5, 113]);
  const pin = ${eight(1.5, 110, 84.5, 89.2)};
  // Its head keeps the jaw on.
  const head = ${eight(2.6, 110, 89.2, 90.5)};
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
    ["shoulder-servo", "servo-sg90", "Shoulder servo", [0, -14, 58], SHAFT_ALONG_Y],
    ["elbow-servo", "servo-sg90", "Elbow servo", [0, 22, 122], SHAFT_ALONG_Y],
    ["gripper-servo", "servo-sg90", "Gripper servo", [70, 58, 122], SHAFT_ALONG_Y],
    ["battery", "battery-4aa-nimh", "Batteries for the servos", [-50, 36, 4]],
    ["button", "push-button", "Pick up button", [70, 40, 7.5]],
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
      about: [0, 19, 58],
      axis: [0, 1, 0],
      range: [0, 35],
    },
    {
      id: "elbow",
      name: "Elbow",
      motor: "elbow-servo",
      child: "forearm",
      about: [0, 55, 122],
      axis: [0, 1, 0],
      range: [0, 30],
    },
    {
      id: "grip",
      name: "Gripper",
      motor: "gripper-servo",
      child: "jaw-1",
      about: [70, 87, 122],
      axis: [0, -1, 0],
      range: [0, 30],
    },
    {
      id: "grip-2",
      name: "Lower jaw",
      follows: ["grip", 1],
      child: "jaw-2",
      about: [70, 87, 110],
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
// Left stick: waist, shoulder. Right stick: elbow, gripper.
const int STICKS[4] = {A0, A1, A2, A3};
const int PINS[4] = {9, 10, 11, 5};
const int MOST[4] = {90, 35, 30, 30};

Servo joints[4];
int angle[4] = {0, 0, 0, 30};
int want[4] = {0, 0, 0, 30};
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
  bool down = digitalRead(BUTTON) == LOW || digitalRead(STICK_PRESS) == LOW;
  if (down && !wasDown) {
    holding = !holding;
    if (holding) aim(45, 35, 30, 0);
    else aim(0, 0, 0, 30);
    Serial.println(holding ? F("Picking up") : F("Letting go"));
  }
  wasDown = down;
  // The app on the computer sends one letter for each step of a joint.
  int command = Serial.read();
  const char letters[] = "lrbfudoc";
  for (int i = 0; i < 8; i++) {
    if (command == letters[i]) {
      int joint = i / 2;
      want[joint] = constrain(want[joint] + (i % 2 ? 30 : -30), 0, MOST[joint]);
    }
  }
  for (int i = 0; i < 4; i++) {
    // A stick pushed well off its middle moves its joint, a degree at a time.
    int push = analogRead(STICKS[i]);
    if (push > 800) want[i] = min(want[i] + 1, MOST[i]);
    if (push < 220) want[i] = max(want[i] - 1, 0);
  }
  for (int i = 0; i < 4; i++) {
    if (angle[i] < want[i]) angle[i]++;
    if (angle[i] > want[i]) angle[i]--;
    joints[i].write(angle[i]);
  }
  delay(20);
}
`,
  // The remote's sticks are pushed, each let go again, and then the button: what moves the arm is seen.
  run: {
    name: "Steer it with the sticks, then press the button",
    inputs: [
      // The elbow goes first: turned or leant with a straight arm, the gripper's wire is pulled tight.
      ...push(0.5, "stick-right", "x", 1, 0.6),
      ...push(1.3, "stick-left", "x", 1, 0.9),
      ...push(2.4, "stick-left", "y", 1, 0.6),
      ...push(3.3, "stick-right", "y", 0, 0.6),
      ...push(4.1, "stick-right", "y", 1, 0.6),
      ...push(4.9, "stick-left", "x", 0, 0.9),
      { at_seconds: 6.1, input: { input: "press", instance_id: "button" } },
      { at_seconds: 6.4, input: { input: "let_go", instance_id: "button" } },
    ],
    seconds: 9,
  },
  app: [
    ["Turn left", "l"],
    ["Turn right", "r"],
    ["Shoulder back", "b"],
    ["Shoulder forward", "f"],
    ["Elbow up", "u"],
    ["Elbow down", "d"],
    ["Close", "o"],
    ["Open", "c"],
  ],
};
