// The desk lamp of "Surprise me": a white light in a shade, on a neck that a servo tilts.
// z is up, the lamp leans towards x. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";
import { type Tie, tied } from "./tied.ts";

// A servo's shaft, which its shape has along z, turned to point along y.
const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const UPSIDE_DOWN: [number, number, number, number] = [1, 0, 0, 0];

// The light's two wires, side by side: out of the top of the shade, back along the arm and down the back of the
// neck, which they move with, and then over the base.
const upNeck = (x: number): Tie[] => [
  [[48 + x, 19, 158], "neck"],
  [[10 + x, 19, 142], "neck"],
  [[x, 24, 132], "neck"],
  [[x, 24, 45], "neck"],
];
const atFoot = (x: number): Tie[] => [[[x, 29, 14]], [[x + 8, 28, 7]]];

export const lamp: Definition = {
  key: "desk-lamp",
  name: "Desk lamp",
  tagline: "Raises its head and lights your desk",
  summary:
    "A desk lamp with a white light in its shade. Press its button and an Arduino Uno bends the neck over the desk with a servo and switches the light on. A knob sets how bright it is.",
  brand: { tagline: "Light where you look", shape: "circle", letters: "LA", ink: "#5b3a08", paper: "#fbf3df" },
  brief: `# Desk lamp

A desk lamp. Press the button and it bends over the desk and lights up. Press it again and it goes dark and stands up. The knob sets how bright it is.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Ask for a change, such as a longer neck or a slow fade.

## How you work it

- **The button:** press it to light the lamp and bend it over the desk, press again to put it out. The knob sets the brightness.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servo.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, power the Uno from a USB charger, then press the lamp button.",
  chassis: {
    name: "Base",
    code: `// The base of the lamp, with a block that holds the neck's servo. All sizes are in mm, z is up.
function main(cad) {
  const plate = cad.makeBox([-58, -80, 0], [105, 52, 4]);
  const block = cad.makeBox([-21.2, -14, 4], [10.8, 4, 23.8]);
  // The neck is held on both sides: by the servo's shaft, and by a pin on a post opposite it.
  const post = cad.makeBox([-5, 23, 4], [5, 26, 36]);
  const pin = cad.drawPolysides(1.624, 8).sketchOnPlane("XY").extrude(2.8).rotate(90, [0, 0, 0], [1, 0, 0]).translate([0, 23, 30]);
  return plate.fuse(block).fuse(post).fuse(pin);
}
`,
  },
  custom: [
    {
      id: "neck",
      name: "Neck and shade",
      code: `// The neck on the servo's shaft, with a hollow shade at its end. All sizes are in mm.
function main(cad) {
  // The hub at its foot is pressed over the end of the servo's shaft.
  const neck = cad
    .makeBox([-5, 13.5, 24], [5, 22, 36])
    .cut(cad.makeCylinder(2.5, 2, [0, 13.5, 30], [0, 1, 0]))
    .fuse(cad.makeBox([-5, 16, 30], [5, 22, 128]))
    .fuse(cad.makeBox([-5, 16, 130], [40, 22, 136]))
    .fuse(cad.makeBox([-5, 16, 122], [5, 22, 136]));
  // The top of the shade is deep enough to hold the light's legs and the ends of its wires.
  const shade = cad
    .makeCylinder(18, 44, [48, 19, 112])
    .cut(cad.makeCylinder(15, 20, [48, 19, 112]))
    .cut(cad.makeCylinder(2.6, 8, [48, 19, 130]))
    .cut(cad.makeCylinder(6, 20, [48, 19, 136]));
  // The hole for the post's pin, which holds the neck from the side away from the servo.
  const hole = cad.drawPolysides(1.84, 8).sketchOnPlane("XY").extrude(4).rotate(90, [0, 0, 0], [1, 0, 0]).translate([0, 22.5, 30]);
  return neck.fuse(shade).cut(hole);
}
`,
    },
  ],
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [30, -64, 4]],
    ["neck-servo", "servo-sg90", "Neck servo", [0, -14, 30], SHAFT_ALONG_Y],
    ["light", "led-white-5mm", "Light", [48, 19, 130.5], UPSIDE_DOWN],
    ["resistor", "resistor", "Resistor", [20, 20, 4]],
    ["battery", "battery-4aa-nimh", "Batteries for the servo", [-22, -46, 4]],
    ["button", "push-button", "Lamp button", [45, 32, 7.5]],
    ["knob", "knob-10k", "Brightness knob", [-36, 32, 4]],
  ],
  on: { light: "neck" },
  last: {
    neck: "Press the neck's hub onto the servo's shaft, then bend the base's post back a little and let its pin click into the hole on the other side.",
  },
  turns: [
    {
      id: "neck-tilt",
      name: "Neck",
      motor: "neck-servo",
      child: "neck",
      about: [0, 19, 30],
      axis: [0, 1, 0],
      range: [0, 35],
    },
  ],
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "neck-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
  },
  wires: [
    ["neck-servo.power", "battery.plus", "red"],
    ["neck-servo.ground", "battery.minus", "black"],
    ["battery.minus", "board.gnd-1", "black"],
    ["board.d9", "neck-servo.signal", "orange"],
    ["board.d6", "resistor.a", "yellow"],
    tied("resistor.b", "light.plus", "white", [...atFoot(2).reverse(), ...upNeck(2).reverse()]),
    tied("light.minus", "board.gnd-2", "black", [...upNeck(-2), ...atFoot(-2), [[22, 10, 7]], [[22, -40, 7]]]),
    ["board.d2", "button.a1", "green"],
    ["button.b1", "board.gnd-3", "black"],
    ["knob.end_1", "board.gnd-3", "black"],
    ["knob.end_2", "board.5v", "red"],
    ["knob.wiper", "board.a0", "blue"],
  ],
  sketch: `// Press the button to switch the lamp on or off. On, the neck bends over the desk and
// the knob sets the brightness.
#include <Servo.h>

const int BUTTON = 2, LIGHT = 6, NECK = 9, KNOB = A0;
const int UP = 0, DOWN = 35;

Servo neck;
bool on = false;
bool wasDown = false;
int angle = UP;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LIGHT, OUTPUT);
  Serial.begin(9600);
  neck.write(angle);
  neck.attach(NECK, 500, 2400);
}

void loop() {
  bool down = digitalRead(BUTTON) == LOW;
  bool was = on;
  if (down && !wasDown) on = !on;
  wasDown = down;
  // The app on the computer sends 1 for on and 0 for off.
  int command = Serial.read();
  if (command == '1') on = true;
  if (command == '0') on = false;
  if (on != was) Serial.println(on ? F("The lamp is on") : F("The lamp is off"));
  // One degree at a time, so the neck moves gently.
  int want = on ? DOWN : UP;
  if (angle < want) angle++;
  if (angle > want) angle--;
  neck.write(angle);
  analogWrite(LIGHT, on ? map(analogRead(KNOB), 0, 1023, 20, 255) : 0);
  delay(20);
}
`,
  run: { name: "Press the button to light the lamp", press: "button", seconds: 4 },
  app: [
    ["Light on", "1"],
    ["Light off", "0"],
  ],
};
