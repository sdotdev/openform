// The rocket of "Surprise me": it counts down with a beep and a red light, then a servo's
// gear drives it up its rail by the teeth on its back. z is up, x is towards the rail. Sizes are in mm.

import type { Definition } from "../tests/make-examples.test.ts";
import { along, drawing, gear, rack } from "./gears.ts";

const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// A gear of 16 teeth, module 2.5, is 20 mm to its pitch circle, which moves the rack this far for each degree.
const MODULE = 2.5;
const PITCH = 20;
const MM_PER_DEGREE = (PITCH * Math.PI) / 180;

const teeth = gear(MODULE, 16).map(([x, z]): [number, number] => [x - 41, z + 70]);
// The rack's pitch line touches the gear's, at x = -21. One gap meets the gear's first tooth.
const strip = rack(MODULE, along(MODULE, 70, 12, 99), 12, 99, 8).map(([x, z]): [number, number] => [x - 21, z]);

export const rocket: Definition = {
  key: "rocket",
  name: "Rocket",
  tagline: "Counts down and lifts off",
  summary:
    "A rocket on a launch pad. Press its button and an Arduino Uno counts down with beeps and a red light, then a servo turns a gear that winds the rocket up its rail.",
  brand: { tagline: "Three, two, one", shape: "circle", letters: "RO", ink: "#7a1420", paper: "#f7efe6" },
  brief: `# Rocket

A rocket on a launch pad. Press the button and it counts down: three beeps and three blinks of the red light. Then the white light under it comes on, the gear behind it turns the teeth on its back, and it climbs its rail, waits, and comes back down. It is a model on a lift and does not fly.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Ask for a change, such as a longer countdown.

## How you work it

- **The button:** press it to count down and launch.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servo.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, power the Uno from a USB charger, then press the launch button.",
  chassis: {
    name: "Launch pad",
    code: `// The pad, the rail that guides the rocket and the stand of the gear's servo. All sizes
// are in mm, z is up.
function main(cad) {
  const plate = cad.makeBox([-80, -75, 0], [92, 74, 4]);
  // A T in section, which the rocket's two shoes wrap, so that it can only slide.
  const rail = cad.makeBox([21, -2.5, 4], [26, 2.5, 165]).fuse(cad.makeBox([18, -6, 4], [21, 6, 165]));
  const stand = cad.makeBox([-62.2, -24, 4], [-30.2, -8, 63.8]);
  // A rim under the pad lifts it, so that the legs of the lights do not stand on the table.
  const rim = cad.makeBox([-80, -75, -22], [92, 74, 0]).cut(cad.makeBox([-76, -71, -22], [88, 70, 0]));
  // The engine's light sits in a hole under the rocket.
  const hole = cad.makeCylinder(3.4, 4, [0, 0, 0]);
  return [{ shape: plate.fuse(rail).fuse(stand).fuse(rim).cut(hole), name: "Launch pad", colour: "#5b6270" }];
}
`,
  },
  custom: [
    {
      id: "rocket",
      name: "Rocket",
      code: `// The rocket: teeth down its back, which the gear drives, and two shoes round the rail.
// All sizes are in mm.
function main(cad) {
  const strip = ${drawing(strip)}.sketchOnPlane("XZ", -4).extrude(8);
  const shoe = (z) =>
    cad
      .makeBox([12, -9, z], [22.5, 9, z + 14])
      .cut(cad.makeBox([17.7, -6.3, z], [21.3, 6.3, z + 14]))
      .cut(cad.makeBox([21, -2.8, z], [23, 2.8, z + 14]));
  const body = cad.makeCylinder(14, 88, [0, 0, 12]).fuse(strip).fuse(shoe(20)).fuse(shoe(74));
  const nose = cad.draw([0, 100]).lineTo([14, 100]).lineTo([0, 132]).close().sketchOnPlane("XZ").revolve([0, 0, 1]);
  // A swept fin that starts inside the body, so that it is part of it.
  const fin = (side) =>
    cad.draw([side * 12, 4.2]).lineTo([side * 30, 4.2]).lineTo([side * 30, 14]).lineTo([side * 12, 44]).close()
      .sketchOnPlane("YZ", -2)
      .extrude(4);
  return [
    { shape: body, name: "Body", colour: "#e9ecf2" },
    { shape: nose, name: "Nose", colour: "#d8343c" },
    // Without what is inside the body, or its weight cannot be worked out.
    { shape: fin(1).fuse(fin(-1)).cut(cad.makeCylinder(14, 88, [0, 0, 12])), name: "Fins", colour: "#d8343c" },
  ];
}
`,
    },
    {
      id: "wheel",
      name: "Drive gear",
      code: `// The gear on the servo's shaft, which meshes with the teeth on the rocket's back.
// All sizes are in mm.
function main(cad) {
  const disc = ${drawing(teeth)}.sketchOnPlane("XZ", -5).extrude(10.5);
  // The end of the servo's shaft, which the gear is pressed onto.
  const bore = cad.makeCylinder(2.5, 1.5, [-41, -5.5, 70], [0, 1, 0]);
  const mark = cad.makeBox([-44, -3, 78], [-38, 5, 82]);
  return [{ shape: disc.cut(mark).cut(bore), name: "Gear", colour: "#d9a12b" }];
}
`,
    },
  ],
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [22, -68, 4]],
    ["lift-servo", "servo-sg90", "Lift servo", [-41, -33.5, 70], SHAFT_ALONG_Y],
    ["battery", "battery-4aa-nimh", "Batteries for the servo", [-44, 38, 4]],
    ["button", "push-button", "Launch button", [45, 20, 7.5]],
    ["buzzer", "buzzer-passive", "Buzzer", [72, 20, 8]],
    ["count-light", "led-red-5mm", "Countdown light", [45, 46, 9]],
    ["engine-light", "led-white-5mm", "Engine light", [0, 0, 2]],
    ["resistor-count", "resistor", "Countdown resistor", [72, 46, 4]],
    ["resistor-engine", "resistor", "Engine resistor", [20, 24, 4]],
  ],
  turns: [
    {
      id: "wheel-turn",
      name: "Drive gear",
      motor: "lift-servo",
      child: "wheel",
      about: [-41, 0, 70],
      // So that the side that meets the rack moves up.
      axis: [0, -1, 0],
      range: [0, 150],
    },
    {
      id: "lift",
      name: "Lift off",
      follows: ["wheel-turn", MM_PER_DEGREE],
      slides: true,
      child: "rocket",
      about: [0, 0, 0],
      axis: [0, 0, 1],
      range: [0, 52.5],
    },
  ],
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "lift-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
  },
  wires: [
    ["lift-servo.power", "battery.plus", "red"],
    ["lift-servo.ground", "battery.minus", "black"],
    ["battery.minus", "board.gnd-1", "black"],
    // Round the front of the pad, clear of the rocket.
    [
      "board.d9",
      "lift-servo.signal",
      "orange",
      [
        [20, -55, 30],
        [-50, -55, 40],
      ],
    ],
    ["board.d8", "buzzer.plus", "yellow"],
    ["buzzer.minus", "board.gnd-2", "black"],
    ["board.d6", "resistor-count.a", "yellow"],
    ["resistor-count.b", "count-light.plus", "white"],
    ["count-light.minus", "board.gnd-2", "black"],
    ["board.d7", "resistor-engine.a", "blue"],
    ["resistor-engine.b", "engine-light.plus", "white"],
    ["engine-light.minus", "board.gnd-3", "black"],
    ["board.d2", "button.a1", "green"],
    ["button.b1", "board.gnd-3", "black"],
  ],
  sketch: `// Press the button to launch. Three beeps and blinks count down, then the servo's gear
// gear drives the rocket up its rail, holds it there and brings it back.
#include <Servo.h>

const int BUTTON = 2, COUNT = 6, ENGINE = 7, BUZZER = 8, LIFT = 9;
const int TOP = 150;

Servo lift;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(COUNT, OUTPUT);
  pinMode(ENGINE, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  Serial.begin(9600);
  lift.write(0);
  lift.attach(LIFT, 500, 2400);
}

void launch() {
  for (int n = 3; n > 0; n--) {
    Serial.println(n);
    digitalWrite(COUNT, HIGH);
    tone(BUZZER, 660, 200);
    delay(300);
    digitalWrite(COUNT, LOW);
    delay(300);
  }
  Serial.println(F("Lift off"));
  tone(BUZZER, 1320, 500);
  digitalWrite(ENGINE, HIGH);
  // A degree at a time, so the rocket climbs smoothly.
  for (int angle = 0; angle <= TOP; angle++) {
    lift.write(angle);
    delay(15);
  }
  delay(1500);
  digitalWrite(ENGINE, LOW);
  for (int angle = TOP; angle >= 0; angle--) {
    lift.write(angle);
    delay(20);
  }
}

void loop() {
  // The app on the computer sends L to launch.
  if (digitalRead(BUTTON) == LOW || Serial.read() == 'L') launch();
}
`,
  run: { name: "Press the button and watch it lift off", press: "button", seconds: 10 },
  app: [["Launch", "L"]],
};
