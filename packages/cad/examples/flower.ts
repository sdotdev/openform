// The flower of "Surprise me": one servo opens four geared petals round a light in the
// middle. z is up. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";

const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// The petals' hinges are this far from the middle, and this high.
const OUT = 30;
const HIGH = 80;

// Each petal stands on the side that (x, y) points to, hinged along the tangent there.
const sides: [x: number, y: number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

const petal = ([x, y]: [number, number]) => {
  // A box as wide as half across the tangent, from z low to z high.
  const box = (half: number, low: number, high: number) => {
    const at = (w: number, t: number) => [x * (OUT + t) - y * w, y * (OUT + t) + x * w];
    const [a, b] = [at(-half, -1), at(half, 1)];
    return `cad.makeBox([${Math.min(a[0]!, b[0]!)}, ${Math.min(a[1]!, b[1]!)}, ${low}], [${Math.max(a[0]!, b[0]!)}, ${Math.max(a[1]!, b[1]!)}, ${high}])`;
  };
  return `// One petal: a narrow neck on the hinge and a wide blade above it. All sizes are in mm.
function main(cad) {
  const shape = ${box(8, HIGH, HIGH + 14)}
    .fuse(${box(18, HIGH + 14, HIGH + 44)})
    .fuse(${box(11, HIGH + 44, HIGH + 54)});
  return [{ shape, name: "Petal", colour: "#e8578c" }];
}
`;
};

export const flower: Definition = {
  key: "flower",
  name: "Flower",
  tagline: "Opens its petals and glows",
  summary:
    "A flower with four petals and a light in the middle. Press its button and an Arduino Uno opens the petals with one servo, geared so that they move together.",
  brand: { tagline: "Blooms when asked", shape: "circle", letters: "FL", ink: "#8a1f52", paper: "#fdf1f5" },
  brief: `# Flower

A flower that blooms. Press the button and its four petals open and the light in the middle comes on. Press it again and it closes. One servo turns the first petal, and the other three are geared to it.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Ask for a change, such as more petals or a slower bloom.

## How you work it

- **The button:** press it to open the flower, press again to close it.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware.

## How it is powered

The Uno takes its power from its USB socket: a computer, or a phone charger to use it away from the computer. The four AA cells in the holder power the servo.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use:
    "Put four AA cells in the holder, power the Uno from a USB charger, then press the bloom button.",
  chassis: {
    name: "Pot and stem",
    code: `// The base, the stem and the head that holds the petals' hinges and the servo. All sizes
// are in mm, z is up.
function main(cad) {
  const plate = cad.makeBox([-72, -80, 0], [92, 70, 4]);
  const stem = cad.makeCylinder(8, 66, [0, 0, 4]);
  let head = cad.makeCylinder(34, 3.8, [0, 0, 70]).fuse(cad.makeBox([8, -34, 70], [42, -4, 73.8]));
  for (const [x, y] of [[0, 30], [-30, 0], [0, -30]]) {
    head = head.fuse(cad.makeBox([x - 3, y - 3, 73.8], [x + 3, y + 3, 78.5]));
  }
  const middle = cad.makeCylinder(5, 8.2, [0, 0, 73.8]);
  return [
    { shape: plate, name: "Base", colour: "#a5552f" },
    { shape: stem.fuse(head).fuse(middle), name: "Stem", colour: "#3f8a45" },
  ];
}
`,
  },
  custom: sides.map((side, i) => ({ id: `petal-${i + 1}`, name: `Petal ${i + 1}`, code: petal(side) })),
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [22, -68, 4]],
    ["bloom-servo", "servo-sg90", "Petal servo", [OUT, -33, HIGH], SHAFT_ALONG_Y],
    ["light", "led-white-5mm", "Light", [0, 0, 83]],
    ["resistor", "resistor", "Resistor", [20, 24, 4]],
    ["battery", "battery-4aa-nimh", "Batteries for the servo", [-36, 34, 4]],
    ["button", "push-button", "Bloom button", [55, 30, 7.5]],
  ],
  turns: sides.map(([x, y], i) => ({
    id: i === 0 ? "bloom" : `bloom-${i + 1}`,
    name: `Petal ${i + 1}`,
    ...(i === 0 ? { motor: "bloom-servo" } : { follows: ["bloom", 1] as [string, number] }),
    child: `petal-${i + 1}`,
    about: [x * OUT, y * OUT, HIGH] as [number, number, number],
    axis: [-y, x, 0] as [number, number, number],
    range: [0, 65] as [number, number],
  })),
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
  sketch: `// Press the button to open or close the flower. The servo turns one petal and the
// others are geared to it. The light in the middle shows while it is open.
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
