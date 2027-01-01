// What else is in a starter kit, such as the Elegoo UNO R3 kits: lights, sensors, switches, transistors and power.
import type { Pin } from "@openform/contracts";
import {
  at,
  estimate,
  ground,
  is,
  type Known,
  maker,
  measured,
  NOT_GIVEN,
  pin,
  type Source,
  unknown,
  weighs,
} from "./known.ts";
import { parts } from "./parts.ts";

const IN_CIRCUIT = unknown("It takes whatever the circuit gives it.");
const DRAWN = estimate("Drawn after the usual shape of the part. No maker's drawing was read.");
const page = (title: string, address: string) => maker(title, `https://docs.${address}.html`);
const WATER = page(
  "SunFounder, water level sensor module",
  "sunfounder.com/projects/umsk/en/latest/01_components_basic/25-component_water_level",
);
const SOUND = page("Keyestudio KS0035, analog sound sensor", "keyestudio.com/projects/KS0035/en/latest/docs/KS0035");
const STICK = page(
  "SunFounder, joystick module",
  "sunfounder.com/projects/umsk/en/latest/01_components_basic/09-component_joystick",
);
const SLIDE = page(
  "SunFounder, slide switch",
  "sunfounder.com/projects/kepler-kit/en/latest/component/component_slide_switch",
);
const TILT = page(
  "SunFounder, tilt switch",
  "sunfounder.com/projects/kepler-kit/en/latest/component/component_tilt_switch",
);
const LEGS = estimate("Legs 2.54 mm apart, as they fit a breadboard.");

/** One piece of a drawn part: a box from corner to corner, or a round one from its foot, up or along y. */
type Piece =
  | [name: string, colour: string, from: [number, number, number], to: [number, number, number]]
  | [name: string, colour: string, foot: [number, number, number], radius: number, long: number, along?: "y"];

const BLACK = "#1b1c20";
const SILVER = "#c9ccd2";
const GOLD = "#d8b24a";
const BLUE = "#1f57a8";
const WHITE = "#e9e7df";
const RED_LIT = "#d2262f";

/** A circuit board 1.6 thick on z = 0, which most modules are built on. */
const pcb = (width: number, depth: number, colour = BLUE): Piece => [
  "Board",
  colour,
  [-width / 2, -depth / 2, 0],
  [width / 2, depth / 2, 1.6],
];

/** A part or module as it looks, with one leg or header pin under each of its pins. */
function drawn(
  [width, depth, high]: [number, number, number],
  at_x: (number | [x: number, y: number])[],
  pieces: Piece[],
  row = 0,
  seen?: Source,
): Pick<Known, "shape" | "box_mm" | "sizes"> {
  const legs = at_x
    .map((x): [number, number] => (typeof x === "number" ? [x, row] : x))
    .map(([x, y]): Piece => ["Legs", SILVER, [x - 0.3, y - 0.3, -6], [x + 0.3, y + 0.3, 0.5]]);
  return {
    sizes: { from: [seen ?? DRAWN], estimates: "All of it: no drawing gives the sizes." },
    box_mm: { min: [-width / 2, -depth / 2, -6], max: [width / 2, depth / 2, high] },
    shape: `// All sizes are in mm. It lies on z = 0, with its legs below.
function main(cad) {
  const pieces = ${JSON.stringify([...pieces, ...legs])};
  const made = new Map();
  for (const [name, colour, at, to, long, along] of pieces) {
    const one = Array.isArray(to) ? cad.makeBox(at, to) : cad.makeCylinder(to, long, at, along ? [0, 1, 0] : [0, 0, 1]);
    const body = made.get(name);
    made.set(name, { shape: body ? body.shape.fuse(one) : one, name, colour });
  }
  return [...made.values()];
}
`,
  };
}

/** Pins in a row, 2.54 apart and centred, with the places that the legs are drawn at. */
const row = (count: number) =>
  Array.from({ length: count }, (_, n) => Number(((n - (count - 1) / 2) * 2.54).toFixed(2)));
const leg = (id: string, label: string, x: number, y = 0): Pin =>
  pin(id, label, "passive", IN_CIRCUIT, NOT_GIVEN, at([x, y, 0], LEGS));
const legs = (names: [id: string, label: string][], y = 0): Pin[] => {
  const xs = row(names.length);
  return names.map(([id, label], n) => leg(id, label, xs[n] as number, y));
};

const figures = (pins: Pin[], rest: Partial<Known["figures"]> = {}): Known["figures"] => ({
  mass: weighs(NOT_GIVEN),
  pins,
  joined_pins: [],
  shared_limits: [],
  settings: {},
  ...rest,
});
const word = (value: string) => ({ kind: "word" as const, value });

const sheet = (name: string) =>
  maker(`Kingbright ${name} datasheet`, `https://www.kingbrightusa.com/images/catalog/SPEC/${name}.pdf`);

// The same case as the red light, so the same shape.
const RED = parts.find((p) => p.id === "led-red-5mm") as Known;

const LENS: Record<string, string> = { green: "#2fae52", yellow: "#f2c230", blue: "#2a62c9", white: "#eef0f3" };

function led(colour: string, name: string, forward: number, amps: number, words: string[]): Known {
  const from = sheet(name);
  const most = is(amps, "A", from, `DC Forward Current ${amps * 1000} mA`);
  const end = (id: string, label: string, x: number) =>
    pin(id, label, "passive", IN_CIRCUIT, most, at([x, 0, 0], from, "2.54 between the legs"));
  const Name = colour[0]?.toUpperCase() + colour.slice(1);
  return {
    id: `led-${colour}-5mm`,
    name: `${Name} LED`,
    kind: "output",
    about: `A small ${colour} light. It needs a resistor in line with it, such as 220 Ω, or it burns out.`,
    words: ["led", "light", "lamp", colour, "diode", "5mm", ...words],
    product: `Kingbright ${name.replace("-", "/")}, 5 mm`,
    notes: ["The long leg is plus. The other way round it stays dark."],
    choices: [],
    figures: figures([end("plus", "+", 1.27), end("minus", "−", -1.27)], {
      twin_model: "light",
      settings: {
        library: word(`led-${colour}-5mm`),
        forward_voltage: measured(is(forward, "V", from, `VF typ. ${forward}`, { conditions: "At 20 mA and 25 °C." })),
        max_current: measured(most),
        colour: word(colour),
      },
    }),
    sizes: RED.sizes,
    box_mm: RED.box_mm,
    shape: RED.shape.replace("#d2262f", LENS[colour] as string),
  };
}

const RGB = maker("RS PRO 588-0791, 5 mm RGB LED datasheet", "https://docs.rs-online.com/37ae/A700000013964624.pdf");
const rgbAmps = is(0.025, "A", RGB, "Forward Current (Per Chip) 25 mA");
const rgbPins = [
  ["red", "R"],
  ["common", "−"],
  ["green", "G"],
  ["blue", "B"],
] as [string, string][];
const rgb: Known = {
  id: "led-rgb-5mm",
  name: "RGB LED",
  kind: "output",
  about: "A red, a green and a blue light in one case, which mix to any colour. Each needs its own resistor.",
  words: ["led", "rgb", "light", "colour", "color", "diode", "5mm"],
  product: "5 mm, common cathode",
  notes: ["The longest leg is the common minus. Put a resistor on each of R, G and B."],
  choices: [],
  figures: figures(
    legs(rgbPins).map((p) => ({ ...p, max_amps: rgbAmps })),
    {
      twin_model: "rgb-light",
      settings: {
        red_forward_voltage: measured(is(2, "V", RGB, "Red VF typ. 2.00", { conditions: "At 20 mA." })),
        green_forward_voltage: measured(is(3.2, "V", RGB, "Green VF typ. 3.20", { conditions: "At 20 mA." })),
        blue_forward_voltage: measured(is(3.2, "V", RGB, "Blue VF typ. 3.20", { conditions: "At 20 mA." })),
        max_current: measured(rgbAmps),
      },
    },
  ),
  ...drawn([8.22, 5.8, 8.6], row(4), [
    ["Rim", WHITE, [0, 0, 0], 2.9, 1],
    ["Lens", "#dfe6ee", [0, 0, 1], 2.5, 5.5],
    ["Lens", "#dfe6ee", [0, 0, 6.5], 1.7, 1.5],
    ["Red", RED_LIT, [-1, 0, 7.9], 0.5, 0.7],
    ["Green", "#2fae52", [0, 0, 7.9], 0.5, 0.7],
    ["Blue", "#2a62c9", [1, 0, 7.9], 0.5, 0.7],
  ]),
};

const LDR = maker(
  "GL55 series photoresistor manual, GL5528",
  "https://cdn.shopify.com/s/files/1/0699/1344/4452/files/GL55_Series_Photoresistor.pdf",
);
const NTC = maker(
  "Resistance table of a 10 kΩ, B 3950 thermistor",
  "https://cdn-shop.adafruit.com/datasheets/103_3950_lookuptable.pdf",
);

/** The digit face of a seven segment display, with its lit bars. */
const display = (width: number, depth: number, high: number): Piece[] => [
  ["Case", "#2b2d33", [-width / 2, -depth / 2, 0], [width / 2, depth / 2, high - 0.2]],
];
const eight = (x: number, high: number): Piece[] => {
  const bar = (x1: number, y1: number, x2: number, y2: number): Piece => [
    "Segments",
    RED_LIT,
    [x + x1, y1, high - 0.2],
    [x + x2, y2, high],
  ];
  return [-6.5, 0, 6.5]
    .map((y) => bar(-2.6, y - 0.6, 2.6, y + 0.6))
    .concat([-3.4, 2.6].flatMap((left) => [bar(left, 0.8, left + 0.8, 5.8), bar(left, -5.8, left + 0.8, -0.8)]));
};

/** The disc with its zigzag that a light sensor shows, and the dark bead of a heat sensor. */
const FACES: Record<string, Piece[]> = {
  photoresistor: [
    ["Disc", "#d9703a", [0, 0, 0.6], 2.15, 2.2],
    ...[-1.2, -0.4, 0.4, 1.2].map((y): Piece => ["Track", WHITE, [-1.5, y - 0.15, 2.8], [1.5, y + 0.15, 3]]),
  ],
  thermistor: [
    ["Bead", BLACK, [0, 0, 0.6], 1.9, 2.4],
    ["Mark", WHITE, [0, 0, 2.9], 0.5, 0.1],
  ],
};

function sensing(
  id: string,
  name: string,
  about: string,
  words: string[],
  product: string,
  note: string,
  from: Source,
  rest: [number, string],
  full: [number, string],
): Known {
  return {
    id,
    name,
    kind: "input",
    about,
    words,
    product,
    notes: [note],
    choices: [],
    figures: figures(
      legs([
        ["a", "1"],
        ["b", "2"],
      ]),
      {
        twin_model: "sensor-resistor",
        settings: {
          library: word(id),
          at_rest: measured(is(rest[0], "ohm", from, rest[1])),
          at_full: measured(is(full[0], "ohm", from, full[1])),
        },
      },
    ),
    ...drawn(id === "photoresistor" ? [4.3, 4.3, 3] : [3.8, 3.8, 3], row(2), FACES[id] ?? []),
  };
}

const photoresistor = sensing(
  "photoresistor",
  "Light sensor",
  "A resistor that falls as more light reaches it. Put it in line with a 10 kΩ resistor and read the middle.",
  ["photoresistor", "ldr", "photocell", "light", "sensor"],
  "GL5528",
  "It has no right way round. A run's level goes from dark to bright.",
  LDR,
  [1_000_000, "Dark resistance 1 MΩ"],
  [8_000, "Light resistance 8 to 20 kΩ at 10 lux"],
);
const thermistor = sensing(
  "thermistor",
  "Temperature sensor",
  "A resistor that falls as it gets warmer. Put it in line with a 10 kΩ resistor and read the middle.",
  ["thermistor", "ntc", "temperature", "heat", "sensor"],
  "10 kΩ NTC, B 3950",
  "It has no right way round. A run's level goes from 0 °C to 50 °C, evenly in resistance factors.",
  NTC,
  [31_770, "0 °C: 31.77 kΩ"],
  [3_592, "50 °C: 3.592 kΩ"],
);

const SENSOR_OHMS = estimate("What the module takes is not given. 10 kΩ across its supply stands for its output.");

/** What is on the board of each such module. */
const MODULES: Record<string, Piece[]> = {
  // The bare strips that stand in the water.
  "water-level-sensor": [
    pcb(65, 20, "#b3202c"),
    ...[-7, -3.5, 0, 3.5, 7].map((y): Piece => ["Strips", GOLD, [-8, y - 0.8, 1.6], [31, y + 0.8, 1.8]]),
    ["Parts", BLACK, [-24, -6, 1.6], [-19, -2, 2]],
  ],
  // The round microphone and the blue trimmer.
  "sound-sensor": [
    pcb(35, 16),
    ["Microphone", SILVER, [11, 0, 1.6], 5, 7],
    ["Felt", BLACK, [11, 0, 8.6], 3.5, 0.6],
    ["Trimmer", "#2a7fd6", [-8, -4, 1.6], [0, 4, 9]],
    ["Screw", GOLD, [-4, 0, 9], 2, 1],
    ["Chip", BLACK, [-16, -4, 1.6], [-11, 3, 3.5]],
  ],
};

/** A sensor on a small board with a signal that rises with what it senses. */
function module(
  id: string,
  name: string,
  about: string,
  words: string[],
  product: string,
  size: [number, number, number],
  note: string,
  seen: Source,
): Known {
  return {
    id,
    name,
    kind: "input",
    about,
    words,
    product,
    notes: [note],
    choices: [],
    figures: figures(
      legs([
        ["end_2", "+"],
        ["end_1", "−"],
        ["wiper", "S"],
      ]),
      {
        twin_model: "analog-sensor",
        settings: { library: word(id), resistance: measured(is(10_000, "ohm", SENSOR_OHMS)) },
      },
    ),
    ...drawn(size, row(3), MODULES[id] ?? [pcb(size[0], size[1])], 0, seen),
  };
}

const water = module(
  "water-level-sensor",
  "Water level sensor",
  "A board with bare strips. Its signal rises the deeper it stands in water.",
  ["water", "level", "liquid", "rain", "sensor"],
  "Water level module, as in Elegoo kits",
  [65, 20, 2],
  "Wire + to 5 V, − to ground and S to an analogue pin. Keep its electronics dry.",
  WATER,
);
const sound = module(
  "sound-sensor",
  "Sound sensor",
  "A microphone on a board. Its signal rises with how loud it is.",
  ["sound", "microphone", "mic", "noise", "clap", "sensor"],
  "Microphone module, as in Elegoo kits",
  [35, 16, 10],
  "Wire + to 5 V, − to ground and S (A0 on the board) to an analogue pin. Its on-off output D0 is left out.",
  SOUND,
);

const JOY = estimate("Its knobs are usually 10 kΩ. No maker's sheet was found.");
const stick: Known = {
  id: "joystick",
  name: "Joystick",
  kind: "input",
  about: "A thumb stick. A board reads how far it is pushed left or right and up or down, and whether it is pressed.",
  words: ["joystick", "thumb", "stick", "gamepad", "analog", "xy"],
  product: "KY-023 joystick module",
  notes: ["Wire VRx and VRy to analogue pins, and SW to a pin whose pull-up the program turns on."],
  choices: [],
  figures: figures(
    legs(
      [
        ["ground", "GND"],
        ["power", "+5V"],
        ["x", "VRx"],
        ["y", "VRy"],
        ["press", "SW"],
      ],
      -11,
    ),
    {
      twin_model: "joystick",
      settings: { resistance: measured(is(10_000, "ohm", JOY)) },
    },
  ),
  sizes: { from: [STICK], estimates: "All of it: no drawing gives the sizes." },
  box_mm: { min: [-17, -13, -6], max: [17, 13, 26.4] },
  shape: `// A joystick module as KY-023, drawn simply. All sizes are in mm. It lies on z = 0, with its legs below.
function main(cad) {
  const board = [-5.08, -2.54, 0, 2.54, 5.08].reduce(
    (all, x) => all.fuse(cad.makeBox([x - 0.3, -11.3, -6], [x + 0.3, -10.7, 0.5])),
    cad.makeBox([-17, -13, 0], [17, 13, 1.6]),
  );
  // The housing with the two knobs, one on each of two sides.
  const housing = cad
    .makeBox([-8, -8, 1.6], [8, 8, 10])
    .fuse(cad.makeBox([-12, -4, 1.6], [-8, 4, 8]))
    .fuse(cad.makeBox([-4, 8, 1.6], [4, 12, 8]))
    .fuse(cad.makeCylinder(7, 1.5, [0, 0, 10]));
  // The stick is a solid of its own: what moves is drawn as one.
  const stick = cad
    .makeCylinder(5.5, 1.4, [0, 0, 11.6])
    .fuse(cad.makeCylinder(2.5, 10, [0, 0, 13]))
    .fuse(cad.makeCylinder(8.5, 2.2, [0, 0, 23]))
    .fuse(cad.makeCylinder(6, 1.2, [0, 0, 25.2]));
  return [
    { shape: board, name: "Board", colour: "#1f4e9c" },
    { shape: housing, name: "Housing", colour: "#9aa0a8" },
    { shape: stick, name: "Stick", colour: "#16171b" },
  ];
}
`,
};

const slide: Known = {
  id: "slide-switch",
  name: "Slide switch",
  kind: "input",
  about: "A switch that is pushed to one side or the other, and stays there.",
  words: ["slide", "switch", "toggle", "on", "off", "spdt"],
  product: "Small slide switch, one pole, two ways",
  notes: ["The middle pin is joined to 1 at rest, and to 3 when it is pushed over."],
  choices: [],
  figures: figures(
    legs([
      ["a", "1"],
      ["common", "2"],
      ["b", "3"],
    ]),
    { twin_model: "slide-switch" },
  ),
  sizes: { from: [SLIDE], estimates: "All of it: no drawing gives the sizes." },
  box_mm: { min: [-4.3, -2.15, -6], max: [4.3, 2.15, 7] },
  shape: `// A small slide switch, drawn simply. All sizes are in mm. It lies on z = 0, with its legs below.
function main(cad) {
  const body = [-2.54, 0, 2.54].reduce(
    (all, x) => all.fuse(cad.makeBox([x - 0.3, -0.3, -6], [x + 0.3, 0.3, 0.5])),
    cad.makeBox([-4.3, -2.15, 0], [4.3, 2.15, 3.5]),
  );
  // The lever is a solid of its own, drawn towards the side it is off at.
  const lever = cad.makeBox([-2, -1, 3.5], [0, 1, 7]);
  return [{ shape: body, name: "Slide switch" }, { shape: lever, name: "Lever" }];
}
`,
};

const tilt: Known = {
  id: "tilt-switch",
  name: "Tilt switch",
  kind: "input",
  about: "A small can with a ball inside. It joins its two legs while it stands upright, and parts them when tipped.",
  words: ["tilt", "ball", "switch", "shake", "sw-520d", "sensor"],
  product: "SW-520D",
  notes: ["A run joins it as a press would."],
  choices: [],
  figures: figures(
    legs([
      ["a", "1"],
      ["b", "2"],
    ]),
    { twin_model: "tilt-switch" },
  ),
  ...drawn(
    [4.8, 4.8, 11],
    row(2),
    [
      ["Base", BLACK, [0, 0, 0], 2.4, 1.5],
      ["Can", SILVER, [0, 0, 1.5], 2.3, 9.5],
    ],
    0,
    TILT,
  ),
};

const PN = maker("onsemi PN2222 datasheet", "https://www.onsemi.com/download/data-sheet/pdf/pn2222-d.pdf");
const pnAmps = is(0.6, "A", PN, "IC Collector Current 600 mA");
const npn: Known = {
  id: "transistor-npn",
  name: "NPN transistor",
  kind: "basic",
  about: "A small switch that a pin works through a resistor, for loads the pin cannot feed itself.",
  words: ["transistor", "npn", "pn2222", "2n2222", "bjt", "switch"],
  product: "onsemi PN2222",
  notes: ["Put a resistor of about 1 kΩ between the pin and the base. Join the emitter to ground."],
  choices: [],
  figures: figures(
    legs([
      ["emitter", "E"],
      ["base", "B"],
      ["collector", "C"],
    ]).map((p) => ({ ...p, max_amps: pnAmps })),
    {
      twin_model: "npn",
    },
  ),
  ...drawn([5.68, 4.2, 5.3], row(3), [
    // The flat face with its print is what tells a TO-92 apart.
    ["Case", BLACK, [-2.4, -2, 0.5], [2.4, 0.6, 5.3]],
    ["Case", BLACK, [0, 0.1, 0.5], 2, 4.8],
    ["Print", WHITE, [-1.5, -2.1, 2.2], [1.5, -2, 3.8]],
  ]),
};

const IRLZ = maker("Infineon IRLZ44N datasheet", "https://www.infineon.com/dgdl/irlz44npbf.pdf");
const mosfet: Known = {
  id: "mosfet-n",
  name: "MOSFET",
  kind: "basic",
  about: "A switch for large loads, such as a motor or a light strip, that a pin works directly.",
  words: ["mosfet", "transistor", "irlz44n", "switch", "fet", "n-channel"],
  product: "Infineon IRLZ44N",
  notes: ["Join the source to ground, and put 10 kΩ from the gate to ground so that it stays off at the start."],
  choices: [],
  figures: figures(
    legs([
      ["gate", "G"],
      ["drain", "D"],
      ["source", "S"],
    ]),
    {
      twin_model: "mosfet",
      settings: { on_voltage: measured(is(4, "V", IRLZ, "RDS(on) 35 mΩ max at VGS = 4.0 V")) },
    },
  ),
  ...drawn([10, 4.6, 15.5], row(3), [
    ["Case", BLACK, [-5, -2.3, 0], [5, 2.3, 9]],
    ["Metal tab", SILVER, [-5, 1, 9], [-2, 2.2, 15.5]],
    ["Metal tab", SILVER, [2, 1, 9], [5, 2.2, 15.5]],
    ["Metal tab", SILVER, [-2, 1, 9], [2, 2.2, 10.5]],
    ["Metal tab", SILVER, [-2, 1, 14], [2, 2.2, 15.5]],
    ["Print", WHITE, [-3, -2.3, 4], [3, -2.25, 6]],
  ]),
};

const MB102 = maker(
  "Handson MB102 breadboard power supply datasheet",
  "https://alessandra-flammini.unibs.it/EG_FED/EG_AA2324/FE/Laboratorio/Datasheet%20componenti/alimentatore%20per%20breadboard%20mb102-ps.pdf",
);
const railAmps = is(0.7, "A", MB102, "Maximum output current: <700 mA");
const rail = (id: string, label: string, volts: number, x: number) =>
  pin(id, label, "source", is(volts, "V", MB102, `${volts} V output`), railAmps, at([x, 0, 0], LEGS));
const power: Known = {
  id: "breadboard-power",
  name: "Breadboard power module",
  kind: "basic",
  about: "Plugs onto a breadboard and gives 5 V and 3.3 V from a plug-in supply of 6.5 to 12 V.",
  words: ["power", "supply", "mb102", "breadboard", "5v", "3v3", "module"],
  product: "MB102",
  notes: [
    "It needs its own supply in its socket, which is not simulated. Join its ground to the board's ground, and not its 5 V to the board's 5 V.",
  ],
  choices: [],
  figures: figures([
    rail("5v", "5V", 5, -2.54),
    ground("gnd", "GND", at([0, 0, 0], LEGS)),
    rail("3v3", "3V3", 3.3, 2.54),
  ]),
  ...drawn([53, 32, 12.5], row(3), [
    pcb(53, 32, BLACK),
    ["Barrel socket", BLACK, [-26.5, -14, 1.6], [-13, -5, 12.5]],
    ["Socket mouth", SILVER, [-26.5, -11, 4], [-26, -8, 10]],
    ["USB socket", SILVER, [-26.5, 4, 1.6], [-14, 12, 8.5]],
    ["Regulators", BLACK, [-8, 6, 1.6], [-1.5, 12, 6]],
    ["Regulators", BLACK, [3, 6, 1.6], [9.5, 12, 6]],
    ["Capacitors", SILVER, [13, 9, 1.6], 3.2, 9],
    ["Switch", WHITE, [13, -11, 1.6], [20, -4, 7]],
    ["Switch", WHITE, [16.5, -7.5, 7], 2, 4],
    ["Jumpers", "#e8c51f", [23, -13, 1.6], [26, -5, 10]],
    ["Jumpers", "#e8c51f", [23, 5, 1.6], [26, 13, 10]],
  ]),
};

const E522 = maker("Energizer 522 datasheet", "https://data.energizer.com/pdfs/522.pdf");
const E522_AMPS = estimate("A 9 V block gives about 0.5 A for a short while, and much less for long.");
const nine: Known = {
  id: "battery-9v",
  name: "9 V battery",
  kind: "basic",
  about: "A small square battery, to feed a board through its VIN pin or socket.",
  words: ["battery", "9v", "block", "pp3", "power", "supply"],
  product: "Energizer 522",
  notes: ["Plus to VIN and minus to GND feeds an Uno. It is too weak for motors."],
  choices: [],
  figures: figures(
    [
      pin(
        "plus",
        "+",
        "source",
        is(9, "V", E522, "Nominal Voltage: 9.0 volts"),
        is(0.5, "A", E522_AMPS),
        at([-6.35, 0, 48.5], estimate("Its snaps are on top.")),
      ),
      ground("minus", "-", at([6.35, 0, 48.5], estimate("Its snaps are on top."))),
    ],
    {
      mass: weighs(is(0.045, "kg", E522, "Typical Weight: 45 grams")),
      settings: { library: word("battery-9v") },
    },
  ),
  sizes: { from: [E522], estimates: "The snaps." },
  box_mm: { min: [-13.25, -8.75, 0], max: [13.25, 8.75, 48.5] },
  shape: `// A 9 V block, Energizer 522: black case, copper top and the two snaps. In mm, the maker's sizes.
function main(cad) {
  const snap = (x) => cad.makeCylinder(2.9, 2.1, [x, 0, 46.4]);
  return [
    { shape: cad.makeBox([-13.25, -8.75, 0], [13.25, 8.75, 36]), name: "Case", colour: "#1b1c20" },
    { shape: cad.makeBox([-13.25, -8.75, 36], [13.25, 8.75, 46.4]), name: "Top", colour: "#b8722f" },
    { shape: snap(-6.35).fuse(snap(6.35)), name: "Snaps", colour: "#c9ccd2" },
  ];
}
`,
};

const SIGNAL = estimate("A small signal output.");
const PIR = maker(
  "HC-SR501 PIR motion detector sheet",
  "https://cdn.shopify.com/s/files/1/0015/7571/4865/files/datasheet.pdf",
);
const pir: Known = {
  id: "motion-hc-sr501",
  name: "Motion sensor",
  kind: "input",
  about: "It notices a warm body that moves in front of it, and raises its output.",
  words: ["motion", "movement", "pir", "hc-sr501", "infrared", "presence", "sensor"],
  product: "HC-SR501",
  notes: ["Its output is 3.3 V when it sees movement. A real one needs about a minute after power on."],
  choices: [],
  figures: figures(
    [
      pin(
        "vcc",
        "VCC",
        "supply",
        is(5, "V", PIR, "DC 4.5 to 20 V", { range: [4.5, 20] }),
        is(0.001, "A", estimate("The sheet gives 50 µA at rest.")),
        at([-2.54, 0, 0], LEGS),
      ),
      pin("out", "OUT", "output", is(3.3, "V", PIR, "High 3.3 V"), is(0.005, "A", SIGNAL), at([0, 0, 0], LEGS)),
      ground("ground", "GND", at([2.54, 0, 0], LEGS)),
    ],
    { twin_model: "motion-sensor" },
  ),
  ...drawn([32, 24, 18], row(3), [
    pcb(32, 24, "#1d7a46"),
    // The white dome of a motion sensor.
    ["Dome", WHITE, [0, 0, 1.6], 11.5, 6],
    ["Dome", WHITE, [0, 0, 7.6], 10, 5],
    ["Dome", WHITE, [0, 0, 12.6], 7.5, 3.4],
    ["Dome", WHITE, [0, 0, 16], 4, 2],
  ]),
};

const SRD = maker("Songle SRD-05VDC-SL-C relay, datasheet figures", "https://www.lcsc.com/product-detail/C35449.html");
const contact = (id: string, label: string, x: number) =>
  pin(id, label, "passive", IN_CIRCUIT, is(10, "A", SRD, "10 A 28 V DC"), at([x, 6, 0], LEGS));
const relayPlaces: [number, number][] = [
  [-2.54, -6],
  [0, -6],
  [2.54, -6],
  [-5.08, 6],
  [0, 6],
  [5.08, 6],
];
const relay: Known = {
  id: "relay-5v",
  name: "Relay",
  kind: "output",
  about: "A switch that a pin works, for something on a circuit of its own. It clicks.",
  words: ["relay", "switch", "srd-05vdc", "ky-019", "module"],
  product: "Module with a Songle SRD-05VDC-SL-C, on at a high signal",
  notes: ["COM is joined to NC at rest, and to NO while S is high. Never wire mains to it from this drawing."],
  choices: [],
  figures: figures(
    [
      pin(
        "signal",
        "S",
        "input",
        is(5, "V", estimate("It drives a transistor on the module."), undefined, { range: [2.5, 5.5] }),
        NOT_GIVEN,
        at([-2.54, -6, 0], LEGS),
      ),
      pin(
        "vcc",
        "+",
        "supply",
        is(5, "V", SRD, "Coil 5 V", { range: [4.5, 5.5] }),
        is(0.0714, "A", SRD, "Coil current 71.4 mA"),
        at([0, -6, 0], LEGS),
      ),
      ground("ground", "−", at([2.54, -6, 0], LEGS)),
      contact("no", "NO", -5.08),
      contact("com", "COM", 0),
      contact("nc", "NC", 5.08),
    ],
    { twin_model: "relay" },
  ),
  ...drawn([34, 26, 18], relayPlaces, [
    pcb(34, 26),
    ["Relay", "#2a7fd6", [-10, -8, 1.6], [10, 8, 18]],
    ["Print", WHITE, [-7, -4, 17.9], [7, -1, 18]],
    ["Screw terminals", BLUE, [10, -8, 1.6], [17, 8, 11]],
    ["Screws", SILVER, [13.5, -5, 11], 1.7, 1],
    ["Screws", SILVER, [13.5, 0, 11], 1.7, 1],
    ["Screws", SILVER, [13.5, 5, 11], 1.7, 1],
    ["Light", RED_LIT, [-14, 8, 1.6], [-12, 10, 3]],
  ]),
};

/** Two rows of legs, the first from left to right at the front and the second at the back. */
function twoRows(names: [id: string, label: string][][], apart: number) {
  const places = names.flatMap((side, n) =>
    row(side.length).map((x): [number, number] => [x, ((n ? 1 : -1) * apart) / 2]),
  );
  const pins = names.flat().map(([id, label], n) => leg(id, label, ...(places[n] as [number, number])));
  return { places, pins };
}

const HC595 = maker("TI SN74HC595 datasheet", "https://www.ti.com/lit/ds/symlink/sn74hc595.pdf");
const chip = twoRows(
  [
    [
      ["q1", "QB"],
      ["q2", "QC"],
      ["q3", "QD"],
      ["q4", "QE"],
      ["q5", "QF"],
      ["q6", "QG"],
      ["q7", "QH"],
      ["ground", "GND"],
    ],
    [
      ["power", "VCC"],
      ["q0", "QA"],
      ["data", "SER"],
      ["enable", "OE"],
      ["latch", "RCLK"],
      ["clock", "SRCLK"],
      ["clear", "SRCLR"],
      ["next", "QH'"],
    ],
  ],
  7.62,
);
const vcc595 = is(5, "V", HC595, "VCC 2 to 6 V", { range: [2, 6] });
const out595 = is(0.035, "A", HC595, "Continuous output current ±35 mA");
const shift: Known = {
  id: "shift-register-74hc595",
  name: "Shift register",
  kind: "basic",
  about: "Three pins of a board set eight outputs, one bit after the other.",
  words: ["shift", "register", "74hc595", "595", "outputs", "expander", "chip"],
  product: "TI SN74HC595N",
  notes: ["Join SRCLR to 5 V and OE to ground. Put a resistor in line with each light it drives."],
  choices: [],
  figures: figures(
    chip.pins.map((p): Pin => {
      if (p.id === "ground") return ground(p.id, p.label, p.place);
      if (p.id === "power") {
        const most = is(0.07, "A", HC595, "±70 mA through VCC or GND");
        return { ...p, role: "supply", volts: vcc595, max_amps: most };
      }
      if (p.id === "next" || /^q\d$/.test(p.id)) return { ...p, role: "output", volts: vcc595, max_amps: out595 };
      return { ...p, role: "input", volts: is(5, "V", HC595, "VIH 3.15 V at 4.5 V", { range: [3.15, 6] }) };
    }),
    { twin_model: "shift-register" },
  ),
  ...drawn([20.3, 7.2, 4], chip.places, [
    ["Chip", BLACK, [-10.15, -3.2, 0.5], [10.15, 3.2, 4]],
    ["Print", WHITE, [-8.8, -2.4, 3.9], 0.6, 0.1],
    ["Print", WHITE, [-6, -0.7, 3.9], [6, 0.7, 4]],
  ]),
  // Its legs stand a little outside its body.
  box_mm: { min: [-10.15, -4.11, -6], max: [10.15, 4.11, 4] },
};

const SEG = sheet("SC56-11EWA");
const segAmps = is(0.03, "A", SEG, "DC Forward Current 30 mA");
const digit = twoRows(
  [
    [
      ["e", "E"],
      ["d", "D"],
      ["common", "−"],
      ["c", "C"],
      ["dp", "DP"],
    ],
    [
      ["g", "G"],
      ["f", "F"],
      ["common_2", "−"],
      ["a", "A"],
      ["b", "B"],
    ],
  ],
  15.24,
);
const sevenSegment: Known = {
  id: "seven-segment",
  name: "Number display",
  kind: "output",
  about: "Seven bars of light and a dot, which show one digit.",
  words: ["seven", "segment", "7-segment", "digit", "number", "display", "led"],
  product: "Kingbright SC56-11EWA, 14.2 mm, common cathode",
  notes: ["Both − pins go to ground. Each bar needs its own resistor, such as 220 Ω."],
  choices: [],
  figures: figures(
    digit.pins.map((p) => ({ ...p, max_amps: segAmps })),
    {
      twin_model: "seven-segment",
      joined_pins: [["common", "common_2"]],
      settings: {
        library: word("seven-segment"),
        forward_voltage: measured(is(1.9, "V", SEG, "VF typ. 1.9", { conditions: "At 10 mA." })),
        max_current: measured(segAmps),
      },
    },
  ),
  ...drawn([12.5, 19, 8], digit.places, [...display(12.5, 19, 8), ...eight(0, 8)]),
};

const SEG4 = sheet("CC56-12EWA");
const seg4Amps = is(0.03, "A", SEG4, "DC Forward Current 30 mA");
const four = twoRows(
  [
    [
      ["e", "E"],
      ["d", "D"],
      ["dp", "DP"],
      ["c", "C"],
      ["g", "G"],
      ["digit_4", "DIG4"],
    ],
    [
      ["digit_1", "DIG1"],
      ["a", "A"],
      ["f", "F"],
      ["digit_2", "DIG2"],
      ["digit_3", "DIG3"],
      ["b", "B"],
    ],
  ],
  15.24,
);
const fourDigits: Known = {
  id: "seven-segment-4",
  name: "Four-digit display",
  kind: "output",
  about: "Four digits of seven bars each, for a time or a count. A sketch lights one digit after the other, fast.",
  words: ["seven", "segment", "7-segment", "4-digit", "four", "number", "clock", "display", "led", "5641as"],
  product: "Kingbright CC56-12EWA, 14.2 mm, common cathode, the pinout of a 5641AS",
  notes: [
    "Give each bar its own resistor of 1 kΩ or more: a DIG pin, which goes low to light its digit, takes all eight.",
  ],
  choices: [],
  figures: figures(
    four.pins.map((p) => ({ ...p, max_amps: seg4Amps })),
    {
      twin_model: "four-digits",
      settings: {
        library: word("seven-segment-4"),
        forward_voltage: measured(is(1.9, "V", SEG4, "VF typ. 1.9", { conditions: "At 10 mA." })),
        max_current: measured(seg4Amps),
      },
    },
  ),
  ...drawn([50.3, 19, 8.1], four.places, [
    ...display(50.3, 19, 8.1),
    ...[-18.9, -6.3, 6.3, 18.9].flatMap((x) => eight(x, 8.1)),
  ]),
};

const MAX = maker(
  "Maxim MAX7219 datasheet",
  "https://www.analog.com/media/en/technical-documentation/data-sheets/MAX7219-MAX7221.pdf",
);
const logic = (id: string, label: string, x: number) =>
  pin(
    id,
    label,
    "input",
    is(5, "V", MAX, "VIH 3.5 V at a 5 V supply", { range: [3.5, 5.5] }),
    NOT_GIVEN,
    at([x, 0, 0], LEGS),
  );
const matrix: Known = {
  id: "led-matrix-max7219",
  name: "Dot matrix",
  kind: "output",
  about: "64 red dots in a square, for letters and small pictures. Three pins of a board fill it.",
  words: ["matrix", "dot", "8x8", "max7219", "display", "led", "screen"],
  product: "Module with an 8 by 8 matrix and a Maxim MAX7219, common as FC-16",
  notes: ["One module only: its DOUT, for a second one in a row, is left out."],
  choices: [],
  figures: figures(
    [
      pin(
        "vcc",
        "VCC",
        "supply",
        is(5, "V", MAX, "V+ 4.0 to 5.5 V", { range: [4, 5.5] }),
        is(0.33, "A", MAX, "Operating supply current 330 mA at most"),
        at([-5.08, 0, 0], LEGS),
      ),
      ground("ground", "GND", at([-2.54, 0, 0], LEGS)),
      logic("data", "DIN", 0),
      logic("select", "CS", 2.54),
      logic("clock", "CLK", 5.08),
    ],
    { twin_model: "led-matrix" },
  ),
  ...drawn([32, 32, 14], row(5), [
    pcb(32, 32),
    ["Face", BLACK, [-16, -16, 1.6], [16, 16, 13.8]],
    ...[...Array(64).keys()].map(
      (n): Piece => ["Dots", "#7a2a2e", [-14 + (n % 8) * 4, -14 + Math.floor(n / 8) * 4, 13.8], 1.4, 0.2],
    ),
  ]),
};

const BYJ = maker(
  "Kiatronics 28BYJ-48 5 V stepper motor sheet",
  "https://www.mouser.com/datasheet/2/758/stepd-01-data-sheet-1143075.pdf",
);
const coil = (id: string, label: string, x: number) =>
  pin(
    id,
    label,
    "input",
    is(5, "V", estimate("It drives a ULN2003 on the module."), undefined, { range: [2.4, 5.5] }),
    NOT_GIVEN,
    at([x, 20, 0], LEGS),
  );
const steps: Known = {
  id: "stepper-28byj-48",
  name: "Stepper motor",
  kind: "motor",
  about: "A motor that turns in small exact steps, to a place that the sketch chooses. It comes with its driver board.",
  words: ["stepper", "step", "motor", "28byj-48", "28byj", "uln2003", "turn", "angle"],
  product: "28BYJ-48, 5 V, with a ULN2003 driver board",
  notes: ["4096 half steps turn its shaft once. It manages about 15 turns a minute, and loses steps above that."],
  choices: [],
  figures: figures(
    [
      coil("in1", "IN1", -6.35),
      coil("in2", "IN2", -3.81),
      coil("in3", "IN3", -1.27),
      coil("in4", "IN4", 1.27),
      pin(
        "vcc",
        "+",
        "supply",
        is(5, "V", BYJ, "Rated voltage 5 VDC", { range: [4.5, 5.5] }),
        is(0.24, "A", estimate("Two coils of 50 Ω on 5 V, and the board's lights.")),
        at([3.81, 20, 0], LEGS),
      ),
      ground("ground", "−", at([6.35, 20, 0], LEGS)),
    ],
    {
      twin_model: "stepper",
      actuator: {
        moves: "turns",
        control: { control: "voltage" },
        ratings: [
          {
            volts: is(5, "V", BYJ, "Rated voltage 5 VDC"),
            stall_strength: is(34.3, "N*mm", BYJ, "In-traction torque > 34.3 mN·m"),
            free_speed: is(90, "deg/s", BYJ, "15 RPM"),
            free_amps: NOT_GIVEN,
            // What a run counts against its supply.
            stall_amps: is(0.24, "A", estimate("Two coils of 50 Ω on 5 V, and the board's lights.")),
            idle_amps: NOT_GIVEN,
          },
        ],
        inertia: NOT_GIVEN,
      },
    },
  ),
  sizes: { from: [BYJ], estimates: "The driver board, and where it lies behind the motor." },
  shaft: { at_mm: [0, 0, 29], axis: [0, 0, 1] },
  box_mm: { min: [-17.5, -22, -6], max: [17.5, 36, 29] },
  shape: `// A 28BYJ-48 stepper with its driver board behind it. All sizes are in mm. The shaft stands up on x = 0, y = 0.
function main(cad) {
  const body = cad.makeCylinder(14, 19, [0, -8, 0], [0, 0, 1]);
  const shaft = cad.makeCylinder(2.5, 10, [0, 0, 19], [0, 0, 1]);
  const board = cad.makeBox([-17.5, 5, 0], [17.5, 36, 2]);
  const pins = [-6.35, -3.81, -1.27, 1.27, 3.81, 6.35]
    .map((x) => cad.makeBox([x - 0.3, 19.7, -6], [x + 0.3, 20.3, 0]))
    .reduce((a, b) => a.fuse(b));
  return [
    { shape: body, name: "Motor", colour: "#c9ccd2" },
    { shape: shaft, name: "Shaft", colour: "#d8b24a" },
    { shape: board, name: "Driver board", colour: "#1d7a46" },
    { shape: pins, name: "Pins", colour: "#d8b24a" },
  ];
}
`,
};

const DS = maker(
  "Maxim DS1307 datasheet",
  "https://www.analog.com/media/en/technical-documentation/data-sheets/DS1307.pdf",
);
const MPU = maker(
  "InvenSense MPU-6000 and MPU-6050 product specification",
  "https://invensense.tdk.com/wp-content/uploads/2015/02/MPU-6000-Datasheet1.pdf",
);
const DHT = maker(
  "Aosong DHT11 sheet, at Mouser",
  "https://www.mouser.com/datasheet/2/758/DHT11-Technical-Data-Sheet-Translated-Version-1143054.pdf",
);

/** A module on the I2C bus, with its pins in a row. */
function onTheBus(from: Source, supply: [number, number], amps: Source, most: number): Pin[] {
  const volts = is(5, "V", from, `${supply[0]} to ${supply[1]} V`, { range: supply });
  const line = (id: string, label: string, role: Pin["role"], x: number) =>
    pin(id, label, role, volts, NOT_GIVEN, at([x, 0, 0], LEGS));
  return [
    pin("power", "VCC", "supply", volts, is(most, "A", amps), at([-3.81, 0, 0], LEGS)),
    ground("ground", "GND", at([-1.27, 0, 0], LEGS)),
    line("clock", "SCL", "input", 1.27),
    line("data", "SDA", "input_or_output", 3.81),
  ];
}

const chipPart = (
  part: Pick<Known, "id" | "name" | "about" | "words" | "product" | "notes">,
  pins: Pin[],
  twin: string,
) => ({
  ...part,
  kind: "input" as const,
  choices: [],
  figures: figures(pins, { twin_model: twin, settings: { library: word(part.id) } }),
});

const rtc: Known = {
  ...chipPart(
    {
      id: "clock-ds1307",
      name: "Clock",
      about: "It keeps the date and the time, also while the board is off, when it has its coin cell.",
      words: ["clock", "time", "date", "rtc", "ds1307", "calendar"],
      product: "Module with a Maxim DS1307, at address 0x68",
      notes: ["It has the same address as the motion chip MPU-6050, so only one of them fits on one bus."],
    },
    onTheBus(DS, [4.5, 5.5], estimate("The chip takes 1.5 mA, and the module has a light."), 0.01),
    "clock",
  ),
  ...drawn([28, 26, 5.6], row(4), [
    pcb(28, 26),
    ["Coin cell", SILVER, [5, 0, 1.6], 8, 4],
    ["Chips", BLACK, [-11, -4, 1.6], [-5, 5, 3.6]],
    ["Crystal", SILVER, [-11, 8, 1.6], [-5, 11, 4]],
  ]),
};

const mpu: Known = {
  ...chipPart(
    {
      id: "motion-mpu6050",
      name: "Tilt and motion chip",
      about: "It senses which way is down and how fast it is turned.",
      words: ["motion", "tilt", "gyro", "accelerometer", "imu", "mpu6050", "mpu-6050", "gy-521"],
      product: "GY-521 module with an InvenSense MPU-6050, at address 0x68",
      notes: ["The module takes 3.3 to 5 V, because it has its own regulator. AD0 is left open."],
    },
    onTheBus(MPU, [3, 5.5], estimate("The chip takes 3.9 mA, and the module has a regulator and a light."), 0.01),
    "motion-chip",
  ),
  ...drawn([21, 16, 3], row(4), [
    pcb(21, 16),
    ["Chip", BLACK, [-2, -2, 1.6], [2, 2, 3]],
    ["Pads", GOLD, [-9, 5, 1.6], 1.5, 0.1],
    ["Pads", GOLD, [9, 5, 1.6], 1.5, 0.1],
  ]),
};

const dht: Known = {
  ...chipPart(
    {
      id: "humidity-dht11",
      name: "Temperature and humidity sensor",
      about: "It measures how warm and how damp the air is, and sends both over one wire.",
      words: ["temperature", "humidity", "dht", "dht11", "weather", "air", "sensor"],
      product: "DHT11 module of three pins, with its pull-up resistor",
      notes: ["Ask it once a second at the most."],
    },
    [
      pin(
        "data",
        "S",
        "output",
        is(5, "V", DHT, "3.3 to 5.5 V", { range: [3, 5.5] }),
        NOT_GIVEN,
        at([-2.54, 0, 0], LEGS),
      ),
      pin(
        "vcc",
        "+",
        "supply",
        is(5, "V", DHT, "3.3 to 5.5 V", { range: [3.3, 5.5] }),
        is(0.0025, "A", DHT, "2.5 mA at most"),
        at([0, 0, 0], LEGS),
      ),
      ground("ground", "−", at([2.54, 0, 0], LEGS)),
    ],
    "dht11",
  ),
  ...drawn([15, 28, 8], row(3), [
    pcb(15, 28, BLACK),
    // The blue case with its slats is the sensor.
    ["Sensor", "#2a7fd6", [-6, -5, 1.6], [6, 11, 6.5]],
    ...[-3, 0, 3, 6, 9].map((y): Piece => ["Sensor", "#2a7fd6", [-6, y - 0.8, 6.5], [6, y + 0.8, 8]]),
  ]),
};

const KEYS = maker(
  "Parallax 4x4 Matrix Membrane Keypad #27899",
  "https://www.parallax.com/product/4x4-matrix-membrane-keypad/",
);
const keypadPin = (id: string, x: number): Pin =>
  pin(
    id,
    id.toUpperCase(),
    "passive",
    IN_CIRCUIT,
    is(0.03, "A", KEYS, "Maximum rating 35 mA at 12 V"),
    at([x, -38, 0], LEGS),
  );
const keys: Known = {
  id: "keypad-4x4",
  name: "Keypad",
  kind: "input",
  about: "16 keys in four rows and four columns, for a code or a choice.",
  words: ["keypad", "keys", "4x4", "membrane", "number", "pin", "code", "matrix"],
  product: "4 by 4 membrane keypad",
  notes: ["Eight pins of a board: R1 to R4 are the rows from the top, C1 to C4 the columns from the left."],
  choices: [],
  figures: figures(
    ["r1", "r2", "r3", "r4", "c1", "c2", "c3", "c4"].map((id, n) => keypadPin(id, row(8)[n] as number)),
    { twin_model: "keypad" },
  ),
  ...drawn(
    [70, 77, 1],
    row(8),
    [
      ["Pad", BLACK, [-35, -38.5, 0], [35, 38.5, 0.6]],
      ...[..."123A456B789C*0#D"].map((key, n): Piece => {
        const [x, y] = [-31 + (n % 4) * 16.5, 20 - Math.floor(n / 4) * 17];
        const [name, colour] = /\d/.test(key)
          ? ["Number keys", BLUE]
          : /[A-D]/.test(key)
            ? ["Letter keys", RED_LIT]
            : ["Sign keys", "#e8862a"];
        return [name as string, colour as string, [x, y, 0.6], [x + 12.5, y + 12.5, 1]];
      }),
    ],
    -38,
    KEYS,
  ),
};

const VS = maker(
  "VS1838B infrared receiver datasheet",
  "https://www.alldatasheet.com/datasheet-pdf/pdf/1132465/ETC2/VS1838B.html",
);
const receiver: Known = {
  ...chipPart(
    {
      id: "ir-receiver-vs1838b",
      name: "Remote control receiver",
      about: "It hears an infrared remote, and tells a board which key was pressed. The remote comes with it.",
      words: ["ir", "infrared", "remote", "receiver", "vs1838b", "ky-022", "nec", "control"],
      product: "KY-022 module with a VS1838B receiver, and a 21-key remote that sends NEC codes",
      notes: ["The remote is held in the hand, so it is no part of the product."],
    },
    [
      pin(
        "signal",
        "S",
        "output",
        is(5, "V", VS, "2.7 to 5.5 V", { range: [2.7, 5.5] }),
        NOT_GIVEN,
        at([-2.54, 0, 0], LEGS),
      ),
      pin(
        "vcc",
        "+",
        "supply",
        is(5, "V", VS, "2.7 to 5.5 V", { range: [2.7, 5.5] }),
        is(0.0015, "A", VS, "Supply current 1.5 mA at most"),
        at([0, 0, 0], LEGS),
      ),
      ground("ground", "−", at([2.54, 0, 0], LEGS)),
    ],
    "ir-receiver",
  ),
  ...drawn([15, 19, 8], row(3), [
    pcb(15, 19, BLACK),
    ["Receiver", "#2b2d33", [-4, -1, 1.6], [4, 3, 8]],
    ["Receiver", "#2b2d33", [0, 3, 5], 2.5, 2, "y"],
    ["Light", RED_LIT, [-6, -8, 1.6], [-4, -6, 3]],
  ]),
};

const RC = maker("NXP MFRC522 datasheet", "https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf");
const rcVolts = is(3.3, "V", RC, "Supply 2.5 to 3.6 V", { range: [2.5, 3.6] });
const rcSignal = is(
  3.3,
  "V",
  estimate("Kits join these to a 5 V board, which the chip's sheet does not allow."),
  undefined,
  {
    range: [2.3, 5.5],
  },
);
const rcPin = (id: string, label: string, role: Pin["role"], volts: Pin["volts"], amps: Pin["max_amps"], n: number) =>
  pin(id, label, role, volts, amps, at([row(8)[n] as number, -18, 0], LEGS));
const reader: Known = {
  id: "card-reader-rc522",
  name: "Card reader",
  kind: "input",
  about: "It reads the number of a card or key fob that is held to it, as a door lock does.",
  words: ["rfid", "nfc", "card", "tag", "fob", "rc522", "mfrc522", "reader", "access"],
  product: "RC522 module with an NXP MFRC522, with a card and a key fob",
  notes: [
    "Give 3.3V only 3.3 V: 5 V breaks it. It talks over SPI: SDA is its select pin.",
    "The maker allows 3.6 V on its signal pins. Kits wire them to an Uno's 5 V pins, and last, but nobody promises it.",
  ],
  choices: [],
  figures: figures(
    [
      rcPin("select", "SDA", "input", rcSignal, NOT_GIVEN, 0),
      rcPin("clock", "SCK", "input", rcSignal, NOT_GIVEN, 1),
      rcPin("data", "MOSI", "input", rcSignal, NOT_GIVEN, 2),
      rcPin("reply", "MISO", "output", rcVolts, is(0.004, "A", RC, "IOH 4 mA"), 3),
      rcPin("irq", "IRQ", "passive", IN_CIRCUIT, NOT_GIVEN, 4),
      ground("ground", "GND", at([row(8)[5] as number, -18, 0], LEGS)),
      rcPin("reset", "RST", "input", rcSignal, NOT_GIVEN, 6),
      rcPin("power", "3.3V", "supply", rcVolts, is(0.03, "A", estimate("Module sellers give 13 to 26 mA.")), 7),
    ],
    { twin_model: "card-reader" },
  ),
  ...drawn(
    [40, 60, 4],
    row(8),
    [
      pcb(40, 60),
      // The antenna is the loop printed at the far end.
      ["Antenna", GOLD, [-17, 2, 1.6], [17, 3, 1.8]],
      ["Antenna", GOLD, [-17, 26, 1.6], [17, 27, 1.8]],
      ["Antenna", GOLD, [-17, 3, 1.6], [-16, 26, 1.8]],
      ["Antenna", GOLD, [16, 3, 1.6], [17, 26, 1.8]],
      ["Chips", BLACK, [-4, -10, 1.6], [4, -2, 3]],
      ["Crystal", SILVER, [8, -8, 1.6], [12, -3, 4]],
    ],
    -18,
  ),
};

export const kit: Known[] = [
  keys,
  receiver,
  reader,
  rtc,
  mpu,
  dht,
  fourDigits,
  matrix,
  steps,
  pir,
  relay,
  shift,
  sevenSegment,
  led("green", "WP7113SGD", 2.2, 0.025, []),
  led("yellow", "WP7113SYD", 2, 0.03, []),
  led("blue", "WP7113QBC-D", 3.3, 0.03, []),
  led("white", "WP7113QWC-D", 3.3, 0.03, []),
  rgb,
  photoresistor,
  thermistor,
  water,
  sound,
  stick,
  slide,
  tilt,
  npn,
  mosfet,
  power,
  nine,
];
