// The robot arm of "Surprise me": it turns at the waist, bends at the shoulder and the
// elbow, and picks things up with two jaws. z is up, the arm reaches towards x. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";

// A servo's shaft, which its shape has along z, turned to point along y.
const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

export const robotArm: Definition = {
  key: "robot-arm",
  name: "Robot arm",
  tagline: "Turns, reaches and picks things up",
  summary:
    "A robot arm with a waist, a shoulder, an elbow and a gripper, each turned by its own servo. Press its button and an Arduino Uno reaches down and closes the jaws.",
  brand: { tagline: "A hand on your desk", shape: "square", letters: "AR", ink: "#1e3a8a", paper: "#eef2fc" },
  brief: `# Robot arm

A small robot arm with a waist, a shoulder, an elbow and a gripper. Press the button and it reaches down and closes its jaws. Press it again and it stands up and lets go.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. On a real Uno, open \`app/index.html\` in Chrome or Edge, press **Connect** and move each joint from your computer.
3. Ask for a change, such as a longer forearm or a different grip.

This is an example that came with openform.`,
  chassis: {
    name: "Base",
    code: `// The base, on which the waist's servo stands. All sizes are in mm, z is up.
function main(cad) {
  const plate = cad.makeBox([-80, -90, 0], [100, 70, 4]);
  return [{ shape: plate, name: "Base", colour: "#2c3242" }];
}
`,
  },
  custom: [
    {
      id: "turntable",
      name: "Turntable",
      code: `// The plate on the waist servo's shaft, with the seat of the shoulder's servo. All sizes are in mm.
function main(cad) {
  const disc = cad.makeBox([-22, -22, 35], [22, 22, 38]);  // flat sides: a turning round face is slow to simulate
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
  const bar = cad.makeBox([-7, 17, 51], [7, 22, 129]);
  return [{ shape: bar, name: "Upper arm", colour: "#e8eaee" }];
}
`,
    },
    {
      id: "forearm",
      name: "Forearm",
      code: `// From the elbow's shaft forward to the gripper. All sizes are in mm.
function main(cad) {
  const bar = cad.makeBox([-7, 53, 116], [76, 58, 128]);
  return [{ shape: bar, name: "Forearm", colour: "#e8eaee" }];
}
`,
    },
    {
      id: "jaw-1",
      name: "Upper jaw",
      code: `// The jaw on the gripper servo's shaft. All sizes are in mm.
function main(cad) {
  const bar = cad.makeBox([66, 89, 123], [110, 93, 127]);
  const tip = cad.makeBox([103, 89, 123], [110, 100, 127]);
  return [{ shape: bar.fuse(tip), name: "Upper jaw", colour: "#f08a24" }];
}
`,
    },
    {
      id: "jaw-2",
      name: "Lower jaw",
      code: `// The jaw that is geared to the upper one. All sizes are in mm.
function main(cad) {
  const bar = cad.makeBox([66, 94, 117], [110, 100, 121]);
  const tip = cad.makeBox([103, 89, 117], [110, 100, 121]);
  return [{ shape: bar.fuse(tip), name: "Lower jaw", colour: "#f08a24" }];
}
`,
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
  ],
  on: {
    "shoulder-servo": "turntable",
    "elbow-servo": "upper-arm",
    "gripper-servo": "forearm",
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
      about: [70, 91, 122],
      axis: [0, -1, 0],
      range: [0, 30],
    },
    {
      id: "grip-2",
      name: "Lower jaw",
      follows: ["grip", 1],
      child: "jaw-2",
      about: [70, 97, 122],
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
    ["shoulder-servo.power", "battery.plus", "red"],
    ["elbow-servo.power", "battery.plus", "red"],
    ["gripper-servo.power", "battery.plus", "red"],
    ["waist-servo.ground", "battery.minus", "black"],
    ["shoulder-servo.ground", "battery.minus", "black"],
    ["elbow-servo.ground", "battery.minus", "black"],
    ["gripper-servo.ground", "battery.minus", "black"],
    ["battery.minus", "board.gnd-1", "black"],
    ["board.d9", "waist-servo.signal", "orange"],
    ["board.d10", "shoulder-servo.signal", "yellow"],
    ["board.d11", "elbow-servo.signal", "white"],
    ["board.d5", "gripper-servo.signal", "blue"],
    ["board.d2", "button.a1", "green"],
    ["button.b1", "board.gnd-2", "black"],
  ],
  sketch: `// Press the button to reach down and pick up, or to stand up and let go. Four servos
// turn the waist, the shoulder, the elbow and the gripper, a degree at a time.
#include <Servo.h>

const int BUTTON = 2;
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
  Serial.begin(9600);
  for (int i = 0; i < 4; i++) {
    joints[i].write(angle[i]);
    joints[i].attach(PINS[i], 500, 2400);
  }
}

void loop() {
  bool down = digitalRead(BUTTON) == LOW;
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
      want[joint] = constrain(want[joint] + (i % 2 ? 10 : -10), 0, MOST[joint]);
    }
  }
  for (int i = 0; i < 4; i++) {
    if (angle[i] < want[i]) angle[i]++;
    if (angle[i] > want[i]) angle[i]--;
    joints[i].write(angle[i]);
  }
  delay(20);
}
`,
  run: { name: "Press the button and watch it pick up", press: "button", seconds: 4 },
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
