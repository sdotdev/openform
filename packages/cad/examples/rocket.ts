// The rocket of "Surprise me": it counts down with a beep and a red light, then a servo's
// wheel drives it up its rail. z is up, x is towards the rail. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";

const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// A wheel of 20 mm radius moves the rocket this far for each degree.
const MM_PER_DEGREE = (20 * Math.PI) / 180;

export const rocket: Definition = {
  key: "rocket",
  name: "Rocket",
  tagline: "Counts down and lifts off",
  summary:
    "A rocket on a launch pad. Press its button and an Arduino Uno counts down with beeps and a red light, then a servo drives the rocket up its rail.",
  brand: { tagline: "Three, two, one", shape: "circle", letters: "RO", ink: "#7a1420", paper: "#f7efe6" },
  brief: `# Rocket

A rocket on a launch pad. Press the button and it counts down: three beeps and three blinks of the red light. Then the white light under it comes on and it climbs its rail, waits, and comes back down.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Ask for a change, such as a longer countdown.

## How you work it

- **The button:** press it to count down and launch.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servo.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use:
    "Put four AA cells in the holder, power the Uno from a USB charger, then press the launch button.",
  chassis: {
    name: "Launch pad",
    code: `// The pad, the rail that guides the rocket and the stand of the wheel's servo. All sizes
// are in mm, z is up.
function main(cad) {
  const plate = cad.makeBox([-80, -75, 0], [92, 74, 4]);
  const rail = cad.makeBox([19, -4, 4], [23, 4, 165]);
  const stand = cad.makeBox([-62.2, -24, 4], [-30.2, -8, 63.8]);
  return [{ shape: plate.fuse(rail).fuse(stand), name: "Launch pad", colour: "#5b6270" }];
}
`,
  },
  custom: [
    {
      id: "rocket",
      name: "Rocket",
      code: `// The rocket, with a flat strip up its back that the wheel drives. All sizes are in mm.
function main(cad) {
  const body = cad.makeCylinder(14, 88, [0, 0, 12]).fuse(cad.makeBox([-18, -4, 12], [-12, 4, 100]));
  const nose = cad.draw([0, 100]).lineTo([14, 100]).lineTo([0, 132]).close().sketchOnPlane("XZ").revolve([0, 0, 1]);
  const fin = (side) => cad.makeBox([-2, side > 0 ? 14.2 : -28, 6], [2, side > 0 ? 28 : -14.2, 34]);
  return [
    { shape: body, name: "Body", colour: "#e9ecf2" },
    { shape: nose, name: "Nose", colour: "#d8343c" },
    { shape: fin(1).fuse(fin(-1)), name: "Fins", colour: "#d8343c" },
  ];
}
`,
    },
    {
      id: "wheel",
      name: "Drive wheel",
      code: `// The wheel on the servo's shaft, with a mark so that its turning shows. All sizes are in mm.
function main(cad) {
  // Sixteen flat sides, so that the simulation can check it quickly.
  const at = (n) => [-41 + 20 * Math.cos((n * Math.PI) / 8), 70 + 20 * Math.sin((n * Math.PI) / 8)];
  let rim = cad.draw(at(0));
  for (let n = 1; n < 16; n++) rim = rim.lineTo(at(n));
  const disc = rim.close().sketchOnPlane("XZ", -5).extrude(8);
  const hole = cad.makeBox([-44, -3, 79], [-38, 5, 85]);
  return [{ shape: disc.cut(hole), name: "Wheel", colour: "#2f3440" }];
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
    ["engine-light", "led-white-5mm", "Engine light", [0, -36, 9]],
    ["resistor-count", "resistor", "Countdown resistor", [72, 46, 4]],
    ["resistor-engine", "resistor", "Engine resistor", [20, 24, 4]],
  ],
  turns: [
    {
      id: "wheel-turn",
      name: "Drive wheel",
      motor: "lift-servo",
      child: "wheel",
      about: [-41, 0, 70],
      axis: [0, 1, 0],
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
  sketch: `// Press the button to launch. Three beeps and blinks count down, then the servo's wheel
// drives the rocket up its rail, holds it there and brings it back.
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
