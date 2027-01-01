// The car of "Surprise me", built as in Lee Curiosity's "Remote Control Car Using Arduino
// for Beginners" (https://www.youtube.com/watch?v=Cw3SF7lulDo): one printed plate, four gear
// motors under it on metal brackets with bought wheels, an L298N, an Uno, two 18650 cells
// with a switch, and a receiver for an infrared remote. z is up, x is ahead. Sizes are in mm.
import { known } from "../../library/src/index.ts";
import type { Definition } from "../tests/make-examples.test.ts";

type Point = [number, number, number];
type Turn = [number, number, number, number];
const HALF_TURN_X: Turn = [1, 0, 0, 0];
const HALF_TURN_Y: Turn = [0, 1, 0, 0];
const HALF_TURN_Z: Turn = [0, 0, 1, 0];
const STRAIGHT: Turn = [0, 0, 0, 1];
/** A quarter turn to the right, seen from above. */
const QUARTER_RIGHT: Turn = [0, 0, -Math.SQRT1_2, Math.SQRT1_2];
/** A quarter turn to the left, seen from above. */
const QUARTER_LEFT: Turn = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
/** The axles are this far ahead of and behind the middle, and the wheels this far out. */
const AXLE_X = 70;
const WHEEL_Y = 61;

// Each corner, with which way it is from the middle and how its motor is turned, so that its
// shaft points out and its case towards the middle.
const CORNERS = [
  { id: "rear-left", x: -1, y: 1, turn: STRAIGHT, z: 20.5 },
  { id: "rear-right", x: -1, y: -1, turn: HALF_TURN_X, z: 42.5 },
  { id: "front-left", x: 1, y: 1, turn: HALF_TURN_Y, z: 42.5 },
  { id: "front-right", x: 1, y: -1, turn: HALF_TURN_Z, z: 20.5 },
];
const called = (id: string) => `${id[0]?.toUpperCase()}${id.slice(1)}`.replace("-", " ");
const corners = (kind: string) => CORNERS.map((c) => `${kind}-${c.id}`);

const motorWires = [
  ["driver.out_3", "motor-rear-left.a", "red"],
  ["driver.out_4", "motor-rear-left.b", "black"],
  ["driver.out_3", "motor-front-left.a", "red"],
  ["driver.out_4", "motor-front-left.b", "black"],
  // The right motors face the other way, so their leads are swapped for all four to drive ahead.
  ["driver.out_1", "motor-rear-right.b", "black"],
  ["driver.out_2", "motor-rear-right.a", "red"],
  ["driver.out_1", "motor-front-right.b", "black"],
  ["driver.out_2", "motor-front-right.a", "red"],
] as const;
/** The shield carries every pin of the Uno up to the tops of its own rows, this high over the Uno. */
const ON_SHIELD = Object.fromEntries(
  (known("arduino-uno-r3")?.figures.pins ?? []).flatMap((pin) =>
    pin.place?.state === "known" ? [[pin.id, [pin.place.at_mm[0], pin.place.at_mm[1], 23] as Point]] : [],
  ),
);
/** From an obstacle sensor under the front, up through its hole ahead of the Uno. */
const fromEye = (y: number): Point[] => [
  [82, y, 41],
  [82, y, 74],
];
/** From the sensor on the servo, down behind it and under its bracket. */
const fromSonar = (y: number): Point[] => [
  [94.6, y, 73],
  [80, y, 73],
];
/** From the remote's receiver at the back, over the driver. */
const fromReceiver = (y: number): Point[] => [
  [-46, y, 70],
  [20, y, 72],
];
/** From a motor's tab under the plate, up through the hole on its side, to the terminals on the driver's side. */
const toTerminal = (side: number, x: number): Point[] => [
  [x, side * 25, 61],
  [24.5, side * 25, 61],
  [24.5, side * 25, 40],
  [0, side * 22, 38],
];

export const car: Definition = {
  key: "car",
  name: "Car",
  tagline: "A four-wheel car that you drive",
  summary:
    "A four-wheel Arduino car that you drive with an infrared remote or from its app. Four bought gear motors and wheels, an L298N, an Uno with a sensor shield and a 5 V converter for the servo, a distance sensor that looks left and right, two obstacle sensors and two 18650 cells on one printed plate.",
  brand: { tagline: "Yours to drive", shape: "hexagon", letters: "CA", ink: "#14406e", paper: "#f4f1ea" },
  brief: `# Car

A four-wheel car that you drive yourself. Only its plate is printed. Four gear motors hang under it on metal brackets and turn bought wheels. It steers by turning the two sides at different speeds, so it can also spin on the spot.

1. Open **Model** and press **Start**.
2. Hold **W A S D** or the arrow keys, or the buttons of its app. **Drive itself** lets it find its own way.
3. Or use its remote: 2 is ahead, 8 back, 4 left, 6 right and 5 stops. It moves while you hold a key. Play lets it drive itself.
4. The switch cuts all power.

Driving itself, it goes ahead until the distance sensor or an obstacle sensor sees something close, looks left and right, and turns to the side with more room.

## How you work it

- In openform: hold a button or a key, and let go to stop.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. The cable holds a real car back, so do that with its wheels off the table.

## How it is powered

Two 18650 cells feed the motor driver through the switch, and the driver's own 5 V feeds the Uno and the sensors. A small converter gives the servo a 5 V of its own. Charge the cells in a charger, not in the car.

The **Guide** under Build shows how to put it together, as in Lee Curiosity's video "Remote Control Car Using Arduino for Beginners" (https://www.youtube.com/watch?v=Cw3SF7lulDo). Nothing is soldered, and there is no breadboard.

This is an example that came with openform.`,
  use: "Put two charged 18650 cells in the holder, turn the switch on, set the car on the floor and point the remote at it.",
  chassis: {
    name: "Chassis",
    code: `// The car's one printed plate: bosses for the two boards, a tower that the switch pushes
// into, a slotted block for the remote's receiver and holes for the obstacle sensors' wires. All sizes are in mm, z is up, x is ahead.
function main(cad) {
  const box = (x0, y0, z0, x1, y1, z1) => cad.makeBox([x0, y0, z0], [x1, y1, z1]);
  const post = (x, y) => cad.makeCylinder(3.5, 3, [x, y, 46]).cut(cad.makeCylinder(1.6, 3, [x, y, 46]));
  // Narrow enough that each tyre turns 3.5 mm clear of it.
  let plate = box(-100, -43, 43, 100, 43, 46);
  // The holes that the motors' wires come up through.
  for (const y of [-32, 24]) plate = plate.cut(box(21.5, y, 43, 27.5, y + 8, 46));
  // The screws of the four brackets.
  for (const x of [-69, -55, 55, 69]) for (const y of [-19.6, 19.6]) plate = plate.cut(cad.makeCylinder(1.6, 3, [x, y, 43]));
  plate = plate.fuse(box(-22, 32, 46, -6, 43, 58)).cut(box(-19.9, 33.6, 50, -8.1, 41.4, 58));
  // The switch's wires leave its tower low down.
  plate = plate.cut(box(-19, 32, 50, -9, 33.6, 53));
  plate = plate.fuse(box(-54, -42, 46, -38, -22, 52)).cut(box(-49, -33, 46, -43, -31, 52));
  // The holes that the obstacle sensors' wires come up through.
  for (const y of [-13, 6]) plate = plate.cut(box(81, y, 43, 84, y + 7, 46));
  // Bosses under the corners of the driver and under the Uno's screw holes.
  for (const x of [-18.5, 18.5]) for (const y of [-18.5, 18.5]) plate = plate.fuse(post(x, y));
  for (const [x, y] of [[30.5, 17], [78.8, 15.8], [35.6, -35], [63.6, -35]]) plate = plate.fuse(post(x, y));
  return [{ shape: plate, name: "PLA", colour: "#7a4a35" }];
}
`,
  },
  // id, library entry, name, where, turn
  pieces: [
    ...CORNERS.map((c): [string, string, string, Point, Turn] => [
      `motor-${c.id}`,
      "motor-tt",
      `${called(c.id)} motor`,
      [c.x * AXLE_X, c.y * 35, c.z],
      c.turn,
    ]),
    ...CORNERS.map((c): [string, string, string, Point] => [
      `wheel-${c.id}`,
      "wheel-tt",
      `${called(c.id)} wheel`,
      [c.x * AXLE_X, c.y * WHEEL_Y, 31.5],
    ]),
    ...CORNERS.map((c): [string, string, string, Point, Turn] => [
      `bracket-${c.id}`,
      "bracket-tt",
      `${called(c.id)} bracket`,
      [c.x * 62, c.y * 25.6, 43],
      c.y > 0 ? STRAIGHT : HALF_TURN_Z,
    ]),
    ["battery", "battery-2x18650", "Batteries", [-62, 0, 46]],
    ["switch", "switch-rocker", "Switch", [-14, 37.5, 58]],
    // Its heatsink towards the batteries, so its signal pins face the Uno.
    ["driver", "driver-l298n", "Motor driver", [0, 0, 49], QUARTER_LEFT],
    ["board", "arduino-uno-r3", "Uno", [28, 31, 49], QUARTER_RIGHT],
    ["receiver", "ir-receiver-vs1838b", "Remote receiver", [-46, -32, 52]],
    ["shield", "shield-sensor-v5", "Sensor shield", [28, 31, 49], QUARTER_RIGHT],
    ["converter", "buck-5v", "5 V converter", [-72, 32.5, 46]],
    ["neck", "servo-sg90", "Neck servo", [91, 0, 46], QUARTER_LEFT],
    ["sonar-bracket", "bracket-sonar", "Sensor bracket", [91, 0, 75.5]],
    ["sonar", "distance-hc-sr04", "Distance sensor", [95.6, 0, 77.5]],
    ["eye-left", "ir-obstacle", "Left obstacle sensor", [100, 9.5, 43]],
    ["eye-right", "ir-obstacle", "Right obstacle sensor", [100, -9.5, 43]],
  ],
  on: { shield: "board", ...Object.fromEntries(CORNERS.map((c) => [`motor-${c.id}`, `bracket-${c.id}`])), sonar: "sonar-bracket" },
  // The sensor is drawn looking ahead, which is the middle of the servo's travel.
  turns: [
    {
      id: "neck-turn",
      name: "Neck",
      motor: "neck",
      child: "sonar-bracket",
      about: [91, 0, 75.5],
      axis: [0, 0, 1],
      range: [-90, 90],
      offset: -90,
      start: 0,
    },
  ],
  wheels: CORNERS.map((c) => ({
    id: c.id,
    motor: `motor-${c.id}`,
    wheel: `wheel-${c.id}`,
    about: [c.x * AXLE_X, c.y * WHEEL_Y, 31.5],
    mirrored: c.y < 0,
  })),
  // Pins that the library does not place, in the space of each part's shape.
  places: {
    motor: { a: [59, 6, 11.25], b: [59, -6, 11.25] },
    battery: { plus: [39, 8, 10], minus: [39, -8, 10] },
    driver: {
      out_1: [-17.5, -2.5, 12],
      out_2: [-17.5, 2.5, 12],
      out_3: [17.5, 2.5, 12],
      out_4: [17.5, -2.5, 12],
      motor_power: [-14.5, -17.5, 12],
      ground: [-9.5, -17.5, 12],
      power: [-4.5, -17.5, 12],
      enable_a: [2.5, -18.3, 10],
      in_1: [5.04, -18.3, 10],
      in_2: [7.58, -18.3, 10],
      in_3: [10.12, -18.3, 10],
      in_4: [12.66, -18.3, 10],
      enable_b: [15.2, -18.3, 10],
    },
    board: ON_SHIELD,
    neck: { ground: [-19.5, -1.2, 3.7], power: [-19.5, 0, 3.7], signal: [-19.5, 1.2, 3.7] },
    sonar: { vcc: [-1, -3.8, 1.5], trig: [-1, -1.3, 1.5], echo: [-1, 1.3, 1.5], ground: [-1, 3.8, 1.5] },
  },
  // from, to, colour. The two motors of a side share that side's output.
  wires: [
    // The switch is part of the case's red lead.
    [
      "battery.plus",
      "switch.in",
      "red",
      [
        [-22, 28, 52],
        [-17, 28, 50.5],
      ],
    ],
    [
      "switch.out",
      "driver.motor_power",
      "red",
      [
        [-11, 28, 50.5],
        [-6, 30, 62],
        [25, 28, 66],
        [25, -14.5, 66],
      ],
    ],
    [
      "battery.minus",
      "driver.ground",
      "black",
      [
        [-22, -26, 58],
        [24, -26, 62],
        [24, -9.5, 62],
      ],
    ],
    ["driver.ground", "board.gnd-1", "black"],
    ["driver.power", "board.5v", "red"],
    // The two caps that the module comes with, which keep both sides enabled.
    ["driver.power", "driver.enable_a", "orange"],
    ["driver.power", "driver.enable_b", "orange"],
    ["board.d3", "driver.in_1", "blue"],
    ["board.d5", "driver.in_2", "blue"],
    ["board.d6", "driver.in_3", "white"],
    ["board.d9", "driver.in_4", "white"],
    ["receiver.signal", "board.d8", "yellow", fromReceiver(-31)],
    ["receiver.vcc", "board.5v", "red", fromReceiver(-33)],
    ["receiver.ground", "board.gnd-2", "black", fromReceiver(-35)],
    ["neck.signal", "board.d10", "orange"],
    ["neck.power", "converter.out_plus", "red"],
    ["switch.out", "converter.in_plus", "red"],
    ["converter.in_minus", "battery.minus", "black"],
    ["converter.out_minus", "board.gnd-3", "black"],
    ["neck.ground", "board.gnd-3", "black"],
    ["sonar.vcc", "board.5v", "red", fromSonar(-3.8)],
    ["sonar.trig", "board.d11", "green", fromSonar(-1.3)],
    ["sonar.echo", "board.d12", "yellow", fromSonar(1.3)],
    ["sonar.ground", "board.gnd-3", "black", fromSonar(3.8)],
    ["eye-left.out", "board.a0", "white", fromEye(8)],
    ["eye-left.vcc", "board.5v", "red", fromEye(9.5)],
    ["eye-left.ground", "board.gnd-1", "black", fromEye(11)],
    ["eye-right.out", "board.a1", "blue", fromEye(-11)],
    ["eye-right.vcc", "board.5v", "red", fromEye(-9.5)],
    ["eye-right.ground", "board.gnd-2", "black", fromEye(-8)],
    ...motorWires.map(([from, to, colour]): [string, string, string, Point[]] => {
      const side = to.includes("left") ? 1 : -1;
      // The driver's output is on the side of the motors that it turns.
      return [from, to, colour, toTerminal(side, from === "driver.out_3" || from === "driver.out_2" ? -2.5 : 2.5)];
    }),
  ],
  steps: [
    {
      slug: "print",
      title: "Print the chassis",
      instruction: "Print the chassis. It takes about 7 hours. Set it on the table.",
      pieces: ["chassis"],
    },
    {
      slug: "motors",
      title: "Put the wheels on and the motors under the chassis",
      instruction:
        "Push a wheel onto each motor. Screw each motor under the chassis on its bracket, wheel outwards and metal end towards the middle.",
      more: "The flat sides of the shaft line up with the wheel's hub. Turn the chassis over and push 2 screws down through it into each bracket, then 2 through the bracket into the motor.",
      pieces: [...corners("motor"), ...corners("wheel"), ...corners("bracket")],
    },
    {
      slug: "leads",
      title: "Join each side's leads and push in the switch",
      instruction:
        "On each side, twist the two red leads together and the two black ones, and feed the pair up through that side's hole. Then click the switch into its tower.",
      more: "The switch comes already wired into the battery case's red lead. It needs no screws. Leave it off.",
      pieces: ["switch"],
    },
    {
      slug: "eyes",
      title: "Screw on the two obstacle sensors",
      instruction: "Screw the two obstacle sensors under the front, side by side, their lights facing ahead.",
      more: "Feed each one's jumpers up through the hole behind it.",
      pieces: ["eye-left", "eye-right"],
    },
    {
      slug: "driver",
      title: "Screw down the battery case and the motor driver",
      instruction:
        "Screw the empty battery case down at the back. Screw the driver down in front of it, its heatsink towards the batteries.",
      more: "Right way up now. The case's 2 screws go through holes inside it, with nuts underneath. Drop a nut into each of the driver's four bosses first, with tweezers if it helps. Leave the two small caps on ENA and ENB.",
      pieces: ["battery", "driver"],
      wires: ["driver.power>driver.enable_a", "driver.power>driver.enable_b", "battery.plus>switch.in"],
    },
    {
      slug: "driver-power",
      title: "Wire the power into the driver",
      instruction: "The red wire from the switch goes into 12V and the battery case's black wire into GND.",
      more: "Loosen each screw terminal, push the bare wire in and tighten it.",
      wires: ["switch.out>driver.motor_power", "battery.minus>driver.ground"],
    },
    {
      slug: "driver-motors",
      title: "Wire the motors into the driver",
      instruction:
        "Put the right side's pair into OUT1 and OUT2 and the left side's into OUT3 and OUT4, as the colours show.",
      more: "If one side later turns backwards, swap its two wires here.",
      wires: motorWires.map(([from, to]) => `${from}>${to}`),
    },
    {
      slug: "uno",
      title: "Screw down the Uno",
      instruction: "Screw the Uno down on its bosses at the front, its USB socket facing out to the side.",
      more: "Use nuts in the bosses.",
      pieces: ["board"],
    },
    {
      slug: "shield",
      title: "Push the sensor shield onto the Uno",
      instruction: "Line the shield's pins up with the Uno's sockets and press it down until it sits flat.",
      more: "From now on every wire for a pin goes on the shield, which has a 5V and a GND beside each one.",
      pieces: ["shield"],
    },
    {
      slug: "uno-power",
      title: "Power the Uno from the driver",
      instruction: "Join the driver's GND to a GND pin of the Uno, and its 5V to the Uno's 5V pin.",
      more: "Not VIN: that pin needs at least 7 V.",
      wires: ["driver.ground>board.gnd-1", "driver.power>board.5v"],
    },
    {
      slug: "receiver",
      title: "Fit the remote receiver",
      instruction:
        "Push a jumper onto each of the receiver's pins and press it into the slot at the back. S goes to pin 8, the middle to 5V, minus to GND.",
      pieces: ["receiver"],
      wires: ["receiver.signal>board.d8", "receiver.vcc>board.5v", "receiver.ground>board.gnd-2"],
    },
    {
      slug: "eyes-wires",
      title: "Wire the obstacle sensors",
      instruction: "Plug the left sensor's OUT into A0 and the right one's into A1, each with its VCC to V and GND to G.",
      wires: [
        "eye-left.out>board.a0",
        "eye-left.vcc>board.5v",
        "eye-left.ground>board.gnd-1",
        "eye-right.out>board.a1",
        "eye-right.vcc>board.5v",
        "eye-right.ground>board.gnd-2",
      ],
    },
    {
      slug: "converter",
      title: "Fit the 5 V converter",
      instruction:
        "Before you join the servo, power the converter and turn its screw until it gives 5 V. Then fix it at the back and join IN+ to the switch's red, IN− to the battery's black and OUT− to a G on the shield.",
      more: "The servo can take more than the boards' 5 V gives, so it has a 5 V of its own.",
      pieces: ["converter"],
      wires: ["switch.out>converter.in_plus", "converter.in_minus>battery.minus", "converter.out_minus>board.gnd-3"],
    },
    {
      slug: "neck",
      title: "Screw on the servo and put the sensor on it",
      instruction:
        "Screw the servo upright at the front, its wires facing right. Push the bracket onto its shaft and screw the distance sensor to it, looking ahead.",
      more: "Turn the shaft to the middle of its travel before you push the bracket on, so that ahead is ahead.",
      pieces: ["neck", "sonar-bracket", "sonar"],
    },
    {
      slug: "neck-wires",
      title: "Wire the servo and the distance sensor",
      instruction:
        "Join the servo's orange wire to pin 10, its brown to G and its red to the converter's OUT+. Then join the sensor's Trig to pin 11, Echo to pin 12, VCC to V and GND to G.",
      wires: [
        "neck.signal>board.d10",
        "neck.power>converter.out_plus",
        "neck.ground>board.gnd-3",
        "sonar.vcc>board.5v",
        "sonar.trig>board.d11",
        "sonar.echo>board.d12",
        "sonar.ground>board.gnd-3",
      ],
    },
    {
      slug: "signals",
      title: "Wire the Uno to the driver",
      instruction: "Join IN1 to pin 3, IN2 to pin 5, IN3 to pin 6 and IN4 to pin 9.",
      more: "The video's caption says pin 8 for IN4, which is wrong: pin 8 is the receiver's.",
      wires: ["board.d3>driver.in_1", "board.d5>driver.in_2", "board.d6>driver.in_3", "board.d9>driver.in_4"],
    },
    {
      slug: "sketch",
      title: "Put the sketch on the Uno",
      instruction: "Plug the Uno into your computer by USB and upload the sketch from openform.",
      action: { do: "plug", into: "board" },
    },
    {
      slug: "use",
      title: "Power it and drive it",
      instruction:
        "Put two charged 18650 cells in the holder, unplug the USB cable, turn the switch on, set the car on the floor and hold 2 on the remote.",
      action: { do: "test" },
    },
  ],
  sketch: `// A four-wheel car that you drive, with an infrared remote or from its app on a computer.
// Remote: 2 ahead, 8 back, 4 left, 6 right, 5 stop. It moves while a key is held.
// The app sends one letter at a time: F and B drive, X stops driving, L and R steer,
// C steers straight, A drives itself and 0 stops. Play on the remote drives itself too.
#include <Servo.h>
const int IR = 8;
// The distance sensor on its servo, and the obstacle sensors, which read LOW when they see something.
const int NECK = 10, TRIG = 11, ECHO = 12, EYE_LEFT = A0, EYE_RIGHT = A1;
// Closer than this, in cm, it turns away.
const int NEAR = 25;
// IN1 and IN2 turn the right side, IN3 and IN4 the left.
const int IN1 = 3, IN2 = 5, IN3 = 6, IN4 = 9;

int drive = 0, steer = 0;
bool self = false;
Servo neck;
int leftWay = 0, rightWay = 0;
bool byRemote = false;
unsigned long heard = 0;

// 1 is ahead, -1 is back, 0 stops.
void wheels(int left, int right) {
  if (left == leftWay && right == rightWay) return;
  // A motor that is turned round while it still spins pulls far more than the driver can
  // take, so let it run down first.
  if (left * leftWay < 0 || right * rightWay < 0) {
    digitalWrite(IN1, LOW);
    digitalWrite(IN2, LOW);
    digitalWrite(IN3, LOW);
    digitalWrite(IN4, LOW);
    delay(200);
  }
  leftWay = left;
  rightWay = right;
  digitalWrite(IN1, right > 0);
  digitalWrite(IN2, right < 0);
  digitalWrite(IN3, left > 0);
  digitalWrite(IN4, left < 0);
}

// One message of the remote (NEC): the number of a key, or -2 while one is held, or -1.
int remote() {
  if (digitalRead(IR) == HIGH) return -1;
  unsigned long gap = pulseIn(IR, HIGH, 20000UL);
  if (gap > 1800 && gap < 2800) return -2;
  if (gap < 3500 || gap > 5500) return -1;
  unsigned long bits = 0;
  for (int i = 0; i < 32; i++) {
    unsigned long space = pulseIn(IR, HIGH, 5000UL);
    if (!space) return -1;
    if (space > 1000) bits |= 1UL << i;
  }
  return (bits >> 16) & 0xFF;
}

void startSelf() {
  if (self) return;
  self = true;
  byRemote = false;
  // The servo is only powered while it is used, so that its timer does not upset the remote.
  neck.attach(NECK);
  neck.write(90);
}

void stopSelf() {
  if (!self) return;
  self = false;
  neck.write(90);
  delay(200);
  neck.detach();
  drive = steer = 0;
}

void press(int key) {
  if (key == 0x40) {             // play
    startSelf();
    return;
  }
  int d = 0, s = 0;
  if (key == 0x18) d = 1;        // 2
  else if (key == 0x52) d = -1;  // 8
  else if (key == 0x08) s = -1;  // 4
  else if (key == 0x5A) s = 1;   // 6
  else if (key != 0x1C) return;  // 5 stops
  stopSelf();
  drive = d;
  steer = s;
  byRemote = true;
}

void listen() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'A') {
      startSelf();
      Serial.println(c);
      continue;
    }
    if (c == '0' || c == 'F' || c == 'B' || c == 'L' || c == 'R') stopSelf();
    if (c == '0') drive = steer = 0;
    else if (c == 'F') drive = 1;
    else if (c == 'B') drive = -1;
    else if (c == 'X') drive = 0;
    else if (c == 'L') steer = -1;
    else if (c == 'R') steer = 1;
    else if (c == 'C') steer = 0;
    else continue;
    byRemote = false;
    Serial.println(c);
  }
}

void setup() {
  int outputs[] = {IN1, IN2, IN3, IN4};
  for (int pin : outputs) pinMode(pin, OUTPUT);
  pinMode(IR, INPUT);
  // Held low while the servo is not used, so that it does not pick up noise.
  pinMode(NECK, OUTPUT);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(EYE_LEFT, INPUT);
  pinMode(EYE_RIGHT, INPUT);
  Serial.begin(9600);
}

// How far the thing ahead of the sensor is, in cm. Nothing heard is far.
long distance() {
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long echo = pulseIn(ECHO, HIGH, 25000UL);
  return echo ? echo / 58 : 400;
}

// Waits while still hearing the remote and the computer. False when it is no longer driving itself.
bool wait(unsigned long ms) {
  unsigned long until = millis() + ms;
  while (self && millis() < until) {
    listen();
    int key = remote();
    if (key >= 0) press(key);
  }
  return self;
}

// Goes ahead until something is close, then looks both ways and turns to where there is more room.
void findWay() {
  bool left = digitalRead(EYE_LEFT) == LOW, right = digitalRead(EYE_RIGHT) == LOW;
  if (!left && !right && distance() >= NEAR) {
    wheels(1, 1);
    wait(40);
    return;
  }
  wheels(0, 0);
  neck.write(150);
  if (!wait(350)) return;
  long toLeft = distance();
  neck.write(30);
  if (!wait(550)) return;
  long toRight = distance();
  neck.write(90);
  // Back off first, so that its corners clear what it found.
  wheels(-1, -1);
  if (!wait(300)) return;
  if (toLeft > toRight) wheels(-1, 1);
  else wheels(1, -1);
  wait(500);
}

void loop() {
  listen();
  int key = remote();
  if (key != -1) heard = millis();
  if (key >= 0) press(key);
  // A held key is said again about every tenth of a second.
  if (byRemote && millis() - heard > 150) drive = steer = 0;
  if (self) {
    findWay();
    return;
  }
  wheels(constrain(drive + steer, -1, 1), constrain(drive - steer, -1, 1));
}
`,
  run: { name: "Drive it", seconds: 8 },
  app: [
    ["Forward", "F", { release: "X", keys: "w ArrowUp" }],
    ["Left", "L", { release: "C", keys: "a ArrowLeft" }],
    ["Right", "R", { release: "C", keys: "d ArrowRight" }],
    ["Back", "B", { release: "X", keys: "s ArrowDown" }],
    ["Drive itself", "A"],
    ["Stop", "0"],
  ],
};
