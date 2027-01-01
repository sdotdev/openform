// The car of "Surprise me", built as in Lee Curiosity's "Remote Control Car Using Arduino
// for Beginners" (https://www.youtube.com/watch?v=Cw3SF7lulDo): one printed plate, four gear
// motors under it on metal brackets with bought wheels, an L298N, an Uno, two 18650 cells
// with a switch, and a receiver for an infrared remote. z is up, x is ahead. Sizes are in mm.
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
    "A four-wheel Arduino car that you drive with an infrared remote or from its app. Four bought gear motors and wheels, an L298N, an Uno and two 18650 cells on one printed plate.",
  brand: { tagline: "Yours to drive", shape: "hexagon", letters: "CA", ink: "#14406e", paper: "#f4f1ea" },
  brief: `# Car

A four-wheel car that you drive yourself. Only its plate is printed. Four gear motors hang under it on metal brackets and turn bought wheels. It steers by turning the two sides at different speeds, so it can also spin on the spot.

1. Open **Model** and press **Start**.
2. Hold **W A S D** or the arrow keys, or the buttons of its app.
3. Or use its remote: 2 is ahead, 8 back, 4 left, 6 right and 5 stops. It moves while you hold a key.

## How you work it

- In openform: hold a button or a key, and let go to stop.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. The cable holds a real car back, so do that with its wheels off the table.

## How it is powered

Two 18650 cells feed the motor driver through the switch, and the driver's own 5 V feeds the Uno. Charge the cells in a charger, not in the car.

The **Guide** under Build shows how to put it together, as in Lee Curiosity's video "Remote Control Car Using Arduino for Beginners" (https://www.youtube.com/watch?v=Cw3SF7lulDo). Nothing is soldered, and there is no breadboard.

This is an example that came with openform.`,
  use: "Put two charged 18650 cells in the holder, turn the switch on, set the car on the floor and point the remote at it.",
  chassis: {
    name: "Chassis",
    code: `// The car's one printed plate: bosses for the two boards, a tower that the switch pushes
// into and a slotted block for the remote's receiver. All sizes are in mm, z is up, x is ahead.
function main(cad) {
  const box = (x0, y0, z0, x1, y1, z1) => cad.makeBox([x0, y0, z0], [x1, y1, z1]);
  const post = (x, y) => cad.makeCylinder(3.5, 3, [x, y, 46]).cut(cad.makeCylinder(1.6, 3, [x, y, 46]));
  let plate = box(-100, -45, 43, 100, 45, 46);
  // The holes that the motors' wires come up through.
  for (const y of [-32, 24]) plate = plate.cut(box(21.5, y, 43, 27.5, y + 8, 46));
  // The screws of the four brackets.
  for (const x of [-69, -55, 55, 69]) for (const y of [-19.6, 19.6]) plate = plate.cut(cad.makeCylinder(1.6, 3, [x, y, 43]));
  plate = plate.fuse(box(-22, 34, 46, -6, 45, 58)).cut(box(-19.9, 35.6, 50, -8.1, 43.4, 58));
  plate = plate.fuse(box(86, -10, 46, 98, 10, 52)).cut(box(89, -1, 46, 95, 1, 52));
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
    ["switch", "switch-rocker", "Switch", [-14, 39.5, 58]],
    // Its heatsink towards the batteries, so its signal pins face the Uno.
    ["driver", "driver-l298n", "Motor driver", [0, 0, 49], QUARTER_LEFT],
    ["board", "arduino-uno-r3", "Uno", [28, 31, 49], QUARTER_RIGHT],
    ["receiver", "ir-receiver-vs1838b", "Remote receiver", [92, 0, 52]],
  ],
  on: Object.fromEntries(CORNERS.map((c) => [`motor-${c.id}`, `bracket-${c.id}`])),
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
  },
  // from, to, colour. The two motors of a side share that side's output.
  wires: [
    // The switch is part of the case's red lead.
    [
      "battery.plus",
      "driver.motor_power",
      "red",
      [
        [-22, 28, 56],
        [-6, 32, 62],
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
    ["receiver.signal", "board.d8", "yellow"],
    ["receiver.vcc", "board.5v", "red"],
    ["receiver.ground", "board.gnd-2", "black"],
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
      slug: "wheels",
      title: "Push the wheels onto the motors",
      instruction:
        "Push each wheel onto a motor's shaft until it stops. The flat sides of the shaft line up with the hub. No screws.",
      pieces: [...corners("motor"), ...corners("wheel")],
    },
    {
      slug: "motors",
      title: "Screw the motors under the chassis",
      instruction:
        "Turn the chassis over. Hold each motor under it with its bracket, wheel outwards and its metal end towards the middle. Push 2 screws down through the chassis into each bracket, and 2 through the bracket into the motor.",
      pieces: corners("bracket"),
    },
    {
      slug: "motor-wires",
      title: "Join the motors of each side",
      instruction:
        "On each side, twist the front and back motors' red leads together, and their black leads together. Feed each side's pair up through the hole in the chassis on that side.",
      pieces: corners("motor"),
    },
    {
      slug: "battery",
      title: "Screw down the battery case",
      instruction:
        "With the chassis the right way up, set the empty battery case at the back. Push 2 screws down through the holes inside it and through the chassis, and tighten nuts onto them underneath.",
      pieces: ["battery"],
    },
    {
      slug: "switch",
      title: "Push in the switch",
      instruction:
        "The switch comes wired into the battery case's red lead. Push it into the top of its tower until it clicks. No screws. Set it to off.",
      pieces: ["switch"],
    },
    {
      slug: "driver",
      title: "Screw down the motor driver",
      instruction:
        "Drop a nut into each of the four bosses in front of the battery case, with tweezers if it helps. Set the driver on them with its heatsink towards the batteries, and screw it down. Leave its two small caps on ENA and ENB.",
      pieces: ["driver"],
      wires: ["driver.power>driver.enable_a", "driver.power>driver.enable_b"],
    },
    {
      slug: "driver-power",
      title: "Wire the power into the driver",
      instruction:
        "Loosen each screw terminal, push the bare wire in and tighten it. The red wire that comes from the switch goes to 12V and the battery case's black wire to GND.",
      pieces: ["driver"],
      wires: ["battery.plus>driver.motor_power", "battery.minus>driver.ground"],
    },
    {
      slug: "driver-motors",
      title: "Wire the motors into the driver",
      instruction:
        "Put the right side's pair into OUT1 and OUT2 and the left side's into OUT3 and OUT4, as the colours show. If one side later turns backwards, swap its two wires here.",
      pieces: ["driver"],
      wires: motorWires.map(([from, to]) => `${from}>${to}`),
    },
    {
      slug: "uno",
      title: "Screw down the Uno",
      instruction:
        "Set the Uno on its bosses at the front, with its USB socket facing out to the side, and screw it down into nuts in the bosses.",
      pieces: ["board"],
    },
    {
      slug: "uno-power",
      title: "Power the Uno from the driver",
      instruction:
        "Join the driver's GND terminal to a GND pin of the Uno, and its 5V terminal to the Uno's 5V pin. Use the 5V pin, not VIN, which needs at least 7 V.",
      pieces: ["board"],
      wires: ["driver.ground>board.gnd-1", "driver.power>board.5v"],
    },
    {
      slug: "receiver",
      title: "Fit the remote receiver",
      instruction:
        "Push a jumper wire onto each of the receiver's three pins, then press the receiver into the slot at the very front. S goes to pin 8, the middle pin to 5V and the minus pin to GND.",
      pieces: ["receiver"],
      wires: ["receiver.signal>board.d8", "receiver.vcc>board.5v", "receiver.ground>board.gnd-2"],
    },
    {
      slug: "signals",
      title: "Wire the Uno to the driver",
      instruction:
        "With jumper wires, join IN1 to pin 3, IN2 to pin 5, IN3 to pin 6 and IN4 to pin 9. The video's caption says pin 8 for IN4, which is wrong: pin 8 is the receiver's.",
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
// C steers straight and 0 stops.
const int IR = 8;
// IN1 and IN2 turn the right side, IN3 and IN4 the left.
const int IN1 = 3, IN2 = 5, IN3 = 6, IN4 = 9;

int drive = 0, steer = 0;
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

void press(int key) {
  int d = 0, s = 0;
  if (key == 0x18) d = 1;        // 2
  else if (key == 0x52) d = -1;  // 8
  else if (key == 0x08) s = -1;  // 4
  else if (key == 0x5A) s = 1;   // 6
  else if (key != 0x1C) return;  // 5 stops
  drive = d;
  steer = s;
  byRemote = true;
}

void listen() {
  while (Serial.available()) {
    char c = Serial.read();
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
  Serial.begin(9600);
}

void loop() {
  listen();
  int key = remote();
  if (key != -1) heard = millis();
  if (key >= 0) press(key);
  // A held key is said again about every tenth of a second.
  if (byRemote && millis() - heard > 150) drive = steer = 0;
  wheels(constrain(drive + steer, -1, 1), constrain(drive - steer, -1, 1));
}
`,
  run: { name: "Drive it", seconds: 8 },
  app: [
    ["Forward", "F", { release: "X", keys: "w ArrowUp" }],
    ["Left", "L", { release: "C", keys: "a ArrowLeft" }],
    ["Right", "R", { release: "C", keys: "d ArrowRight" }],
    ["Back", "B", { release: "X", keys: "s ArrowDown" }],
    ["Stop", "0"],
  ],
};
