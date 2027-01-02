// What a thing that moves, senses or makes noise is built from.
import {
  at,
  estimate,
  evidence,
  ground,
  is,
  type Known,
  maker,
  measured,
  NOT_GIVEN,
  pin,
  unknown,
  weighs,
} from "./known.ts";

const CAMERA = maker(
  "Arducam B0202 datasheet",
  "https://core-electronics.com.au/attachments/localcontent/B0202_IMX291_160_UVC_Camera_Datasheet_25782df9e7b.pdf",
);
const CAMERA_GUESS = estimate("The datasheet gives no weight for the board alone.");
const ON_A_LEAD = unknown("It is at the end of a loose lead, so it has no place on the part.");
const NOT_DRAWN = unknown("The maker's drawing does not show where it is.");

const TT = maker("Adafruit 3777, TT gear motor, their measurements", "https://www.adafruit.com/product/3777");
const TT_GUESS = estimate("No maker's sheet gives the strength of a TT motor. Shops quote about 0.8 kg·cm at 6 V.");
const MG90S = maker("TowerPro MG90S datasheet", "https://www.towerpro.com.tw/product/mg90s-3/");
const L298 = maker("STMicroelectronics L298 datasheet", "https://www.st.com/resource/en/datasheet/l298.pdf");
const SR04 = maker("HC-SR04 user manual", "https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf");
const BUZZ = maker("Adafruit 160, piezo buzzer PS1240", "https://www.adafruit.com/product/160");
const AA = maker("Adafruit 830, holder for 4 × AA", "https://www.adafruit.com/product/830");
const AA_AMPS = estimate("A fresh alkaline AA cell gives about 1 A for a while.");
const NIMH = maker("Panasonic eneloop BK-3MCC", "https://www.panasonic-eneloop.eu/en/products/eneloop/");
const NIMH_AMPS = estimate("The cells give several amps. The holder's thin leads are good for about 3 A.");
const WHEEL = maker("Adafruit 3766, wheel for TT motors", "https://www.adafruit.com/product/3766");

const logic = is(5, "V", L298, "Input high voltage 2.3 V to Vss", { range: [2.3, 7] });
const five = is(5, "V", L298, "Logic supply 4.5 to 7 V", { range: [4.5, 7] });
const input = (id: string, label: string) => pin(id, label, "input", logic, NOT_GIVEN, NOT_DRAWN);
const output = (id: string, label: string) =>
  pin(
    id,
    label,
    "output",
    unknown("As high as the motor supply, less its drop."),
    is(2, "A", L298, "2 A DC"),
    NOT_DRAWN,
  );

const rating = (volts: number, rpm: number, free: number, stall: number) => ({
  volts: is(volts, "V", TT, `at ${volts} V`),
  stall_strength: is(Number(((78 * volts) / 6).toFixed(1)), "N*mm", TT_GUESS),
  free_speed: is(rpm * 6, "deg/s", TT, `${rpm} RPM`),
  free_amps: is(free, "A", TT, `${free * 1000} mA no load`),
  stall_amps: is(stall, "A", TT, `${stall} A stalled`),
  idle_amps: NOT_GIVEN,
});

const gearMotor: Known = {
  id: "motor-tt",
  name: "Gear motor",
  kind: "motor",
  about: "A yellow motor with gears that turns a wheel round and round. For things that drive.",
  words: ["motor", "tt", "gear", "dc", "wheel", "car", "robot"],
  product: "TT gear motor, 1:48, 3 to 6 V",
  notes: ["A board's pin cannot drive it. It needs a motor driver and a supply of its own."],
  choices: [],
  figures: {
    twin_model: "dc-motor",
    mass: weighs(is(0.0306, "kg", TT, "30.6 g")),
    pins: [
      pin("a", "+", "passive", NOT_GIVEN, is(1.5, "A", TT), ON_A_LEAD),
      pin("b", "-", "passive", NOT_GIVEN, is(1.5, "A", TT), ON_A_LEAD),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {},
    actuator: {
      moves: "turns",
      control: { control: "voltage" },
      ratings: [rating(3, 120, 0.15, 1.1), rating(4.5, 185, 0.155, 1.2), rating(6, 250, 0.16, 1.5)],
      inertia: NOT_GIVEN,
    },
  },
  sizes: { from: [TT], estimates: "The case is drawn as a plain block, and the shaft on one side only." },
  shaft: { at_mm: [0, 9.4, 11], axis: [0, 1, 0] },
  box_mm: { min: [-11, -9.4, 0], max: [59, 18, 22.5] },
  shape: `// A TT gear motor: the yellow gearbox, the silver can with its white end and two solder tabs.
// All sizes are in mm. Its shaft is on the line x = 0, z = 11, along y.
function main(cad) {
  const box = (a, b) => cad.makeBox(a, b);
  const rod = (r, long, at, way) => cad.makeCylinder(r, long, at, way);
  // The gearbox, with a round nose past the shaft and two screw holes through it.
  let gears = box([-4, -9.4, 0], [26, 9.4, 22.5]).fuse(box([-11, -9.4, 3], [-4, 9.4, 19.5]));
  for (const z of [3, 19.5]) gears = gears.fuse(rod(3, 18.8, [-8, -9.4, z], [0, 1, 0]));
  for (const x of [20]) for (const z of [3, 19.5]) gears = gears.cut(rod(1.5, 18.8, [x, -9.4, z], [0, 1, 0]));
  // The round can with two flat sides.
  const can = rod(10, 27, [26, 0, 11.25], [1, 0, 0]).intersect(box([26, -7.5, 1], [53, 7.5, 21.5]));
  const end = rod(8, 4, [53, 0, 11.25], [1, 0, 0]).intersect(box([53, -7.5, 1], [57, 7.5, 21.5]));
  const tabs = box([57, -6.4, 10], [59, -5.6, 12.5]).fuse(box([57, 5.6, 10], [59, 6.4, 12.5]));
  const shaft = rod(2.7, 9, [0, 9, 11], [0, 1, 0]).cut(box([-3, 12, 12.9], [3, 18, 14]));
  return [
    { shape: gears, name: "Gearbox", colour: "#f2c230" },
    { shape: can, name: "Motor can", colour: "#b9bec6" },
    { shape: end, name: "End cap", colour: "#e9e7df" },
    { shape: tabs, name: "Solder tabs", colour: "#c07a3e" },
    { shape: shaft, name: "Shaft", colour: "#e9e7df" },
  ];
}
`,
};

const wheel: Known = {
  id: "wheel-tt",
  name: "Wheel",
  kind: "basic",
  about: "A wheel with a rubber tyre that pushes onto a gear motor. A product with wheels drives in the simulation.",
  words: ["wheel", "tyre", "tire", "car", "drive", "robot"],
  product: "63 mm wheel for TT motors",
  notes: [
    "Join it to what carries it with a turning joint that the motor drives, along the line of the motor's shaft.",
  ],
  choices: [],
  figures: {
    mass: weighs(is(0.038, "kg", WHEEL, "38.0 g")),
    pins: [],
    joined_pins: [],
    shared_limits: [],
    settings: {
      library: { kind: "word", value: "wheel-tt" },
      wheel_radius: measured(is(31.5, "mm", WHEEL, "63 × 29 mm")),
    },
  },
  sizes: { from: [WHEEL], estimates: "All of it." },
  box_mm: { min: [-31.5, -14.5, -31.5], max: [31.5, 14.5, 31.5] },
  shape: `// A wheel of 63 mm, drawn simply. All sizes are in mm. Its axle is the y axis.
function main(cad) {
  const disc = (r, y, deep) => cad.makeCylinder(r, deep, [0, y, 0], [0, 1, 0]);
  const dish = (y) => disc(23, y, 9).cut(disc(7, y, 9));
  const tyre = disc(31.5, -14.5, 29).cut(disc(23, -14.5, 29));
  // Three openings through the hub leave three spokes, so that the wheel is seen to turn.
  const holes = [0, 120, 240].reduce(
    (hub, deg) =>
      hub.cut(cad.makeCylinder(7.5, 29, [14.5 * Math.cos((deg * Math.PI) / 180), -14.5, 14.5 * Math.sin((deg * Math.PI) / 180)], [0, 1, 0])),
    disc(23, -14.5, 29).cut(dish(-14.5)).cut(dish(5.5)).cut(disc(2.7, -14.5, 29)),
  );
  return [
    { shape: tyre, name: "Tyre", colour: "#26272b" },
    { shape: holes, name: "Hub", colour: "#f2c230" },
  ];
}
`,
};

const driverBoard: Known = {
  id: "driver-l298n",
  name: "Motor driver",
  kind: "basic",
  about:
    "A board that lets the small signals of a board switch two motors, forward and backward, from their own supply.",
  words: ["driver", "l298", "l298n", "h-bridge", "motor"],
  product: "L298N module",
  notes: ["Join its ground to the board's ground and to the minus of the motor supply."],
  choices: [],
  figures: {
    twin_model: "motor-driver-2",
    mass: weighs(is(0.03, "kg", estimate("Shops give about 30 g for the module."))),
    pins: [
      input("enable_a", "ENA"),
      input("in_1", "IN1"),
      input("in_2", "IN2"),
      input("in_3", "IN3"),
      input("in_4", "IN4"),
      input("enable_b", "ENB"),
      output("out_1", "OUT1"),
      output("out_2", "OUT2"),
      output("out_3", "OUT3"),
      output("out_4", "OUT4"),
      pin(
        "motor_power",
        "12V",
        "supply",
        is(6, "V", L298, "Up to 46 V", { range: [4.8, 35] }),
        is(2, "A", L298),
        NOT_DRAWN,
      ),
      pin(
        "power",
        "5V",
        "supply",
        five,
        is(0.012, "A", L298, "Quiescent current from VSS 7 mA typical, 12 at most"),
        NOT_DRAWN,
      ),
      ground("ground", "GND", NOT_DRAWN),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: { voltage_drop: measured(is(1.8, "V", L298, "Total drop 1.80 V typical at 1 A")) },
  },
  sizes: { from: [L298], estimates: "The module around the chip, drawn as a board with its heat sink." },
  box_mm: { min: [-21.5, -21.5, 0], max: [21.5, 21.5, 27] },
  shape: `// An L298N motor driver module: red board, black heat sink with fins, blue screw terminals
// (motor A left, motor B right, power at the front) and the row of control pins. In mm.
function main(cad) {
  const box = (a, b) => cad.makeBox(a, b);
  const board = [[-18.5, -18.5], [18.5, -18.5], [-18.5, 18.5], [18.5, 18.5]].reduce(
    (b, [x, y]) => b.cut(cad.makeCylinder(1.6, 1.6, [x, y, 0])),
    box([-21.5, -21.5, 0], [21.5, 21.5, 1.6]),
  );
  let sink = box([-12, 8, 1.6], [12, 14, 27]);
  for (const x of [-12, -8.4, -4.8, -1.2, 2.4, 6, 9.6]) sink = sink.fuse(box([x, 14, 1.6], [x + 2.4, 20, 27]));
  const chip = box([-10, 4.5, 1.6], [10, 8, 18]);
  const terminal = (x1, x2, y1, y2) => box([x1, y1, 1.6], [x2, y2, 11.6]);
  const screw = (x, y) => cad.makeCylinder(1.7, 1, [x, y, 11.6]);
  const terminals = terminal(-21.5, -13.5, -5, 5).fuse(terminal(13.5, 21.5, -5, 5)).fuse(terminal(-17, -2, -21.5, -13.5));
  let screws = screw(-17.5, -2.5);
  for (const [x, y] of [[-17.5, 2.5], [17.5, -2.5], [17.5, 2.5], [-14.5, -17.5], [-9.5, -17.5], [-4.5, -17.5]])
    screws = screws.fuse(screw(x, y));
  const header = box([1, -19.5, 1.6], [17, -17, 4.1]);
  let pins = box([2.2, -18.6, 4.1], [2.8, -18, 10]);
  for (let n = 1; n < 6; n++) pins = pins.fuse(box([2.2 + n * 2.54, -18.6, 4.1], [2.8 + n * 2.54, -18, 10]));
  const cap = (x) => cad.makeCylinder(3.5, 9, [x, -5, 1.6]);
  return [
    { shape: board, name: "Board", colour: "#b3202c" },
    { shape: sink, name: "Heat sink", colour: "#1b1c20" },
    { shape: chip, name: "L298 chip", colour: "#3a3d44" },
    { shape: terminals, name: "Screw terminals", colour: "#1f5fc4" },
    { shape: screws, name: "Screws", colour: "#c9ccd2" },
    { shape: header, name: "Pin header", colour: "#17181c" },
    { shape: pins, name: "Pins", colour: "#d8b24a" },
    { shape: cap(-8).fuse(cap(8)), name: "Capacitors", colour: "#8d949e" },
  ];
}
`,
};

const metalServo: Known = {
  id: "servo-mg90s",
  name: "Metal gear servo",
  kind: "motor",
  about: "A small servo with metal gears, stronger than the SG90. For a shoulder or an elbow.",
  words: ["servo", "motor", "mg90s", "metal", "arm"],
  product: "TowerPro MG90S, 13.4 g",
  notes: ["It takes more than a pin of a board gives. Give it a 5 V supply of its own, with the grounds joined."],
  choices: [],
  figures: {
    twin_model: "servo",
    mass: weighs(is(0.0134, "kg", MG90S, "Weight: 13.4 g")),
    pins: [
      ground("ground", "Brown", ON_A_LEAD),
      pin(
        "power",
        "Red",
        "supply",
        is(5, "V", MG90S, "4.8 V, with torque given up to 6.6 V", { range: [4.8, 6.6] }),
        is(0.8, "A", estimate("Stall current as measured by shops.")),
        ON_A_LEAD,
      ),
      pin(
        "signal",
        "Orange",
        "input",
        is(5, "V", estimate("No lowest signal voltage is given. 3 V is usual."), undefined, { range: [3, 6] }),
        NOT_GIVEN,
        ON_A_LEAD,
      ),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: { library: { kind: "word", value: "servo-mg90s" } },
    actuator: {
      moves: "turns",
      control: {
        control: "pulse",
        shortest: is(0.0005, "s", estimate("As for the SG90, which the datasheet's 1 to 2 ms understates.")),
        position_at_shortest: is(0, "deg", MG90S),
        longest: is(0.0024, "s", estimate("As for the SG90.")),
        position_at_longest: is(180, "deg", MG90S),
        shortest_accepted: NOT_GIVEN,
        longest_accepted: NOT_GIVEN,
        longest_gap: NOT_GIVEN,
        dead_band: is(0.000001, "s", MG90S, "Dead band width: 1 µs"),
      },
      ratings: [
        {
          volts: is(4.8, "V", MG90S, "at 4.8 V"),
          stall_strength: is(176.5, "N*mm", MG90S, "Stall torque: 1.8 kgf·cm"),
          free_speed: is(600, "deg/s", MG90S, "0.1 s/60°"),
          free_amps: NOT_GIVEN,
          stall_amps: NOT_GIVEN,
          idle_amps: NOT_GIVEN,
        },
        {
          volts: is(6, "V", MG90S, "at 6 V"),
          stall_strength: is(205, "N*mm", estimate("Between the maker's 1.8 kg·cm at 4.8 V and 2.2 at 6.6 V.")),
          free_speed: is(750, "deg/s", MG90S, "0.08 sec/60deg (6.0V)"),
          free_amps: NOT_GIVEN,
          stall_amps: NOT_GIVEN,
          idle_amps: NOT_GIVEN,
        },
      ],
      inertia: NOT_GIVEN,
    },
  },
  sizes: { from: [MG90S], estimates: "Drawn as the SG90 is, a little taller." },
  shaft: { at_mm: [0, 0, 32], axis: [0, 0, 1] },
  box_mm: { min: [-21.2, -6.2, 0], max: [10.8, 6.2, 32] },
  shape: `// A small servo, MG90S. It stands on z = 0 with its shaft up, on the line x = 0, y = 0. In mm.
function main(cad) {
  const hole = (x) => cad.makeCylinder(1, 5, [x, 0, 15.5]);
  const body = cad
    .makeBox([-16.6, -6.2, 0], [6.2, 6.2, 24])
    .fuse(cad.makeBox([-21.2, -6.2, 17], [10.8, 6.2, 19.5]).cut(hole(-18.9)).cut(hole(8.5)))
    .fuse(cad.makeCylinder(6.2, 29));
  const spline = cad.makeCylinder(2.4, 3.0, [0, 0, 29]);
  const label = cad.makeBox([-15, -6.25, 3], [4, -6.1, 14]);
  // The three wires leave the side near the bottom, in one flat cable.
  const lead = (y) => cad.makeBox([-19.5, y, 3], [-16.6, y + 1.1, 4.4]);
  return [
    { shape: body, name: "Case", colour: "#2a2f3a" },
    { shape: spline, name: "Spline", colour: "#d8b24a" },
    { shape: label, name: "Label", colour: "#e9e7df" },
    { shape: lead(-1.8), name: "Brown wire", colour: "#7a4a2a" },
    { shape: lead(-0.6), name: "Red wire", colour: "#d2262f" },
    { shape: lead(0.6), name: "Orange wire", colour: "#e8862a" },
  ];
}
`,
};

const sonar: Known = {
  id: "distance-hc-sr04",
  name: "Distance sensor",
  kind: "input",
  about: "It sends a sound too high to hear and times the echo, to say how far away something is.",
  words: ["distance", "ultrasonic", "sonar", "hc-sr04", "obstacle", "sensor"],
  product: "HC-SR04, 2 to 400 cm",
  notes: ["It looks along the x axis of its shape. In a run, a person can set how far the thing in front is."],
  choices: [],
  figures: {
    twin_model: "ultrasonic",
    mass: weighs(is(0.0085, "kg", estimate("Shops give 8.5 g."))),
    pins: [
      pin(
        "vcc",
        "Vcc",
        "supply",
        is(5, "V", SR04, "5 V DC", { range: [4.5, 5.5] }),
        is(0.015, "A", SR04, "15 mA"),
        NOT_DRAWN,
      ),
      pin("trig", "Trig", "input", is(5, "V", SR04, "TTL", { range: [2, 5.5] }), NOT_GIVEN, NOT_DRAWN),
      pin(
        "echo",
        "Echo",
        "output",
        is(5, "V", SR04, "TTL"),
        is(0.005, "A", estimate("A small signal output.")),
        NOT_DRAWN,
      ),
      ground("ground", "Gnd", NOT_DRAWN),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {},
  },
  sizes: { from: [SR04], estimates: "Where its two cans are on the board." },
  box_mm: { min: [-1.6, -22.5, 0], max: [12, 22.5, 20] },
  shape: `// An HC-SR04, standing: blue board, two metal cans with their dark mesh, and four pins. It looks along x.
function main(cad) {
  const disc = (r, deep, x, y) => cad.makeCylinder(r, deep, [x, y, 11], [1, 0, 0]);
  const can = (y) => disc(8.5, 12, 0, y).cut(disc(6.5, 3, 9, y));
  const mesh = (y) => disc(6.5, 2, 9, y);
  let pins = cad.makeBox([-1.2, -4.1, 0], [-0.6, -3.5, 3]);
  for (let n = 1; n < 4; n++) pins = pins.fuse(cad.makeBox([-1.2, -4.1 + n * 2.54, 0], [-0.6, -3.5 + n * 2.54, 3]));
  return [
    { shape: cad.makeBox([-1.6, -22.5, 0], [0, 22.5, 20]), name: "Board", colour: "#1f57a8" },
    { shape: can(-13).fuse(can(13)), name: "Cans", colour: "#c9ccd2" },
    { shape: mesh(-13).fuse(mesh(13)), name: "Mesh", colour: "#2b2d33" },
    { shape: cad.makeBox([0, -3.5, 16], [2, 3.5, 19]), name: "Crystal", colour: "#c9ccd2" },
    { shape: pins, name: "Pins", colour: "#d8b24a" },
  ];
}
`,
};

const buzzer: Known = {
  id: "buzzer-passive",
  name: "Buzzer",
  kind: "output",
  about: "A small disc that beeps at the note that the sketch gives it, with tone().",
  words: ["buzzer", "beep", "sound", "piezo", "tone", "speaker"],
  product: "PS1240, passive piezo",
  notes: ["It makes no sound from steady power."],
  choices: [],
  figures: {
    twin_model: "buzzer",
    mass: weighs(is(0.0007, "kg", BUZZ, "0.70 g")),
    pins: [
      pin(
        "plus",
        "+",
        "passive",
        NOT_GIVEN,
        NOT_GIVEN,
        at([-2.5, 0, 0], estimate("5 mm between the leads, as is usual.")),
      ),
      pin(
        "minus",
        "-",
        "passive",
        NOT_GIVEN,
        NOT_GIVEN,
        at([2.5, 0, 0], estimate("5 mm between the leads, as is usual.")),
      ),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {},
  },
  sizes: { from: [BUZZ], estimates: "The hole that the sound comes out of, and the leads." },
  box_mm: { min: [-5.95, -5.95, -4], max: [5.95, 5.95, 6.53] },
  shape: `// A piezo buzzer of 11.9 mm: a black can with its sound hole and two leads. In mm.
function main(cad) {
  const lead = (x) => cad.makeCylinder(0.3, 4, [x, 0, -4]);
  const can = cad.makeCylinder(5.95, 6.53).cut(cad.makeCylinder(1.5, 2, [0, 0, 4.53]));
  return [
    { shape: can, name: "Buzzer", colour: "#1b1c20" },
    { shape: lead(-2.5).fuse(lead(2.5)), name: "Leads", colour: "#c9ccd2" },
  ];
}
`,
};

const battery: Known = {
  id: "battery-4aa",
  name: "Battery holder",
  kind: "basic",
  about: "Four AA batteries in a box, about 6 V, to feed motors and servos.",
  words: ["battery", "batteries", "aa", "power", "supply"],
  product: "Holder for 4 × AA",
  notes: ["Join its minus to the board's ground. Do not join its plus to the board's 5 V."],
  choices: [],
  figures: {
    mass: weighs(is(0.127, "kg", estimate("The holder weighs 34.9 g, and four alkaline cells about 92 g."))),
    pins: [
      pin("plus", "+", "source", is(6, "V", AA, "Nominal 6 V with alkalines"), is(1, "A", AA_AMPS), ON_A_LEAD),
      ground("minus", "-", ON_A_LEAD),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {},
  },
  sizes: { from: [AA], estimates: "All of it." },
  box_mm: { min: [-31.5, -29, 0], max: [31.5, 29, 16.1] },
  shape: `// A holder for four AA batteries: an open black tray with the cells lying in it, each turned the other way. In mm.
function main(cad) {
  const tray = cad
    .makeBox([-31.5, -29.0, 0], [31.5, 29.0, 16])
    .cut(cad.makeBox([-26.5, -27.5, 2], [26.5, 27.5, 16]));
  const rows = [-21.0, -7.0, 7.0, 21.0];
  const rod = (r, long, x, y) => cad.makeCylinder(r, long, [x, y, 9], [1, 0, 0]);
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  const cells = join(rows.map((y) => rod(7, 50, -25.0, y)));
  // The button on the plus end, and the spring the minus end rests on.
  const tips = join(rows.map((y, n) => rod(2.8, 1.5, n % 2 ? -26.5 : 25.0, y)));
  const bands = join(rows.map((y, n) => rod(7.1, 5, n % 2 ? -22.0 : 17.0, y)));
  return [
    { shape: tray, name: "Holder", colour: "#1b1c20" },
    { shape: cells.cut(bands), name: "Cells", colour: "#2a62c9" },
    { shape: bands, name: "Plus marks", colour: "#e9e7df" },
    { shape: tips, name: "Terminals", colour: "#c9ccd2" },
  ];
}
`,
};

const nimh: Known = {
  ...battery,
  id: "battery-4aa-nimh",
  name: "Rechargeable battery holder",
  about: "Four rechargeable AA batteries, about 4.8 V. They give far more current than alkalines, as motors ask for.",
  words: ["battery", "batteries", "aa", "nimh", "rechargeable", "power", "supply", "car"],
  product: "Holder for 4 × NiMH AA",
  figures: {
    ...battery.figures,
    // Its pins are those of the alkaline holder, so it says which it is.
    settings: { library: { kind: "word", value: "battery-4aa-nimh" } },
    mass: weighs(is(0.145, "kg", estimate("The holder weighs 34.9 g, and four NiMH cells about 110 g."))),
    pins: [
      pin("plus", "+", "source", is(4.8, "V", NIMH, "1.2 V a cell"), is(3, "A", NIMH_AMPS), ON_A_LEAD),
      ground("minus", "-", ON_A_LEAD),
    ],
  },
};

const HOLDER_18650 = maker(
  "Seeed 106990288, holder for 3 × 18650",
  "https://files.seeedstudio.com/Bazaar/product_pdf/106990288.pdf",
);
const CELLS_18650 = estimate("Three 18650 lithium cells in series: 3.7 V each, and holder leads good for about 3 A.");

const lithium: Known = {
  ...battery,
  id: "battery-3x18650",
  name: "18650 battery holder",
  about: "Three rechargeable 18650 cells in an open holder, about 11.1 V. The usual power of a motor kit car.",
  words: ["battery", "batteries", "18650", "lithium", "li-ion", "power", "supply", "car"],
  product: "Holder for 3 × 18650",
  notes: ["Charge the cells in a charger made for them, never in the car.", "Join its minus to the board's ground."],
  figures: {
    ...battery.figures,
    settings: { library: { kind: "word", value: "battery-3x18650" } },
    mass: weighs(is(0.165, "kg", CELLS_18650)),
    pins: [
      pin("plus", "+", "source", is(11.1, "V", CELLS_18650), is(3, "A", CELLS_18650), ON_A_LEAD),
      ground("minus", "-", ON_A_LEAD),
    ],
  },
  sizes: { from: [HOLDER_18650], estimates: "The cells in it." },
  box_mm: { min: [-39, -31, 0], max: [39, 31, 20.7] },
  shape: `// A holder for three 18650 cells: an open black tray with the cells lying in it, each turned the other way. In mm.
function main(cad) {
  const tray = cad
    .makeBox([-39, -31, 0], [39, 31, 16])
    .cut(cad.makeBox([-34, -29.5, 2], [34, 29.5, 16]));
  const rows = [-19.4, 0.0, 19.4];
  const rod = (r, long, x, y) => cad.makeCylinder(r, long, [x, y, 11.3], [1, 0, 0]);
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  const cells = join(rows.map((y) => rod(9.3, 65, -32.5, y)));
  // The button on the plus end, and the spring the minus end rests on.
  const tips = join(rows.map((y, n) => rod(3.7, 1.5, n % 2 ? -34.0 : 32.5, y)));
  const bands = join(rows.map((y, n) => rod(9.4, 5, n % 2 ? -29.5 : 24.5, y)));
  return [
    { shape: tray, name: "Holder", colour: "#1b1c20" },
    { shape: cells.cut(bands), name: "Cells", colour: "#7d4fb8" },
    { shape: bands, name: "Plus marks", colour: "#e9e7df" },
    { shape: tips, name: "Terminals", colour: "#c9ccd2" },
  ];
}
`,
};

const lithium2: Known = {
  ...lithium,
  id: "battery-2x18650",
  name: "18650 holder for two",
  about: "Two rechargeable 18650 cells in an open holder, about 7.4 V. Enough for a small motor kit car.",
  product: "Holder for 2 × 18650",
  figures: {
    ...lithium.figures,
    settings: { library: { kind: "word", value: "battery-2x18650" } },
    mass: weighs(is(0.11, "kg", CELLS_18650)),
    pins: [
      pin("plus", "+", "source", is(7.4, "V", CELLS_18650), is(3, "A", CELLS_18650), ON_A_LEAD),
      ground("minus", "-", ON_A_LEAD),
    ],
  },
  box_mm: { min: [-39, -21, 0], max: [39, 21, 20.7] },
  shape: `// A holder for two 18650 cells: an open black tray with the cells lying in it, each turned the other way. In mm.
function main(cad) {
  const tray = cad
    .makeBox([-39, -21, 0], [39, 21, 16])
    .cut(cad.makeBox([-34, -19.5, 2], [34, 19.5, 16]));
  const rows = [-9.7, 9.7];
  const rod = (r, long, x, y) => cad.makeCylinder(r, long, [x, y, 11.3], [1, 0, 0]);
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  const cells = join(rows.map((y) => rod(9.3, 65, -32.5, y)));
  // The button on the plus end, and the spring the minus end rests on.
  const tips = join(rows.map((y, n) => rod(3.7, 1.5, n % 2 ? -34.0 : 32.5, y)));
  const bands = join(rows.map((y, n) => rod(9.4, 5, n % 2 ? -29.5 : 24.5, y)));
  return [
    { shape: tray, name: "Holder", colour: "#1b1c20" },
    { shape: cells.cut(bands), name: "Cells", colour: "#7d4fb8" },
    { shape: bands, name: "Plus marks", colour: "#e9e7df" },
    { shape: tips, name: "Terminals", colour: "#c9ccd2" },
  ];
}
`,
};

export const robot: Known[] = [
  gearMotor,
  metalServo,
  wheel,
  driverBoard,
  sonar,
  buzzer,
  battery,
  nimh,
  lithium2,
  lithium,
  {
    id: "camera-usb-38",
    name: "USB camera board",
    kind: "basic",
    about:
      "A small camera on a square board with a USB cable. A computer sees it as a webcam. The board of the robot does not use it.",
    words: ["camera", "webcam", "usb", "uvc", "vision", "arducam"],
    product: "Arducam B0202, 2 MP IMX291 USB camera module",
    notes: ["Plug its cable into the computer, not the Arduino.", "Fix it by four holes 34 mm apart in a square."],
    choices: [],
    figures: {
      mass: weighs({ state: "known", number: 0.02, unit: "kg", evidence: evidence(CAMERA_GUESS) }),
      pins: [],
      joined_pins: [],
      shared_limits: [],
      settings: { bought: { kind: "yes", value: true }, library: { kind: "word", value: "camera-usb-38" } },
    },
    sizes: { from: [CAMERA], estimates: "The thickness of the board and the size of the block that holds the lens." },
    box_mm: { min: [-19, -19, 0], max: [19, 19, 22] },
    shape: `// A USB camera board, Arducam B0202, drawn simply. All sizes are in mm. It lies on z = 0 and
// looks upwards. The board of 38 by 38, the holes 34 apart and the lens of 17 across are the maker's.
function main(cad) {
  let board = cad.makeBox([-19, -19, 0], [19, 19, 1.6]);
  for (const x of [-17, 17]) {
    for (const y of [-17, 17]) board = board.cut(cad.makeCylinder(1.1, 4, [x, y, -1]));
  }
  const holder = cad.makeBox([-9, -9, 1.6], [9, 9, 8]);
  const barrel = cad.makeCylinder(8.5, 14, [0, 0, 8]);
  const glass = cad.makeCylinder(6, 1, [0, 0, 21]);
  return [
    { shape: board, name: "Board", colour: "#1d6b3a" },
    { shape: holder, name: "Lens holder", colour: "#17181c" },
    { shape: barrel.cut(glass.clone()), name: "Lens", colour: "#2a2c31" },
    { shape: glass, name: "Glass", colour: "#3a4a78" },
  ];
}
`,
  },
];
