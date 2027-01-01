// The bought pieces of a four-wheel car kit that are no board or motor.
import { at, evidence, ground, is, type Known, NOT_GIVEN, pin, type Source, weighs } from "./known.ts";

const KIT: Source = {
  source:
    "Read off the parts in Lee Curiosity's car video, https://www.youtube.com/watch?v=Cw3SF7lulDo. No drawing gives the sizes.",
  supplied_by: "published_reference",
  obtained: "estimate",
};

function bought(
  id: string,
  name: string,
  product: string,
  about: string,
  kg: number,
  box_mm: Known["box_mm"],
  shape: string,
): Known {
  return {
    id,
    name,
    kind: "basic",
    about,
    words: ["car", "motor", "bracket", "robot", "kit"],
    product,
    notes: ["It comes with a car kit, so it is bought and not printed."],
    choices: [],
    figures: {
      mass: weighs({
        state: "known",
        number: kg,
        unit: "kg",
        evidence: evidence(KIT),
      }),
      pins: [],
      joined_pins: [],
      shared_limits: [],
      settings: { bought: { kind: "yes", value: true }, library: { kind: "word", value: id } },
    },
    sizes: { from: [KIT], estimates: "All of it." },
    box_mm,
    shape,
  };
}

const power = is(5, "V", KIT, "3.3 to 5 V", { range: [3.3, 5.5] });

const rocker = bought(
  "switch-rocker",
  "Rocker switch",
  "Rocker switch on the red lead of a battery case",
  "The on and off switch that a car kit's battery case comes with, already wired into its red lead. Press it to switch everything off or on again.",
  0.003,
  { min: [-7, -5, -8], max: [7, 5, 4] },
  `// A small rocker switch. All sizes are in mm. Its face rests on z = 0 and its body is below.
function main(cad) {
  const body = cad.makeBox([-5.8, -3.8, -8], [5.8, 3.8, 0]);
  const face = cad.makeBox([-7, -5, 0], [7, 5, 1.5]);
  const rocker = cad.makeBox([-5, -3, 1.5], [5, 3, 4]);
  return [{ shape: body.fuse(face), name: "Case", colour: "#1f2023" }, { shape: rocker, name: "Rocker", colour: "#d6322b" }];
}
`,
);
const wired = (id: string, label: string, x: number) =>
  pin(id, label, "passive", NOT_GIVEN, is(6, "A", KIT, "6 A, as small rockers are rated"), at([x, 0, -8], KIT));

const eyeSensor = bought(
  "ir-obstacle",
  "Obstacle sensor",
  "IR obstacle and line sensor module (FC-51, TCRT5000 type)",
  "It shines infrared light ahead and hears it come back off anything close. Its output goes low when something is there.",
  0.004,
  { min: [-20, -7, -6.5], max: [12, 7, 0] },
  `// An infrared obstacle sensor module. All sizes are in mm. It hangs under z = 0 and looks along x.
function main(cad) {
  const board = cad.makeBox([-16, -7, -1.6], [6, 7, 0]);
  const eye = (y) => cad.makeCylinder(2.5, 8, [4, y, -4], [1, 0, 0]);
  const trim = cad.makeBox([-7, -3.5, -6.5], [-1, 2.5, -1.6]);
  let legs = cad.makeBox([-20, -3.4, -2.4], [-16, -2.6, -1.6]);
  for (const y of [-0.4, 2.6]) legs = legs.fuse(cad.makeBox([-20, y, -2.4], [-16, y + 0.8, -1.6]));
  return [
    { shape: board, name: "Board", colour: "#1f57a8" },
    { shape: eye(-3), name: "Emitter", colour: "#d9e4ee" },
    { shape: eye(3), name: "Receiver", colour: "#17181c" },
    { shape: trim, name: "Trimmer", colour: "#2f6fd0" },
    { shape: legs, name: "Pins", colour: "#c9ccd2" },
  ];
}
`,
);

const converter = bought(
  "buck-5v",
  "5 V converter",
  "LM2596 step-down module, its screw set to give 5 V",
  "It turns the batteries' 7.4 V into a steady 5 V that can feed a servo, which a board's own 5 V pin cannot when the servo is stuck.",
  0.012,
  { min: [-21.5, -10.5, 0], max: [21.5, 10.5, 12] },
  `// An LM2596 step-down module. All sizes are in mm. It lies on z = 0.
function main(cad) {
  const board = cad.makeBox([-21.5, -10.5, 0], [21.5, 10.5, 1.6]);
  const can = (x) => cad.makeCylinder(4, 10, [x, 4, 1.6]);
  return [
    { shape: board, name: "Board", colour: "#1f57a8" },
    { shape: can(-11).fuse(can(11)), name: "Capacitors", colour: "#c9ccd2" },
    { shape: cad.makeBox([-5, -9, 1.6], [7, 3, 9]), name: "Coil", colour: "#3a3d42" },
    { shape: cad.makeBox([8, -9, 1.6], [17, -4, 12]), name: "Trimmer", colour: "#2f6fd0" },
  ];
}
`,
);

export const car: readonly Known[] = [
  {
    ...converter,
    // shortcut: its output is a supply on its own, as a battery is, until the circuit model can pass power through.
    notes: [...converter.notes, "In a run it gives 5 V whether or not its input is joined."],
    figures: {
      ...converter.figures,
      pins: [
        pin(
          "in_plus",
          "IN+",
          "supply",
          is(7.4, "V", KIT, "4 to 35 V in, and 1.5 V above what it gives", { range: [6.5, 35] }),
          is(0.6, "A", KIT, "What the servo takes at worst"),
          at([-19, 7, 2], KIT),
        ),
        ground("in_minus", "IN−", at([-19, -7, 2], KIT)),
        pin(
          "out_plus",
          "OUT+",
          "source",
          is(5, "V", KIT, "Set to 5 V with its screw"),
          is(2, "A", KIT, "2 A without a heat sink"),
          at([19, 7, 2], KIT),
        ),
        ground("out_minus", "OUT−", at([19, -7, 2], KIT)),
      ],
      joined_pins: [["in_minus", "out_minus"]],
    },
  },
  {
    ...rocker,
    figures: {
      ...rocker.figures,
      twin_model: "power-switch",
      pins: [wired("in", "From the battery", -3), wired("out", "To the rest", 3)],
      joined_pins: [["in", "out"]],
    },
  },
  {
    ...eyeSensor,
    kind: "input",
    words: ["ir", "infrared", "obstacle", "line", "sensor", "fc-51", "tcrt5000", "car"],
    figures: {
      ...eyeSensor.figures,
      twin_model: "ir-obstacle",
      pins: [
        pin("out", "OUT", "output", power, is(0.005, "A", KIT, "A small signal output"), at([-20, -3, -2], KIT)),
        pin("vcc", "VCC", "supply", power, is(0.023, "A", KIT, "About 23 mA"), at([-20, 0, -2], KIT)),
        ground("ground", "GND", at([-20, 3, -2], KIT)),
      ],
    },
  },
  bought(
    "shield-sensor-v5",
    "Sensor shield",
    "Sensor shield V5",
    "A board that plugs onto an Uno and gives every pin a 5 V and a GND beside it, so sensors and servos plug straight in. Each of its pins is the Uno's own.",
    0.02,
    { min: [12, 0, 10.2], max: [68.58, 53.34, 23] },
    `// A sensor shield V5 on an Uno. All sizes are in mm, in the Uno's own space: it stands on
// the Uno's headers, and rows of pins stand on it.
function main(cad) {
  const block = ([x1, x2], [y1, y2], low, high) => cad.makeBox([x1, y1, low], [x2, y2, high]);
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  const rows = [2.54, 50.8];
  const legs = join(rows.map((y) => block([18, 64.5], [y - 1.27, y + 1.27], 10.2, 13)));
  const board = block([12, 68.58], [0, 53.34], 13, 14.6);
  const plastic = join(rows.map((y) => block([17.5, 65], [y - 1.27, y + 1.27], 14.6, 17)));
  const pins = join(rows.map((y) => block([18, 64.5], [y - 0.4, y + 0.4], 17, 23)));
  const extra = block([28, 54], [20, 33], 14.6, 17);
  return [
    { shape: board, name: "Board", colour: "#1f57a8" },
    { shape: legs.fuse(plastic), name: "Headers", colour: "#17181c" },
    { shape: pins, name: "Pins", colour: "#d8b13a" },
    { shape: extra, name: "Sockets", colour: "#e9e7df" },
  ];
}
`,
  ),
  bought(
    "bracket-sonar",
    "Sensor bracket",
    "Clear acrylic bracket that holds an HC-SR04 on an SG90",
    "It sits on a small servo's shaft and holds a distance sensor, so the sensor can look to either side.",
    0.006,
    { min: [-5, -23, 0], max: [3, 23, 18] },
    `// A bracket for an HC-SR04 on a servo. All sizes are in mm. It sits on the shaft at z = 0,
// and the sensor's board stands against its upright, which faces x.
function main(cad) {
  const foot = cad.makeBox([-5, -6, 0], [3, 6, 2]);
  const back = cad.makeBox([1, -23, 0], [3, 23, 18]);
  return [{ shape: foot.fuse(back), name: "Acrylic", colour: "#cfe3ea" }];
}
`,
  ),

  bought(
    "bracket-tt",
    "Motor bracket",
    "Metal L bracket for a TT gear motor",
    "A bent strip of metal that holds a TT gear motor under a plate, with two screws through each side.",
    0.004,
    { min: [-12, -12, -15], max: [12, 0, 0] },
    `// An L bracket for a TT motor. All sizes are in mm. Its flange lies under a plate at z = 0,
// and its leg hangs against the motor's side, which is at y = 0.
function main(cad) {
  const hole = (x, y) => cad.makeCylinder(1.6, 3, [x, y, -2.5]);
  let flange = cad.makeBox([-12, -12, -2], [12, 0, 0]);
  for (const x of [-7, 7]) flange = flange.cut(hole(x, -6));
  return [{ shape: flange.fuse(cad.makeBox([-12, -2, -15], [12, 0, 0])), name: "Steel", colour: "#b8bcc2" }];
}
`,
  ),
];
