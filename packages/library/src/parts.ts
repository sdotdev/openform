// The parts that are wired to a board.
import type { PinAbility } from "@openform/contracts";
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
  type Source,
  unknown,
  weighs,
  whole,
} from "./known.ts";

const IN_CIRCUIT = unknown("It takes whatever the circuit gives it.");
const ON_A_LEAD = unknown("It is in a plug at the end of a loose lead, so it has no place on the part.");
const NOT_DRAWN = unknown("The maker's drawing does not show where it is.");

const B3F = maker("Omron B3F datasheet", "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf");
const pressAmps = is(0.05, "A", B3F, "1 to 50 mA, 3 to 24 VDC");
/** Legs 1 and 2 are on one side and are one contact, 3 and 4 the other. */
const leg = (id: string, label: string, x: number, y: number) =>
  pin(id, label, "passive", IN_CIRCUIT, pressAmps, at([x, y, 0], B3F, "6.5 by 4.5 between the holes"));

const button: Known = {
  id: "push-button",
  name: "Push button",
  kind: "input",
  about: "A small button. It joins its two sides while it is pressed.",
  words: ["button", "push", "tactile", "tact", "switch", "momentary"],
  product: "Omron B3F-1000, 6 × 6 mm",
  notes: ["Wire one leg of the side a and one of the side b. The two legs of a side are always joined."],
  choices: [],
  figures: {
    twin_model: "push-button",
    mass: weighs(is(0.00025, "kg", B3F, "6 × 6 mm models: approx. 0.25 g")),
    pins: [
      leg("a1", "1", -3.25, 2.25),
      leg("a2", "2", 3.25, 2.25),
      leg("b1", "3", -3.25, -2.25),
      leg("b2", "4", 3.25, -2.25),
    ],
    joined_pins: [
      ["a1", "a2"],
      ["b1", "b2"],
    ],
    shared_limits: [],
    settings: {},
  },
  sizes: { from: [B3F], estimates: "None." },
  box_mm: { min: [-3.4, -3, -3.5], max: [3.4, 3, 4.3] },
  shape: `// A push button of 6 by 6 mm, Omron B3F-1000, drawn simply. All sizes are in mm and the
// maker's. It lies on z = 0, with its legs below.
function main(cad) {
  let button = cad.makeBox([-3, -3, 0], [3, 3, 3.4]);
  for (const x of [-3.25, 3.25]) {
    for (const y of [-2.25, 2.25]) {
      // Out of the side and down.
      button = button
        .fuse(cad.makeBox([Math.min(x, 0), y - 0.35, 0.3], [Math.max(x, 0), y + 0.35, 0.6]))
        .fuse(cad.makeBox([x - 0.15, y - 0.35, -3.5], [x + 0.15, y + 0.35, 0.6]));
    }
  }
  // The cap is a solid of its own: what moves is drawn as one.
  const cap = cad.makeCylinder(1.75, 0.9, [0, 0, 3.4]);
  return [
    { shape: button, name: "Push button", colour: "#2b2d33" },
    { shape: cap, name: "Cap", colour: "#d2262f" },
  ];
}
`,
};

const MX = maker("Cherry key modules, June 2002, page 6", "https://www.farnell.com/datasheets/16916.pdf");
const MX_RED = maker("Cherry MX1A-Lxxx datasheet, 17 December 2015", "https://www.farnell.com/datasheets/2301173.pdf");
const keyAmps = is(0.01, "A", MX_RED, "Switching current: 10 mA AC/DC max., switching voltage 12 V max.");

const key: Known = {
  id: "key-switch-mx",
  name: "Key switch",
  kind: "input",
  about: "The switch under one key of a keyboard. A cap goes on top. It joins its two pins while the key is down.",
  words: ["key", "keyboard", "mechanical", "switch", "cherry", "mx", "red", "macropad"],
  product: "Cherry MX Red, MX1A-L1NW",
  notes: [
    "It fits a square hole of 14 mm in a plate of 1.5 mm. Two keys stand 19.05 mm apart.",
    "The cap is a part of its own.",
  ],
  choices: [],
  figures: {
    twin_model: "key-switch",
    mass: weighs(NOT_GIVEN),
    pins: [
      pin("a", "1", "passive", IN_CIRCUIT, keyAmps, at([-3.81, 2.54, 0], MX, "layout of the board, on a grid of 1.27")),
      pin("b", "2", "passive", IN_CIRCUIT, keyAmps, at([2.54, 5.08, 0], MX, "layout of the board, on a grid of 1.27")),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {},
  },
  sizes: { from: [MX], estimates: "How far the upper half leans in, and how thick the pins are." },
  box_mm: { min: [-7.8, -7.8, -3.3], max: [7.8, 7.8, 15.2] },
  shape: `// The switch of a key, Cherry MX, drawn simply. All sizes are in mm. It stands on a circuit
// board at z = 0, with its pins below. 15.6 wide, 14 in the plate, 5 below the rim, 11.6 to
// the top of the case and 3.6 more to the top of the stem are the maker's.
function main(cad) {
  const square = (side, z) => cad.drawRectangle(side, side).sketchOnPlane("XY", z);
  let key = square(14, 0)
    .extrude(5)
    .fuse(square(15.6, 5).extrude(1))
    .fuse(square(14, 6).loftWith(square(10, 11.6)))
    .fuse(cad.makeCylinder(2, 3.8, [0, 0, -3.3]));
  for (const [x, y] of [[-3.81, 2.54], [2.54, 5.08]]) {
    key = key.fuse(cad.makeBox([x - 0.5, y - 0.2, -3.3], [x + 0.5, y + 0.2, 0.5]));
  }
  // The two pins that hold it on the circuit board.
  for (const x of [-5.08, 5.08]) key = key.fuse(cad.makeCylinder(0.8, 3.8, [x, 0, -3.3]));
  const stem = cad.makeBox([-2, -0.6, 11.6], [2, 0.6, 15.2]).fuse(cad.makeBox([-0.6, -2, 11.6], [0.6, 2, 15.2]));
  return [
    { shape: key, name: "Key switch", colour: "#2b2d33" },
    { shape: stem, name: "Stem", colour: "#d2262f" },
  ];
}
`,
};

const KINGBRIGHT = maker(
  "Kingbright WP7113SRD/D datasheet, DSAF2433, 11 May 2007",
  "https://faculty-web.msoe.edu/johnsontimoj/CE3101/files3101/red_led_spec.pdf",
);
const most = is(0.03, "A", KINGBRIGHT, "DC Forward Current 30 mA");

const led: Known = {
  id: "led-red-5mm",
  name: "Red LED",
  kind: "output",
  about: "A small red light. It needs a resistor in line with it, such as 220 Ω, or it burns out.",
  words: ["led", "light", "lamp", "red", "diode", "5mm"],
  product: "Kingbright WP7113SRD/D, 5 mm",
  notes: ["The long leg is plus. The other way round it stays dark."],
  choices: [],
  figures: {
    twin_model: "light",
    mass: weighs(NOT_GIVEN),
    pins: [
      pin("plus", "+", "passive", IN_CIRCUIT, most, at([1.27, 0, 0], KINGBRIGHT, "2.54 between the legs")),
      pin("minus", "−", "passive", IN_CIRCUIT, most, at([-1.27, 0, 0], KINGBRIGHT, "2.54 between the legs")),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {
      forward_voltage: measured(
        is(1.85, "V", KINGBRIGHT, "VF, typ. 1.85, max. 2.5", { conditions: "At 20 mA and 25 °C." }),
      ),
      max_current: measured(most),
      colour: { kind: "word", value: "red" },
    },
  },
  sizes: { from: [KINGBRIGHT], estimates: "None. The longer leg is drawn 5 mm shorter than it is sold." },
  box_mm: { min: [-2.95, -2.94, -22], max: [2.95, 2.94, 8.6] },
  shape: `// A light of 5 mm, Kingbright WP7113, drawn simply. All sizes are in mm and the maker's. The
// rim lies on z = 0, with the legs below. The long one is plus. They are cut to 22 and 20.5.
function main(cad) {
  let light = cad
    .makeCylinder(2.95, 1)
    .fuse(cad.makeCylinder(2.5, 6.1))
    .fuse(cad.makeSphere(2.5).translate([0, 0, 6.1]));
  const [plus, minus] = [[1.27, 22], [-1.27, 20.5]].map(([x, long]) => cad.makeBox([x - 0.25, -0.25, -long], [x + 0.25, 0.25, 0]));
  return [
    { shape: light, name: "Lens", colour: "#d2262f" },
    { shape: plus.fuse(minus), name: "Legs", colour: "#c9ccd2" },
  ];
}
`,
};

const CMF = maker("Vishay Dale CMF Industrial datasheet, CMF55", "https://www.farnell.com/datasheets/2574617.pdf");
const resistorEnd = (id: string, x: number) =>
  pin(
    id,
    id,
    "passive",
    IN_CIRCUIT,
    unknown("It depends on the resistance: it can take 0.5 W."),
    at([x, 0, 1.15], estimate("The wires are bent down 10.16 apart, which is usual.")),
  );

const resistor: Known = {
  id: "resistor",
  name: "Resistor",
  kind: "basic",
  about: "Limits the current. In line with a light it keeps the light from burning out.",
  words: ["resistor", "ohm", "resistance", "pull-up", "pullup"],
  product: "Vishay CMF55, 0.5 W",
  notes: ["It has no right way round."],
  choices: [{ setting: "resistance", label: "Resistance", unit: "ohm", usual: 220, least: 1, most: 22_100_000 }],
  figures: {
    twin_model: "resistor",
    mass: weighs(NOT_GIVEN),
    pins: [resistorEnd("a", -5.08), resistorEnd("b", 5.08)],
    joined_pins: [],
    shared_limits: [],
    settings: {},
  },
  sizes: { from: [CMF], estimates: "Where the wires are bent and how long they are." },
  box_mm: { min: [-5.4, -1.14, -3.5], max: [5.4, 1.14, 2.29] },
  shape: `// A resistor, Vishay CMF55, drawn simply. All sizes are in mm. 6.1 long, 2.29 thick and
// wires of 0.64 are the maker's. It lies on z = 0, with its wires bent down 10.16 apart.
function main(cad) {
  const high = 2.29 / 2;
  // No bands: the value is chosen later, and a wrong band would mislead.
  const body = cad.makeCylinder(high, 6.1, [-3.05, 0, high], [1, 0, 0]);
  let leads = cad.makeCylinder(0.32, 10.16, [-5.08, 0, high], [1, 0, 0]).cut(body);
  for (const x of [-5.08, 5.08]) leads = leads.fuse(cad.makeCylinder(0.32, high + 3.5, [x, 0, -3.5]));
  return [
    { shape: body, name: "Resistor", colour: "#d8b88a" },
    { shape: leads, name: "Leads", colour: "#c9ccd2" },
  ];
}
`,
};

const PTV = maker("Bourns PTV09 datasheet, rev. 70, 01/25", "https://www.bourns.com/data/global/pdfs/PTV09.pdf");
const dialPin = (id: string, label: string, x: number) =>
  pin(
    id,
    label,
    "passive",
    IN_CIRCUIT,
    unknown("It depends on where the knob stands: all of it can take 0.05 W."),
    at([x, -7, 0], PTV, "7.0 from the shaft, 5.0 from the first to the third"),
  );

const knob: Known = {
  id: "knob-10k",
  name: "Knob",
  kind: "input",
  about: "A knob to turn. A board reads how far it is turned as a voltage on its middle pin.",
  words: ["knob", "potentiometer", "pot", "dial", "volume", "rotary"],
  product: "Bourns PTV09A-4020F-B103, 10 kΩ",
  notes: ["Wire the outer pins to ground and to the board's own supply, and the middle one to an analogue pin."],
  choices: [],
  figures: {
    twin_model: "dial",
    mass: weighs(NOT_GIVEN),
    pins: [dialPin("end_1", "1", -2.5), dialPin("wiper", "2", 0), dialPin("end_2", "3", 2.5)],
    joined_pins: [],
    shared_limits: [],
    settings: {
      resistance: measured(
        is(10_000, "ohm", PTV, "10,000 ohms, code 103, tolerance ±20 %", { range: [8_000, 12_000] }),
      ),
    },
  },
  sizes: { from: [PTV], estimates: "The upper face is drawn flat, and the shaft round without its flat side." },
  box_mm: { min: [-5, -7.2, -3.5], max: [5, 5.5, 20] },
  shape: `// A knob, Bourns PTV09A, drawn simply. All sizes are in mm. It lies on z = 0 with its pins
// below. The case of 10 by 11, 6.8 high, and a shaft that ends 20 up are the maker's.
function main(cad) {
  let knob = cad.makeBox([-5, -5.5, 0], [5, 5.5, 6.8]);
  for (const x of [-2.5, 0, 2.5]) {
    knob = knob
      .fuse(cad.makeBox([x - 0.4, -7.2, 0.3], [x + 0.4, -5, 0.7]))
      .fuse(cad.makeBox([x - 0.4, -7.2, -3.5], [x + 0.4, -6.8, 0.7]));
  }
  // A flat on the shaft shows how far it is turned.
  const shaft = cad.makeCylinder(3, 13.2, [0, 0, 6.8]).cut(cad.makeBox([-4, -4, 13], [4, -1.5, 21]));
  return [
    { shape: knob, name: "Knob", colour: "#1f57a8" },
    { shape: shaft, name: "Shaft", colour: "#c9ccd2" },
  ];
}
`,
};

const PEC = maker("Bourns PEC11R datasheet, rev. 04/26", "https://www.bourns.com/docs/product-datasheets/pec11r.pdf");
const pecAmps = is(0.01, "A", PEC, "Contact Rating 10 mA @ 5 VDC, switch 10 mA at 5 VDC");
const pecPin = (id: string, label: string, x: number, y: number) =>
  pin(
    id,
    label,
    "passive",
    IN_CIRCUIT,
    pecAmps,
    at([x, y, 0], PEC, "holes 7.5 and 7.0 from the shaft, 5.0 between the outer ones"),
  );

const endless: Known = {
  id: "knob-endless",
  name: "Endless knob",
  kind: "input",
  about:
    "A knob that turns without end, in 24 clicks a turn, and that can be pressed. The program counts the clicks, for example to set the volume.",
  words: ["knob", "rotary", "encoder", "endless", "dial", "volume", "scroll", "wheel", "ec11", "macropad", "push"],
  product: "Bourns PEC11R-4215F-S0024",
  notes: [
    "Wire C and 2 to ground, and A, B and 1 each to a pin whose pull-up the program turns on.",
    "If it counts the wrong way round, swap the wires of A and B.",
    "The cap to hold is a part of its own.",
  ],
  choices: [],
  figures: {
    twin_model: "rotary-encoder",
    mass: weighs(unknown("The maker gives only the most that it can be, which is 5 g.")),
    pins: [
      pecPin("a", "A", -2.5, -7.5),
      pecPin("common", "C", 0, -7.5),
      pecPin("b", "B", 2.5, -7.5),
      pecPin("press_1", "1", -2.5, 7),
      pecPin("press_2", "2", 2.5, 7),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: { pulses_per_turn: whole(24), clicks_per_turn: whole(24) },
  },
  sizes: { from: [PEC], estimates: "How thick the pins are, and how far the two side clips reach down." },
  box_mm: { min: [-7, -7.7, -3.7], max: [7, 7.2, 21.5] },
  shape: `// A knob that turns without end, Bourns PEC11R-4215F-S0024, drawn simply. All sizes are in mm.
// It stands on a circuit board at z = 0, with its pins below. The case of 12.5 by 13.4, 6.5 high,
// the neck of 7 and the shaft of 6 that ends 15 above the case are the maker's.
function main(cad) {
  let knob = cad
    .makeBox([-6.25, -6.7, 0], [6.25, 6.7, 6.5])
    .fuse(cad.makeCylinder(3.5, 5.5, [0, 0, 6]));
  for (const [x, y] of [[-2.5, -7.5], [0, -7.5], [2.5, -7.5], [-2.5, 7], [2.5, 7]]) {
    const out = Math.sign(y);
    knob = knob
      .fuse(cad.makeBox([x - 0.4, Math.min(out * 6, y + out * 0.2), 0.3], [x + 0.4, Math.max(out * 6, y + out * 0.2), 0.7]))
      .fuse(cad.makeBox([x - 0.4, y - 0.2, -3.7], [x + 0.4, y + 0.2, 0.7]));
  }
  // The clips that hold it on the circuit board.
  for (const side of [-1, 1]) {
    knob = knob.fuse(cad.makeBox([Math.min(side * 6, side * 7), -1.25, -2.5], [Math.max(side * 6, side * 7), 1.25, 3]));
  }
  const shaft = cad.makeCylinder(3, 10, [0, 0, 11.5]).cut(cad.makeBox([-4, -4, 14.5], [4, -1.5, 22]));
  return [
    { shape: knob, name: "Endless knob", colour: "#3a3d44" },
    { shape: shaft, name: "Shaft", colour: "#c9ccd2" },
  ];
}
`,
};

const OLED = maker("DFRobot DFR0486, SSD1306 OLED display module", "https://wiki.dfrobot.com/dfr0486/");
const OLED_CIRCUIT = maker(
  "DFRobot DFR0486 schematics, V1.0",
  "https://dfimg.dfrobot.com/wiki/18672/DFR0486_ssd1306-oled-display-module_schematics_V1.0.pdf",
);
const OLED_SIZES = maker(
  "DFRobot DFR0486 dimensions, V1.0",
  "https://dfimg.dfrobot.com/wiki/18672/DFR0486_ssd1306-oled-display-module_dimension_V1.0.pdf",
);
const oledPower = is(3.3, "V", OLED, "Operating Voltage 3.3V ~ 5V", { range: [3.3, 5] });
const oledSignal = is(3.3, "V", OLED_CIRCUIT, "SCL and SDA are pulled up to VCC", {
  range: [3.3, 5],
  conditions: "They are as high as the supply of the screen.",
});

const screen: Known = {
  id: "oled-128x64",
  name: "Small screen",
  kind: "screen",
  about: "A small screen of 128 × 64 dots for text and simple pictures. It needs two wires besides its power.",
  words: ["screen", "display", "oled", "ssd1306", "i2c", "0.96", "128x64"],
  product: "DFRobot DFR0486, 0.96 inch, SSD1306",
  notes: [
    "Its address is 0x3C. In the maker's schematics the pin that sets it is joined to ground.",
    "Power it with the voltage of the board: 3.3 V for an ESP32-S3, 5 V for an Uno.",
  ],
  choices: [],
  figures: {
    twin_model: "ssd1306",
    mass: weighs(is(0.015, "kg", OLED, "Module Weight 15 g")),
    pins: [
      pin(
        "power",
        "VCC",
        "supply",
        oledPower,
        is(0.02275, "A", OLED, "Full screen power consumption About 22.75mA"),
        NOT_DRAWN,
      ),
      ground("ground", "GND", NOT_DRAWN),
      pin("clock", "SCL", "input", oledSignal, NOT_GIVEN, NOT_DRAWN, ["i2c_clock"]),
      pin("data", "SDA", "input_or_output", oledSignal, NOT_GIVEN, NOT_DRAWN, ["i2c_data"]),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: { address: whole(0x3c), width: whole(128), height: whole(64) },
  },
  sizes: {
    from: [OLED, OLED_SIZES],
    estimates: "The thickness of the board, and how thick the glass is and where it lies on it.",
  },
  box_mm: { min: [-20.6, -13.1, 0], max: [20.6, 13.1, 3.1] },
  shape: `// A small screen, DFRobot DFR0486, drawn simply. All sizes are in mm. It lies on z = 0 and
// shows upwards. The board of 41.2 by 26.2 with its corners, the holes 35 by 20 apart and the
// lit area of 21.74 by 10.86 are the maker's.
function main(cad) {
  let screen = cad.drawRoundedRectangle(41.2, 26.2, 3.1).sketchOnPlane("XY").extrude(1.6);
  for (const x of [-17.5, 17.5]) {
    for (const y of [-10, 10]) screen = screen.cut(cad.makeCylinder(1.5, 3, [x, y, -1]));
  }
  const glass = cad.makeBox([-13.4, -9.6, 1.6], [13.4, 9.6, 3.1]);
  // The part that lights up is a little deeper, so that it can be seen.
  const lit = cad.makeBox([-10.87, -3.4, 3], [10.87, 7.46, 4]);
  return [
    { shape: screen, name: "Board", colour: "#1f57a8" },
    { shape: glass.cut(lit), name: "Glass", colour: "#101216" },
  ];
}
`,
};

const OLED_WIDE = maker("Waveshare 2.42inch OLED Module", "https://www.waveshare.com/wiki/2.42inch_OLED_Module");
const OLED_WIDE_SIZES = maker(
  "Waveshare 2.42inch OLED Module drawing, SKU 25742",
  "https://files.waveshare.com/wiki/2.42inch%20OLED%20Module/2_42inch_oled_module-sku25742.pdf",
);
const wideSignal = is(3.3, "V", OLED_WIDE, "Supply 3.3V / 5V", { range: [3.3, 5] });
/** The row of seven holes, 2.54 apart, near the right edge as one looks at the glass. */
const wideHole = (n: number) =>
  at(
    [20.1, 6.15 - 2.54 * n, 0],
    OLED_WIDE_SIZES,
    "Measured in the drawing, which does not say which end of the row VCC is at: it is taken to be the top",
  );
const widePin = (n: number, id: string, label: string, can: PinAbility[] = []) =>
  pin(id, label, "input", wideSignal, NOT_GIVEN, wideHole(n), can);

const wideScreen: Known = {
  id: "oled-128x64-242",
  name: "Wide screen",
  kind: "screen",
  about:
    "A wide screen of 128 × 64 dots for text and simple pictures, two and a half times the size of the small one.",
  words: ["screen", "display", "oled", "ssd1309", "ssd1306", "i2c", "2.42", "128x64", "big", "large", "wide"],
  product: "Waveshare 2.42inch OLED Module, SSD1309",
  notes: [
    "It comes set to SPI: move the two resistors on its back to I2C.",
    "CS and DC to ground give 0x3C. Wire RST to a pin and pulse it low at the start.",
  ],
  choices: [],
  figures: {
    twin_model: "ssd1306",
    mass: weighs(NOT_GIVEN),
    pins: [
      pin(
        "power",
        "VCC",
        "supply",
        wideSignal,
        is(0.196, "A", OLED_WIDE, "About 196 mA with every dot lit, at 3.3 V"),
        wideHole(0),
      ),
      ground("ground", "GND", wideHole(1)),
      pin("data", "DIN", "input_or_output", wideSignal, NOT_GIVEN, wideHole(2), ["i2c_data"]),
      widePin(3, "clock", "CLK", ["i2c_clock"]),
      widePin(4, "select", "CS"),
      widePin(5, "command", "DC"),
      widePin(6, "reset", "RST"),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {
      address: whole(0x3c),
      width: whole(128),
      height: whole(64),
      lit_width: is(55.01, "mm", OLED_WIDE_SIZES, "AA 55.01"),
      lit_height: is(27.49, "mm", OLED_WIDE_SIZES, "AA 27.49"),
      lit_x: is(0, "mm", OLED_WIDE_SIZES, "The same on both sides"),
      lit_y: is(2.74, "mm", OLED_WIDE_SIZES, "From the drawing"),
    },
  },
  sizes: {
    from: [OLED_WIDE, OLED_WIDE_SIZES],
    estimates: "The thickness of the glass, and which end of the row of holes VCC is at.",
  },
  box_mm: { min: [-30.75, -19.75, 0], max: [30.75, 19.75, 4] },
  shape: `// A wide screen, Waveshare 2.42 inch, drawn simply. All sizes are in mm. It lies on z = 0 and
// shows upwards. The board of 61.5 by 39.5, the holes 55.5 by 32.5 apart, the glass of 60.5 by 37
// and the lit area of 55.01 by 27.49 are the maker's.
function main(cad) {
  let screen = cad.drawRoundedRectangle(61.5, 39.5, 1.25).sketchOnPlane("XY").extrude(1.6);
  for (const x of [-27.75, 27.75]) {
    for (const y of [-16.25, 16.25]) screen = screen.cut(cad.makeCylinder(1.25, 3, [x, y, -1]));
  }
  // The glass stops short of the screws at the corners.
  let glass = cad.makeBox([-30.25, -18.4, 1.6], [30.25, 18.6, 4]);
  for (const x of [-27.75, 27.75]) {
    for (const y of [-16.25, 16.25]) glass = glass.cut(cad.makeCylinder(2.4, 4, [x, y, 1]));
  }
  // The part that lights up is a little deeper, so that it can be seen.
  const lit = cad.makeBox([-27.5, -11.0, 3.9], [27.5, 16.49, 5]);
  return [
    { shape: screen, name: "Board", colour: "#1f57a8" },
    { shape: glass.cut(lit), name: "Glass", colour: "#101216" },
  ];
}
`,
};

const TFT = maker("DFRobot DFR0649, 1.54 inch 240x240 IPS TFT LCD display", "https://wiki.dfrobot.com/dfr0649/");
const TFT_CIRCUIT = maker(
  "DFRobot DFR0649 schematics, V1.0",
  "https://dfimg.dfrobot.com/wiki/21140/DFR0649_fermion-display-module-with-microsd-card_schematics_V1.0.pdf",
);
const TFT_SIZES = maker(
  "DFRobot DFR0649 dimensions, V1.0",
  "https://dfimg.dfrobot.com/wiki/21140/DFR0649_fermion-display-module-with-microsd-card_dimension_V1.0.pdf",
);
const TFT_GLASS = maker(
  "ZJY 154T-PG04 datasheet, 27 March 2019",
  "https://dfimg.dfrobot.com/wiki/21140/DFR0649_fermion-display-module-with-microsd-card_datasheet_V1.0.pdf",
);
const tftSignal = is(3.3, "V", TFT, "Operating Voltage 3.3V~5V", {
  range: [3.3, 5],
  conditions: "Its wires go through a chip that brings them to the 2.8 V of the glass, so both voltages are fine.",
});
/** The row of ten holes, from VCC on the left when one looks at the glass. */
const tftHole = (n: number) =>
  at(
    [2.54 * n - 11.43, 20.6, 0],
    TFT_SIZES,
    "Measured in the drawing, which is to scale: 2.54 apart, 1.4 from the edge",
  );
const tftPin = (n: number, id: string, label: string, can: PinAbility[] = []) =>
  pin(id, label, "input", tftSignal, NOT_GIVEN, tftHole(n), can);

const colourScreen: Known = {
  id: "colour-240x240",
  name: "Colour screen",
  kind: "screen",
  about: "A colour screen of 240 × 240 dots. It needs five wires besides its power.",
  words: ["screen", "display", "tft", "lcd", "ips", "color", "colour", "st7789", "spi", "1.54", "240x240"],
  product: "DFRobot DFR0649, 1.54 inch, ST7789",
  notes: [
    "SCLK and MOSI go to 13 and 11 on an Uno, and to any pins of an ESP32-S3. The program must name the same pins as the wires.",
    "With Adafruit's library, setRotation(2) puts the top of the picture at the row of pins.",
    "Leave BLK empty for a light that is always on.",
    "MISO and SDCS are for a memory card, which is not simulated.",
  ],
  choices: [],
  figures: {
    twin_model: "st7789",
    mass: weighs(NOT_GIVEN),
    pins: [
      pin(
        "power",
        "VCC",
        "supply",
        is(3.3, "V", TFT, "Operating Voltage 3.3V~5V", { range: [3.3, 5] }),
        is(0.017, "A", TFT, "Full-screen Power Consumption about 17mA (3.3V) 17mA (5V) (Typ)"),
        tftHole(0),
      ),
      ground("ground", "GND", tftHole(1)),
      tftPin(2, "clock", "SCLK", ["spi_clock"]),
      tftPin(3, "data", "MOSI", ["spi_data"]),
      pin("card_data", "MISO", "output", NOT_GIVEN, NOT_GIVEN, tftHole(4), ["spi_data"]),
      tftPin(5, "select", "CS", ["spi_select"]),
      tftPin(6, "reset", "RES"),
      tftPin(7, "command", "DC"),
      tftPin(8, "backlight", "BLK"),
      tftPin(9, "card_select", "SDCS", ["spi_select"]),
    ],
    joined_pins: [],
    shared_limits: [],
    // The maker's own library turns the colours round (0x21) when it starts this glass.
    settings: { width: whole(240), height: whole(240), inverted_glass: whole(1) },
  },
  sizes: {
    from: [TFT, TFT_SIZES, TFT_CIRCUIT, TFT_GLASS],
    estimates: "Where the glass lies on the board, and how high the card slot and the plug behind it are.",
  },
  box_mm: { min: [-19.5, -22, -2], max: [19.5, 22, 2.5] },
  shape: `// A colour screen, DFRobot DFR0649, drawn simply. All sizes are in mm. The back of its board is
// at z = 0 and it shows upwards. The board of 39 by 44 and 1 thick, the holes 35 by 40 apart, the
// glass of 31.52 by 33.72 and 1.5 thick and the lit area of 27.72 by 27.72 are the makers'.
function main(cad) {
  let board = cad.drawRoundedRectangle(39, 44, 2).sketchOnPlane("XY").extrude(1);
  for (const x of [-17.5, 17.5]) {
    for (const y of [-20, 20]) board = board.cut(cad.makeCylinder(1, 3, [x, y, -1]));
  }
  for (let n = 0; n < 10; n++) board = board.cut(cad.makeCylinder(0.5, 3, [2.54 * n - 11.43, 20.6, -1]));
  const glass = cad.makeBox([-15.76, -15.2, 1], [15.76, 18.52, 2.5]);
  // The part that lights up is a little deeper, so that it can be seen.
  const lit = cad.makeBox([-13.86, -11, 2.4], [13.86, 16.72, 4]);
  // Behind it, the slot for a memory card and the plug for a flat cable.
  const slot = cad.makeBox([-16.4, -0.1, -2], [-1.9, 14.6, 0.5]);
  const plug = cad.makeBox([-7.3, -11.9, -2], [7.3, -6.9, 0.5]);
  return [
    { shape: board, name: "Board", colour: "#1b1c20" },
    { shape: glass.cut(lit), name: "Glass", colour: "#101216" },
    { shape: slot.fuse(plug), name: "Sockets", colour: "#c9ccd2" },
  ];
}
`,
};

const LCD = maker("DFRobot DFR0063, I2C 16x2 LCD display module", "https://wiki.dfrobot.com/dfr0063/");
const lcdPower = is(5, "V", LCD, "Supply voltage 5V");

const letters: Known = {
  id: "lcd-16x2-i2c",
  name: "Letter screen",
  kind: "screen",
  about: "A screen for two lines of 16 letters. It needs two wires besides its power, and 5 V.",
  words: ["screen", "display", "lcd", "1602", "16x2", "i2c", "letters", "text", "hd44780"],
  product: "DFRobot DFR0063",
  notes: [
    "Its address is 0x20 as it is sold. Many others of its kind have 0x27, so look at yours.",
    "It is a part for a board of 5 V, such as an Uno.",
  ],
  choices: [],
  figures: {
    twin_model: "character-screen",
    mass: weighs(NOT_GIVEN),
    pins: [
      pin("power", "VCC", "supply", lcdPower, NOT_GIVEN, NOT_DRAWN),
      ground("ground", "GND", NOT_DRAWN),
      pin("data", "SDA", "input_or_output", lcdPower, NOT_GIVEN, NOT_DRAWN, ["i2c_data"]),
      pin("clock", "SCL", "input", lcdPower, NOT_GIVEN, NOT_DRAWN, ["i2c_clock"]),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: { address: whole(0x20), columns: whole(16), rows: whole(2) },
  },
  sizes: {
    from: [LCD],
    estimates: "The window, and how the 18 mm are shared between the frame, the board and what is under it.",
  },
  box_mm: { min: [-41, -17.5, 0], max: [41, 17.5, 18] },
  shape: `// A screen for two lines of letters, DFRobot DFR0063, drawn simply. All sizes are in mm. It
// lies on z = 0 and shows upwards. 82 by 35 by 18 is the maker's, and the rest is usual.
function main(cad) {
  const board = cad.makeBox([-41, -17.5, 9], [41, 17.5, 10.6]);
  const under = cad.makeBox([-21, -9, 0], [21, 9, 9.2]);
  const frame = cad.makeBox([-35.5, -12, 10.4], [35.5, 12, 18]);
  const window = cad.makeBox([-32, -7.2, 17.4], [32, 7.2, 19]);
  return [
    { shape: board.fuse(under).cut(window), name: "Board", colour: "#1d7a46" },
    { shape: frame.cut(window).cut(board), name: "Frame", colour: "#1b1c20" },
  ];
}
`,
};

const SG90 = maker(
  "SG90 9 g Micro Servo datasheet",
  "https://www.brain.rcast.u-tokyo.ac.jp/aad/wp-content/uploads/2024/12/SG90_a.pdf",
);
const LUXOR: Source = maker(
  "Luxorparts SG90 datasheet, 30 November 2017",
  "https://www.kjell.com/globalassets/mediaassets/701916_87897_datasheet_en.pdf",
);
/** The simulation has to know from which voltage the signal counts as high, and neither datasheet says it. */
const SERVO_SIGNAL = is(
  5,
  "V",
  estimate(
    "The datasheet gives 4.8 V (~5 V) for the signal, and no lowest one. 3 V is usual, as boards of 3.3 V drive them too.",
  ),
  undefined,
  { range: [3, 6] },
);
const degrees = (number: number, printed: string) => is(number, "deg", SG90, printed);

const servo: Known = {
  id: "servo-sg90",
  name: "Small servo",
  kind: "motor",
  about:
    "A small motor that turns to an angle from 0 to 180° and holds it. For light things such as a flap or a small arm.",
  words: ["servo", "motor", "sg90", "9g", "micro", "arm"],
  product: "SG90, 9 g",
  notes: [
    "Many makers sell an SG90, and no two are quite the same. The figures here are from two of their datasheets.",
    "From which voltage its signal counts as high is an estimate.",
    "It takes up to 0.6 A, more than one pin of a board gives. The 5 V pin of an Uno on USB does not give that either: there it needs a 5 V supply of its own, with the grounds joined.",
  ],
  choices: [],
  figures: {
    twin_model: "servo",
    mass: weighs(is(0.009, "kg", SG90, "Weight: 9 g")),
    pins: [
      ground("ground", "Brown", ON_A_LEAD),
      pin(
        "power",
        "Red",
        "supply",
        is(5, "V", LUXOR, "Operating voltage: 4,8-6 V", { range: [4.8, 6] }),
        is(0.6, "A", LUXOR, "Current max: < 600 mA"),
        ON_A_LEAD,
      ),
      pin("signal", "Orange", "input", SERVO_SIGNAL, NOT_GIVEN, ON_A_LEAD),
    ],
    joined_pins: [],
    shared_limits: [],
    settings: {},
    actuator: {
      moves: "turns",
      control: {
        control: "pulse",
        shortest: is(0.0005, "s", SG90, "~0.5 ms pulse"),
        position_at_shortest: degrees(0, '"-90" is all the way left'),
        longest: is(0.0024, "s", SG90, "~2.4 ms pulse"),
        position_at_longest: degrees(180, '"90" is all the way to the right'),
        shortest_accepted: NOT_GIVEN,
        longest_accepted: NOT_GIVEN,
        longest_gap: NOT_GIVEN,
        dead_band: is(0.000001, "s", SG90, "Dead band width: 1 µs"),
      },
      ratings: [
        {
          volts: is(4.8, "V", LUXOR, "at 4,8 V"),
          stall_strength: is(176.5, "N*mm", LUXOR, "Torque: 1,8 kg/cm (at 4,8 V)"),
          free_speed: is(500, "deg/s", LUXOR, "Speed: 0,12 sec/60° (at 4,8 V)"),
          free_amps: NOT_GIVEN,
          stall_amps: NOT_GIVEN,
          idle_amps: NOT_GIVEN,
        },
        {
          volts: is(6, "V", LUXOR, "at 6 V"),
          stall_strength: is(235.4, "N*mm", LUXOR, "Torque: 2,4 kg/cm (at 6 V)"),
          free_speed: is(600, "deg/s", LUXOR, "Speed: 0,10 sec/60° (at 6 V)"),
          free_amps: NOT_GIVEN,
          stall_amps: is(0.6, "A", LUXOR, "Current max: < 600 mA", {
            conditions:
              "The datasheet gives one figure without a voltage. A servo takes the most when it is stuck, at its highest voltage.",
          }),
          idle_amps: NOT_GIVEN,
        },
      ],
      inertia: NOT_GIVEN,
    },
  },
  sizes: { from: [LUXOR], estimates: "Where the shaft is along the case, and the thickness of the ears." },
  shaft: { at_mm: [0, 0, 29.5], axis: [0, 0, 1] },
  box_mm: { min: [-21.2, -6.2, 0], max: [10.8, 6.2, 29.5] },
  shape: `// A small servo, SG90. It stands on z = 0 with its shaft up, on the line x = 0, y = 0. In mm.
function main(cad) {
  const hole = (x) => cad.makeCylinder(1, 5, [x, 0, 14.1]);
  const body = cad
    .makeBox([-16.6, -6.2, 0], [6.2, 6.2, 22.5])
    .fuse(cad.makeBox([-21.2, -6.2, 15.6], [10.8, 6.2, 18.1]).cut(hole(-18.9)).cut(hole(8.5)))
    .fuse(cad.makeCylinder(6.2, 26.7));
  const spline = cad.makeCylinder(2.4, 2.8, [0, 0, 26.7]);
  const label = cad.makeBox([-15, -6.25, 3], [4, -6.1, 12.6]);
  // The three wires leave the side near the bottom, in one flat cable.
  const lead = (y) => cad.makeBox([-19.5, y, 3], [-16.6, y + 1.1, 4.4]);
  return [
    { shape: body, name: "Case", colour: "#2266cc" },
    { shape: spline, name: "Spline", colour: "#f1f0ea" },
    { shape: label, name: "Label", colour: "#e9e7df" },
    { shape: lead(-1.8), name: "Brown wire", colour: "#7a4a2a" },
    { shape: lead(-0.6), name: "Red wire", colour: "#d2262f" },
    { shape: lead(0.6), name: "Orange wire", colour: "#e8862a" },
  ];
}
`,
};

export const parts: Known[] = [button, key, knob, endless, led, screen, wideScreen, colourScreen, letters, servo, resistor];

/** What a chosen figure says of itself. */
export const chosenFrom = (id: string) =>
  id === "resistor"
    ? evidence(CMF, "1 to 22.1M, tolerance 1, 2, 5 %", "The value that was chosen for this part.")
    : undefined;
