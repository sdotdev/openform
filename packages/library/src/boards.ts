// The boards that openform builds for. The simulation runs all but the Mega.
import type { PinAbility } from "@openform/contracts";
import { at, estimate, ground, is, type Known, maker, NOT_GIVEN, pin, type Source, weighs } from "./known.ts";

const UNO_PAGE = maker("Arduino Uno Rev3, tech specs", "https://store.arduino.cc/products/arduino-uno-rev3");
const UNO_SHEET = maker(
  "Arduino Uno R3 datasheet, A000066, 5.1 and 5.2",
  "https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf",
);
const ATMEGA = maker(
  "ATmega328P datasheet, Atmel-7810, absolute maximum ratings",
  "https://ww1.microchip.com/downloads/en/DeviceDoc/Atmel-7810-Automotive-Microcontrollers-ATmega328P_Datasheet.pdf",
);
const KICAD: Source = {
  source:
    "KiCad footprint Module:Arduino_UNO_R3, version 20260206, https://gitlab.com/kicad/libraries/kicad-footprints/-/blob/18227ee1af2680cab46c6ed908dd53e9272a6116/Module.pretty/Arduino_UNO_R3.kicad_mod",
  supplied_by: "published_reference",
  obtained: "reference",
  licence: "CC-BY-SA-4.0 with the KiCad library exception",
};

const BOARD = 1.6;
const SOCKET = BOARD + 8.5;

/** From the numbers of the footprint, whose first pad is 27.94 from the cable end and 2.54 from the side. */
const unoPin = (pad: number, x: number, y: 0 | 48.26) =>
  at([27.94 + x, y === 0 ? 2.54 : 50.8, SOCKET], KICAD, `pad ${pad} at ${x} ${y}`);

const UNO_CAN: Record<string, PinAbility[]> = {
  d0: ["serial_receive"],
  d1: ["serial_send"],
  d2: ["interrupt"],
  d3: ["interrupt", "pwm"],
  d5: ["pwm"],
  d6: ["pwm"],
  d9: ["pwm"],
  d10: ["pwm", "spi_select"],
  d11: ["pwm", "spi_data"],
  d12: ["spi_data"],
  d13: ["spi_clock"],
  a4: ["analog_in", "i2c_data"],
  a5: ["analog_in", "i2c_clock"],
};
const five = is(5, "V", UNO_PAGE, "Operating Voltage 5V");
const twenty = is(0.02, "A", UNO_PAGE, "DC Current per I/O Pin 20 mA");

const unoSignals = [
  ...Array.from({ length: 14 }, (_, n) => {
    const id = `d${n}`;
    const x = n < 8 ? 35.56 - 2.54 * n : 13.72 - 2.54 * (n - 8);
    const label = UNO_CAN[id]?.includes("pwm") ? `~${n}` : `${n}`;
    return pin(id, label, "input_or_output", five, twenty, unoPin(15 + n, Number(x.toFixed(2)), 48.26), UNO_CAN[id]);
  }),
  ...Array.from({ length: 6 }, (_, n) => {
    const id = `a${n}`;
    const place = unoPin(9 + n, Number((22.86 + 2.54 * n).toFixed(2)), 0);
    return pin(id, `A${n}`, "input_or_output", five, twenty, place, UNO_CAN[id] ?? ["analog_in"]);
  }),
];

const uno: Known = {
  id: "arduino-uno-r3",
  name: "Arduino Uno",
  kind: "board",
  about: "A board with a small computer that runs one program. Easy to begin with, and it gives and reads 5 V.",
  words: ["arduino", "uno", "r3", "atmega328p", "board", "microcontroller"],
  product: "Arduino Uno Rev3, A000066",
  notes: [
    "The two holes marked SDA and SCL are left out. Inside the board they are A4 and A5, so wire those.",
    "Not in the record: IOREF, RESET and AREF.",
  ],
  choices: [],
  figures: {
    twin_model: "uno-r3",
    mass: weighs(is(0.025, "kg", UNO_PAGE, "Weight 25 g")),
    pins: [
      ...unoSignals,
      pin(
        "5v",
        "5V",
        "source",
        five,
        is(
          0.5,
          "A",
          UNO_PAGE,
          "If more than 500 mA is applied to the USB port, the fuse will automatically break the connection",
          {
            conditions: "Powered over USB. The board itself takes a part of it.",
          },
        ),
        unoPin(5, 10.16, 0),
      ),
      pin(
        "3v3",
        "3.3V",
        "source",
        is(3.3, "V", UNO_SHEET, "+3V3 Power Rail"),
        is(0.05, "A", UNO_PAGE, "DC Current for 3.3V Pin 50 mA"),
        unoPin(4, 7.62, 0),
      ),
      pin(
        "vin",
        "Vin",
        "supply",
        is(9, "V", UNO_PAGE, "Input Voltage (recommended) 7-12V", {
          range: [7, 12],
          conditions: "9 is the middle of it, rounded.",
        }),
        NOT_GIVEN,
        unoPin(8, 17.78, 0),
      ),
      ground("gnd-1", "GND", unoPin(6, 12.7, 0)),
      ground("gnd-2", "GND", unoPin(7, 15.24, 0)),
      ground("gnd-3", "GND", unoPin(29, -1.52, 48.26)),
    ],
    joined_pins: [["gnd-1", "gnd-2", "gnd-3"]],
    shared_limits: [
      {
        name: "All pins of the chip",
        pins: unoSignals.map((p) => p.id),
        max_amps: is(0.2, "A", ATMEGA, "DC current VCC and GND pins 200.0 mA"),
      },
    ],
    settings: {},
  },
  sizes: {
    from: [UNO_PAGE, KICAD],
    estimates: "The thickness of the board and the heights of its sockets.",
  },
  box_mm: { min: [-6.35, 0, 0], max: [68.58, 53.34, 12.6] },
  shape: `// An Arduino Uno R3, drawn simply. All sizes are in mm. It lies on z = 0, and x goes along
// it from the end with the cables. The outline and the places of the pins and sockets are
// figures of KiCad's footprint of the board. The heights are usual ones.
const THICK = 1.6;

function main(cad) {
  const block = ([x1, x2], [y1, y2], low, high) => cad.makeBox([x1, y1, low], [x2, y2, high]);
  // The board, and the part that sticks out at its end.
  let board = block([0, 66.04], [0, 53.34], 0, THICK).fuse(block([66, 68.58], [5.08, 37.85], 0, THICK));
  // A header's holes are 2.54 apart, and its block is as wide as that.
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  const header = (first, last, y) => block([first - 1.27, last + 1.27], [y - 1.27, y + 1.27], THICK, THICK + 8.5);
  const headers = join([
    header(27.94, 45.72, 2.54),
    header(50.8, 63.5, 2.54),
    header(18.8, 41.66, 50.8),
    header(45.72, 63.5, 50.8),
  ]);
  // The sockets of the USB cable and of the power supply, and the long chip.
  const usb = block([-6.35, 9.53], [32.38, 43.81], THICK, THICK + 11);
  const power = block([-1.9, 11.43], [3.18, 12.07], THICK, THICK + 11);
  const chip = block([27, 62], [12, 20], THICK, THICK + 4);
  return [
    { shape: board, name: "Board", colour: "#00838a" },
    { shape: headers, name: "Headers", colour: "#17181c" },
    { shape: usb, name: "USB socket", colour: "#c9ccd2" },
    { shape: power, name: "Power socket", colour: "#1b1c20" },
    { shape: chip, name: "Chip", colour: "#2b2d33" },
  ];
}
`,
};

const NANO_PAGE = maker("Arduino Nano, tech specs", "https://store.arduino.cc/products/arduino-nano");
const NANO_KICAD: Source = {
  source:
    "KiCad footprint Module:Arduino_Nano, version 20260206, https://gitlab.com/kicad/libraries/kicad-footprints/-/blob/master/Module.pretty/Arduino_Nano.kicad_mod",
  supplied_by: "published_reference",
  obtained: "reference",
  licence: "CC-BY-SA-4.0 with the KiCad library exception",
};

/** From the numbers of the footprint, with x across the board and y from the end with the cable. */
const nanoPlace = (pad: number) =>
  at(
    pad <= 15 ? [1.4, 39.5 - 2.54 * (pad - 1), BOARD] : [16.64, 3.94 + 2.54 * (pad - 16), BOARD],
    NANO_KICAD,
    `pad ${pad}`,
  );

const nanoFive = is(5, "V", NANO_PAGE, "Operating Voltage 5 V");
const nanoTwenty = is(0.02, "A", NANO_PAGE, "DC Current per I/O Pins 20 mA");
const nanoSignal = (id: string, label: string, pad: number) =>
  pin(id, label, "input_or_output", nanoFive, nanoTwenty, nanoPlace(pad), UNO_CAN[id]);
const nanoSignals = [
  nanoSignal("d0", "0", 2),
  nanoSignal("d1", "1", 1),
  ...Array.from({ length: 12 }, (_, i) => {
    const n = i + 2;
    return nanoSignal(`d${n}`, UNO_CAN[`d${n}`]?.includes("pwm") ? `~${n}` : `${n}`, n + 3);
  }),
  ...Array.from({ length: 6 }, (_, n) =>
    pin(
      `a${n}`,
      `A${n}`,
      "input_or_output",
      nanoFive,
      nanoTwenty,
      nanoPlace(19 + n),
      UNO_CAN[`a${n}`] ?? ["analog_in"],
    ),
  ),
];

const nano: Known = {
  id: "arduino-nano",
  name: "Arduino Nano",
  kind: "board",
  about:
    "A small board that runs one program, as an Uno does, and fits a breadboard. It gives and reads 5 V. Copies such as Elegoo's work the same way.",
  words: ["arduino", "nano", "v3", "elegoo", "ch340", "atmega328p", "board", "microcontroller"],
  product: "Arduino Nano 3.x, A000005, or a compatible copy such as Elegoo's",
  notes: [
    "A6 and A7 can only read a voltage. A run cannot use them yet.",
    "Copies often talk over USB through a CH340 chip, which some computers need a driver for.",
    "Many copies have the older bootloader. openform tries both speeds when it writes a program.",
    "Not in the record: RESET and AREF.",
  ],
  choices: [],
  figures: {
    twin_model: "nano-v3",
    mass: weighs(is(0.007, "kg", NANO_PAGE, "Weight 7 g")),
    pins: [
      ...nanoSignals,
      pin("a6", "A6", "input", nanoFive, NOT_GIVEN, nanoPlace(25), ["analog_in"]),
      pin("a7", "A7", "input", nanoFive, NOT_GIVEN, nanoPlace(26), ["analog_in"]),
      pin("5v", "5V", "source", nanoFive, NOT_GIVEN, nanoPlace(27)),
      pin("3v3", "3V3", "source", is(3.3, "V", NANO_PAGE, "3.3 V from the board"), NOT_GIVEN, nanoPlace(17)),
      pin(
        "vin",
        "Vin",
        "supply",
        is(9, "V", NANO_PAGE, "Input Voltage 7-12V", { range: [7, 12], conditions: "9 is the middle of it, rounded." }),
        NOT_GIVEN,
        nanoPlace(30),
      ),
      ground("gnd-1", "GND", nanoPlace(4)),
      ground("gnd-2", "GND", nanoPlace(29)),
    ],
    joined_pins: [["gnd-1", "gnd-2"]],
    shared_limits: [
      {
        name: "All pins of the chip",
        pins: nanoSignals.map((p) => p.id),
        max_amps: is(0.2, "A", ATMEGA, "DC current VCC and GND pins 200.0 mA"),
      },
    ],
    settings: {},
  },
  sizes: {
    from: [NANO_PAGE, NANO_KICAD],
    estimates: "The thickness of the board, the heights of what is on it and the length of its pins.",
  },
  box_mm: { min: [0, -2.54, -8.5], max: [18.04, 43.44, 4.3] },
  shape: `// An Arduino Nano, drawn simply. All sizes are in mm. The board lies on z = 0 with its pins
// below, and y goes along it from the end with the cable. The outline and the places of the
// pins are figures of KiCad's footprint of the board. The heights are usual ones.
const THICK = 1.6;

function main(cad) {
  let board = cad.makeBox([0, 0, 0], [18.04, 43.44, THICK]);
  // The USB socket.
  const usb = cad.makeBox([5.1, -2.54, THICK], [12.9, 7.9, THICK + 2.7]);
  const chip = cad.makeBox([5.5, 18, THICK], [12.5, 25, THICK + 1.2]);
  const plastic = [];
  const metal = [];
  for (const x of [1.4, 16.64]) {
    plastic.push(cad.makeBox([x - 1.27, 2.67, -2.5], [x + 1.27, 40.77, 0]));
    for (let n = 0; n < 15; n++) {
      const y = 3.94 + 2.54 * n;
      metal.push(cad.makeBox([x - 0.32, y - 0.32, -8.5], [x + 0.32, y + 0.32, -2.5]));
    }
  }
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  return [
    { shape: board, name: "Board", colour: "#1f57a8" },
    { shape: usb, name: "USB socket", colour: "#c9ccd2" },
    { shape: chip, name: "Chip", colour: "#2b2d33" },
    { shape: join(plastic), name: "Headers", colour: "#17181c" },
    { shape: join(metal), name: "Pins", colour: "#d8b24a" },
  ];
}
`,
};

const MEGA_PAGE = maker(
  "Arduino Mega 2560 Rev3, tech specs",
  "https://store.arduino.cc/products/arduino-mega-2560-rev3",
);
const MEGA_FILES = maker(
  "Arduino Mega 2560 Rev3e reference design, board file",
  "https://content.arduino.cc/assets/MEGA2560_Rev3e-reference.zip",
);
const ATMEGA2560 = maker(
  "ATmega2560 datasheet, DS40002211A, absolute maximum ratings",
  "https://ww1.microchip.com/downloads/en/DeviceDoc/ATmega640-1280-1281-2560-2561-Datasheet-DS40002211A.pdf",
);

const megaPlace = (x: number, y: number) =>
  at([Number(x.toFixed(2)), Number(y.toFixed(2)), SOCKET], MEGA_FILES, "the pad of this signal in the board file");

const MEGA_PWM = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 44, 45, 46];
const MEGA_CAN: Partial<Record<number, PinAbility[]>> = {
  0: ["serial_receive"],
  1: ["serial_send"],
  2: ["interrupt"],
  3: ["interrupt"],
  14: ["serial_send"],
  15: ["serial_receive"],
  16: ["serial_send"],
  17: ["serial_receive"],
  18: ["serial_send", "interrupt"],
  19: ["serial_receive", "interrupt"],
  20: ["i2c_data", "interrupt"],
  21: ["i2c_clock", "interrupt"],
  50: ["spi_data"],
  51: ["spi_data"],
  52: ["spi_clock"],
  53: ["spi_select"],
};
/** Where each digital pin's socket is: two rows along the top, then a double row at the far end. */
const megaDigital = (n: number) => {
  if (n < 8) return megaPlace(63.5 - 2.54 * n, 50.8);
  if (n < 14) return megaPlace(41.66 - 2.54 * (n - 8), 50.8);
  if (n < 22) return megaPlace(68.58 + 2.54 * (n - 14), 50.8);
  return megaPlace(n % 2 === 0 ? 93.98 : 96.52, 48.26 - 2.54 * Math.floor((n - 22) / 2));
};

const megaFive = is(5, "V", MEGA_PAGE, "Operating Voltage 5V");
const megaTwenty = is(0.02, "A", MEGA_PAGE, "DC Current per I/O Pin 20 mA");

const megaSignals = [
  ...Array.from({ length: 54 }, (_, n) => {
    const pwm = MEGA_PWM.includes(n);
    const can: PinAbility[] = [...(MEGA_CAN[n] ?? []), ...(pwm ? (["pwm"] as const) : [])];
    const label = pwm ? `~${n}` : `${n}`;
    const abilities = can.length > 0 ? can : undefined;
    return pin(`d${n}`, label, "input_or_output", megaFive, megaTwenty, megaDigital(n), abilities);
  }),
  ...Array.from({ length: 16 }, (_, n) => {
    const place = megaPlace(n < 8 ? 50.8 + 2.54 * n : 73.66 + 2.54 * (n - 8), 2.54);
    return pin(`a${n}`, `A${n}`, "input_or_output", megaFive, megaTwenty, place, ["analog_in"]);
  }),
];

const mega: Known = {
  id: "arduino-mega-2560",
  name: "Arduino Mega 2560",
  kind: "board",
  about:
    "A long board with many pins and much room for a program. It gives and reads 5 V. Copies such as Elegoo's work the same way. openform builds and writes its programs, but cannot run it in a simulation.",
  words: ["arduino", "mega", "2560", "r3", "elegoo", "atmega2560", "board", "microcontroller"],
  product: "Arduino Mega 2560 Rev3, A000067, or a compatible copy such as Elegoo's",
  notes: [
    "The second SDA and SCL holes are left out. Inside the board they are 20 and 21, so wire those.",
    "Not in the record: IOREF, RESET and AREF.",
  ],
  choices: [],
  figures: {
    twin_model: "mega2560",
    mass: weighs(is(0.037, "kg", MEGA_PAGE, "Weight 37 g")),
    pins: [
      ...megaSignals,
      pin("5v", "5V", "source", megaFive, NOT_GIVEN, megaPlace(38.1, 2.54)),
      pin(
        "3v3",
        "3.3V",
        "source",
        is(3.3, "V", MEGA_PAGE, "DC Current for 3.3V Pin"),
        is(0.05, "A", MEGA_PAGE, "DC Current for 3.3V Pin 50 mA"),
        megaPlace(35.56, 2.54),
      ),
      pin(
        "vin",
        "Vin",
        "supply",
        is(9, "V", MEGA_PAGE, "Input Voltage (recommended) 7-12V", {
          range: [7, 12],
          conditions: "9 is the middle of it, rounded.",
        }),
        NOT_GIVEN,
        megaPlace(45.72, 2.54),
      ),
      ground("gnd-1", "GND", megaPlace(40.64, 2.54)),
      ground("gnd-2", "GND", megaPlace(43.18, 2.54)),
      ground("gnd-3", "GND", megaPlace(26.42, 50.8)),
      ground("gnd-4", "GND", megaPlace(93.98, 7.62)),
      ground("gnd-5", "GND", megaPlace(96.52, 7.62)),
    ],
    joined_pins: [["gnd-1", "gnd-2", "gnd-3", "gnd-4", "gnd-5"]],
    shared_limits: [
      {
        name: "All pins of the chip",
        pins: megaSignals.map((p) => p.id),
        max_amps: is(0.2, "A", ATMEGA2560, "DC Current VCC and GND Pins 200.0mA"),
      },
    ],
    settings: {},
  },
  sizes: {
    from: [MEGA_PAGE, MEGA_FILES],
    estimates: "The thickness of the board and the heights of its sockets.",
  },
  box_mm: { min: [-6.35, 0, 0], max: [101.6, 53.34, 12.6] },
  shape: `// An Arduino Mega 2560 R3, drawn simply. All sizes are in mm. It lies on z = 0, and x goes
// along it from the end with the cables. The outline and the places of the sockets are
// those of Arduino's board file. The heights are usual ones.
const THICK = 1.6;

function main(cad) {
  const block = ([x1, x2], [y1, y2], low, high) => cad.makeBox([x1, y1, low], [x2, y2, high]);
  let board = block([0, 101.6], [0, 53.34], 0, THICK);
  const header = (first, last, y) => block([first - 1.27, last + 1.27], [y - 1.27, y + 1.27], THICK, THICK + 8.5);
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  const headers = join([
    header(27.94, 45.72, 2.54),
    header(50.8, 68.58, 2.54),
    header(73.66, 91.44, 2.54),
    header(18.8, 41.66, 50.8),
    header(45.72, 63.5, 50.8),
    header(68.58, 86.36, 50.8),
    // The double row at the far end.
    block([92.71, 97.79], [6.35, 52.07], THICK, THICK + 8.5),
  ]);
  const usb = block([-6.35, 9.53], [32.38, 43.81], THICK, THICK + 11);
  const power = block([-1.9, 11.43], [3.18, 12.07], THICK, THICK + 11);
  const chip = block([45, 59], [19, 33], THICK, THICK + 2);
  return [
    { shape: board, name: "Board", colour: "#00838a" },
    { shape: headers, name: "Headers", colour: "#17181c" },
    { shape: usb, name: "USB socket", colour: "#c9ccd2" },
    { shape: power, name: "Power socket", colour: "#1b1c20" },
    { shape: chip, name: "Chip", colour: "#2b2d33" },
  ];
}
`,
};

const DEVKIT = maker(
  "ESP32-S3-DevKitC-1 v1.1 user guide, header block",
  "https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html",
);
const DEVKIT_SIZES = maker(
  "ESP32-S3-DevKitC-1 v1.1 dimensions, 29 April 2022",
  "https://dl.espressif.com/dl/schematics/esp_idf/DXF_ESP32-S3-DevKitC-1_V1.1_20220429.pdf",
);
const S3 = maker(
  "ESP32-S3 Series Datasheet v2.2",
  "https://www.espressif.com/sites/default/files/documentation/esp32-s3_datasheet_en.pdf",
);

const three = is(3.3, "V", DEVKIT, "3.3 V power supply");
const strength = (n: number) => {
  const amps = n === 17 || n === 18 ? 0.01 : n === 19 || n === 20 ? 0.04 : 0.02;
  return is(amps, "A", S3, `The default drive strengths: ${amps * 1000} mA`, {
    conditions: "As the pin starts. A program can set another strength.",
  });
};

/** As printed, from the end with the antenna. What is left out is a pin that nothing can use, or a second one of its kind. */
const LEFT = ["3V3", "3V3", "RST", 4, 5, 6, 7, 15, 16, 17, 18, 8, 3, 46, 9, 10, 11, 12, 13, 14, "5V", "G"];
const RIGHT = ["G", "TX", "RX", 1, 2, 42, 41, 40, 39, 38, 37, 36, 35, 0, 45, 48, 47, 21, 20, 19, "G", "G"];
/** The memory of the N16R8 board is joined to them. */
const TAKEN = [35, 36, 37];

/** The holes are 1.27 from the sides, 2.54 apart, and the last is 8 from the end with the cables. */
const espPlace = (side: "left" | "right", n: number) =>
  at(
    [side === "left" ? 1.27 : 24.13, Number((8 + 2.54 * (21 - n)).toFixed(2)), BOARD],
    DEVKIT_SIZES,
    "1.27 from the side, 2.54 apart, and the last one 8.00 from the end",
  );

const espCan = (n: number): PinAbility[] => [
  "pwm",
  "i2c_data",
  "i2c_clock",
  "spi_data",
  "spi_clock",
  "spi_select",
  "interrupt",
  ...(n >= 1 && n <= 20 ? (["analog_in"] as const) : []),
  ...(n === 43 ? (["serial_send"] as const) : []),
  ...(n === 44 ? (["serial_receive"] as const) : []),
];

let grounds = 0;
const espPins = (["left", "right"] as const).flatMap((side) =>
  (side === "left" ? LEFT : RIGHT).flatMap((name, n) => {
    const place = espPlace(side, n);
    if (name === "G") {
      grounds += 1;
      return [ground(`gnd-${grounds}`, "G", place)];
    }
    if (name === "3V3") return [pin(`3v3-${n + 1}`, "3V3", "source", three, NOT_GIVEN, place)];
    if (name === "5V") {
      return [pin("5v", "5V", "source", is(5, "V", DEVKIT, "5 V power supply"), NOT_GIVEN, place)];
    }
    if (name === "RST") return [];
    const number = name === "TX" ? 43 : name === "RX" ? 44 : (name as number);
    if (TAKEN.includes(number)) return [];
    return [pin(`io${number}`, `${name}`, "input_or_output", three, strength(number), place, espCan(number))];
  }),
);

const devkit: Known = {
  id: "esp32-s3-devkitc-1",
  name: "ESP32-S3 board",
  kind: "board",
  about:
    "A board with a fast small computer, Wi-Fi and Bluetooth. It can be a USB keyboard. It gives and reads 3.3 V, and 5 V on a pin can break it.",
  words: [
    "esp32",
    "esp32-s3",
    "s3",
    "devkit",
    "devkitc",
    "espressif",
    "board",
    "microcontroller",
    "wifi",
    "bluetooth",
    "usb",
  ],
  product: "Espressif ESP32-S3-DevKitC-1-N16R8 v1.1",
  notes: [
    "Pins 35, 36 and 37 are left out, because the memory of this board is joined to them. RST is left out as well.",
    "Pins 0, 3, 45 and 46 decide how the chip starts, so nothing may pull them the wrong way while it does.",
    "Pins 19 and 20 are the USB port, and pin 38 is the light on the board.",
    "How much the 3V3 and 5V pins can give is not in the guide.",
  ],
  choices: [],
  figures: {
    twin_model: "esp32-s3",
    mass: weighs(NOT_GIVEN),
    pins: espPins,
    joined_pins: [["3v3-1", "3v3-2"], espPins.filter((p) => p.role === "ground").map((p) => p.id)],
    shared_limits: [
      {
        name: "All pins of the chip",
        pins: espPins.filter((p) => p.role === "input_or_output").map((p) => p.id),
        max_amps: is(1.5, "A", S3, "Cumulative IO output current 1500 mA"),
      },
    ],
    settings: {},
  },
  sizes: {
    from: [DEVKIT_SIZES],
    estimates: "The thickness of the board, the heights of what is on it and the length of its pins.",
  },
  box_mm: { min: [0, -0.8, -8.5], max: [25.4, 68.9, 4.7] },
  shape: `// An ESP32-S3-DevKitC-1 v1.1, drawn simply. All sizes are in mm. The board lies on z = 0
// with its pins below, and y goes along it from the end with the cables. The outline and
// the places of the pins are the maker's. The heights are usual ones.
const THICK = 1.6;
const HOLES = 22;

function main(cad) {
  let board = cad.makeBox([0, 0, 0], [25.4, 62.74, THICK]);
  const more = [
    // The module with the chip. Its antenna reaches past the board.
    cad.makeBox([3.7, 43.4, THICK], [21.7, 68.9, THICK + 3.1]),
    // The two USB sockets.
    cad.makeBox([2.4, -0.8, THICK], [9.9, 4.8, THICK + 2.7]),
    cad.makeBox([15.5, -0.8, THICK], [23, 4.8, THICK + 2.7]),
  ];
  const radio = more.shift();
  const usb = more.splice(0).reduce((a, b) => a.fuse(b));
  const pins = [];
  for (const x of [1.27, 24.13]) {
    const last = 8 + 2.54 * (HOLES - 1);
    more.push(cad.makeBox([x - 1.27, 8 - 1.27, -2.5], [x + 1.27, last + 1.27, 0]));
    for (let n = 0; n < HOLES; n++) {
      const y = 8 + 2.54 * n;
      pins.push(cad.makeBox([x - 0.32, y - 0.32, -8.5], [x + 0.32, y + 0.32, -2.5]));
    }
  }
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  return [
    { shape: board, name: "Board", colour: "#1b1c20" },
    { shape: radio, name: "Radio module", colour: "#c9ccd2" },
    { shape: usb, name: "USB sockets", colour: "#c9ccd2" },
    { shape: join(more), name: "Headers", colour: "#17181c" },
    { shape: join(pins), name: "Pins", colour: "#d8b24a" },
  ];
}
`,
};

const C3_GUIDE = maker(
  "ESP32-C3-DevKitM-1 user guide, header block",
  "https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c3/esp32-c3-devkitm-1/user_guide.html",
);
const C3_SIZES = maker(
  "ESP32-C3-DevKitM-1 dimensions, V1, 15 September 2020",
  "https://dl.espressif.com/dl/schematics/DIMENSION_ESP32-C3-DEVKITM-1_V1_20200915AA.pdf",
);
const C3 = maker("ESP32-C3 Series Datasheet v2.5", "https://documentation.espressif.com/esp32-c3_datasheet_en.pdf");

const c3Three = is(3.3, "V", C3_GUIDE, "3.3 V power supply");
const c3Strength = (n: number) => {
  const amps = n >= 2 && n <= 5 ? 0.01 : n === 18 || n === 19 ? 0.04 : 0.02;
  return is(amps, "A", C3, `The default drive strengths: ${amps * 1000} mA`, {
    conditions: "As the pin starts. A program can set another strength.",
  });
};

/** J1 and J3 of the guide, as printed, from the end with the antenna. */
const C3_LEFT = ["G", "3V3", "3V3", 2, 3, "G", "RST", "G", 0, 1, 10, "G", "5V", "5V", "G"];
const C3_RIGHT = ["G", "TX", "RX", "G", 9, 8, "G", 7, 6, 5, 4, "G", 18, 19, "G"];

/** The holes are 22.86 apart and 1.27 from the sides, and 2.54 apart along the board. */
const c3Place = (side: "left" | "right", n: number) =>
  at(
    [side === "left" ? 1.27 : 24.13, Number((1.31 + 2.54 * (14 - n)).toFixed(2)), BOARD],
    C3_SIZES,
    "22.86 apart and 2.54 apart, with the last one 1.31 from the end as drawn",
  );

const c3Can = (n: number): PinAbility[] => [
  "pwm",
  "i2c_data",
  "i2c_clock",
  "spi_data",
  "spi_clock",
  "spi_select",
  "interrupt",
  ...(n <= 4 ? (["analog_in"] as const) : []),
  ...(n === 21 ? (["serial_send"] as const) : []),
  ...(n === 20 ? (["serial_receive"] as const) : []),
];

let c3Grounds = 0;
const c3Pins = (["left", "right"] as const).flatMap((side) =>
  (side === "left" ? C3_LEFT : C3_RIGHT).flatMap((name, n) => {
    const place = c3Place(side, n);
    if (name === "G") {
      c3Grounds += 1;
      return [ground(`gnd-${c3Grounds}`, "G", place)];
    }
    if (name === "3V3") return [pin(`3v3-${n}`, "3V3", "source", c3Three, NOT_GIVEN, place)];
    // The two 5V holes are one net, and one of them is enough to wire.
    if (name === "5V") {
      if (n !== 12) return [];
      return [pin("5v", "5V", "source", is(5, "V", C3_GUIDE, "5 V power supply"), NOT_GIVEN, place)];
    }
    if (name === "RST") return [];
    const number = name === "TX" ? 21 : name === "RX" ? 20 : (name as number);
    return [pin(`io${number}`, `${name}`, "input_or_output", c3Three, c3Strength(number), place, c3Can(number))];
  }),
);

const c3devkit: Known = {
  id: "esp32-c3-devkitm-1",
  name: "ESP32-C3 board",
  kind: "board",
  about:
    "A small, cheap board with a computer, Wi-Fi and Bluetooth, and fewer pins than the ESP32-S3 board. It cannot be a USB keyboard. It gives and reads 3.3 V, and 5 V on a pin can break it.",
  words: ["esp32", "esp32-c3", "c3", "devkit", "devkitm", "espressif", "risc-v", "board", "microcontroller", "wifi"],
  product: "Espressif ESP32-C3-DevKitM-1",
  notes: [
    "RST and the second 5V hole are left out.",
    "Pins 2, 8 and 9 decide how the chip starts, so nothing may pull them the wrong way while it does. Pin 9 is also the BOOT button.",
    "Pins 18 and 19 are the chip's own USB, and pin 8 is the light on the board.",
    "Pins 20 and 21 are the serial port that the sketch prints on, through the USB socket.",
    "How much the 3V3 and 5V pins can give is not in the guide.",
  ],
  choices: [],
  figures: {
    twin_model: "esp32-c3",
    mass: weighs(NOT_GIVEN),
    pins: c3Pins,
    joined_pins: [["3v3-1", "3v3-2"], c3Pins.filter((p) => p.role === "ground").map((p) => p.id)],
    shared_limits: [
      {
        name: "All pins of the chip",
        pins: c3Pins.filter((p) => p.role === "input_or_output").map((p) => p.id),
        max_amps: is(1, "A", C3, "Cumulative IO output current 1000 mA"),
      },
    ],
    settings: {},
  },
  sizes: {
    from: [C3_SIZES],
    estimates: "The thickness of the board, the heights of what is on it and the length of its pins.",
  },
  box_mm: { min: [0, -0.8, -8.5], max: [25.4, 44.3, 4] },
  shape: `// An ESP32-C3-DevKitM-1, drawn simply. All sizes are in mm. The board lies on z = 0 with
// its pins below, and y goes along it from the end with the cable. The outline and the places
// of the pins are the maker's. The heights are usual ones.
const THICK = 1.6;
const HOLES = 15;

function main(cad) {
  let board = cad.makeBox([0, 0, 0], [25.4, 38.91, THICK]);
  const more = [
    // The module with the chip. Its antenna reaches past the board.
    cad.makeBox([6.1, 27.7, THICK], [19.3, 44.3, THICK + 2.4]),
    // The USB socket.
    cad.makeBox([8.9, -0.8, THICK], [16.5, 4.8, THICK + 2.4]),
  ];
  const radio = more.shift();
  const usb = more.splice(0).reduce((a, b) => a.fuse(b));
  const pins = [];
  for (const x of [1.27, 24.13]) {
    const last = 1.31 + 2.54 * (HOLES - 1);
    more.push(cad.makeBox([x - 1.27, 0.04, -2.5], [x + 1.27, last + 1.27, 0]));
    for (let n = 0; n < HOLES; n++) {
      const y = 1.31 + 2.54 * n;
      pins.push(cad.makeBox([x - 0.32, y - 0.32, -8.5], [x + 0.32, y + 0.32, -2.5]));
    }
  }
  const join = (all) => all.reduce((a, b) => a.fuse(b));
  return [
    { shape: board, name: "Board", colour: "#1b1c20" },
    { shape: radio, name: "Radio module", colour: "#c9ccd2" },
    { shape: usb, name: "USB sockets", colour: "#c9ccd2" },
    { shape: join(more), name: "Headers", colour: "#17181c" },
    { shape: join(pins), name: "Pins", colour: "#d8b24a" },
  ];
}
`,
};

const PICO_SHEET = maker(
  "Raspberry Pi Pico datasheet, 2.1 pinout and 3 mechanical specification",
  "https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf",
);
const RP2040 = maker(
  "RP2040 datasheet, electrical specifications and GPIO drive strength",
  "https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf",
);
const PICO_BOARD = 1;

/** Pins 1 to 20 run along the near side from the end with the cable, and 21 to 40 back along the far side. */
const picoPlace = (number: number) => {
  const along = number <= 20 ? number - 1 : 40 - number;
  const x = Number((1.37 + 2.54 * along).toFixed(2));
  return at([x, number <= 20 ? 1.61 : 19.39, PICO_BOARD], PICO_SHEET, `pin ${number}`);
};

const picoThree = is(3.3, "V", PICO_SHEET, "3.3 V for the RP2040 and its GPIO");
const picoTwelve = is(0.012, "A", RP2040, "drive strength 2 mA, 4 mA, 8 mA or 12 mA", {
  conditions: "The strongest drive that can be set. A pin starts at 4 mA.",
});
/** The number on the board of each GPIO that has a pin, in the order of the GPIOs. */
const PICO_PINS = [1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 17, 19, 20, 21, 22, 24, 25, 26, 27, 29];
const PICO_ANALOG = [31, 32, 34];

/** The RP2040 gives each pin its uses in the same order over and over. */
const picoCan = (gpio: number): PinAbility[] => {
  // UART sends on GPIO 0, 4, 8 and so on, and receives on the pin after each.
  const serial = gpio % 4 < 2 ? [gpio % 2 === 0 ? ("serial_send" as const) : ("serial_receive" as const)] : [];
  const spi = (["spi_data", "spi_select", "spi_clock", "spi_data"] as const)[gpio % 4] ?? "spi_data";
  const i2c = gpio % 2 === 0 ? ("i2c_data" as const) : ("i2c_clock" as const);
  return [...serial, spi, i2c, "pwm", "interrupt", ...(gpio >= 26 ? (["analog_in"] as const) : [])];
};
const picoSignals = [...PICO_PINS.map((place, n) => [n, place]), ...PICO_ANALOG.map((place, n) => [26 + n, place])].map(
  ([gpio = 0, place = 0]) =>
    pin(`gp${gpio}`, `GP${gpio}`, "input_or_output", picoThree, picoTwelve, picoPlace(place), picoCan(gpio)),
);

const pico: Known = {
  id: "raspberry-pi-pico",
  name: "Raspberry Pi Pico",
  kind: "board",
  about:
    "A small, cheap board with the RP2040 chip. It gives and reads 3.3 V, not 5 V. openform builds its programs, writes them to it and runs them in a simulation, which runs only the first of its two cores.",
  words: ["raspberry", "pi", "pico", "rp2040", "board", "microcontroller"],
  product: "Raspberry Pi Pico, without wireless",
  notes: [
    "The light on the board is on GPIO 25, which has no pin.",
    "For I2C, SDA and SCL must be on the same one of its two, and need not be next to each other: I2C0 has SDA on GP0, 4, 8, 12, 16, 20 or 28 and SCL on GP1, 5, 9, 13, 17 or 21, and I2C1 has SDA on GP2, 6, 10, 14, 18, 22 or 26 and SCL on GP3, 7, 11, 15, 19 or 27.",
    "Not in the record: RUN, 3V3_EN, ADC_VREF and AGND. This is not the Pico W or the Pico 2.",
  ],
  choices: [],
  figures: {
    twin_model: "pico",
    mass: weighs(
      is(0.003, "kg", estimate("The Pico's datasheet gives no mass. It is about that of other boards of its size.")),
    ),
    pins: [
      ...picoSignals,
      pin(
        "vbus",
        "VBUS",
        "source",
        is(5, "V", PICO_SHEET, "VBUS is the micro-USB input voltage, 5 V"),
        NOT_GIVEN,
        picoPlace(40),
      ),
      pin(
        "3v3",
        "3V3",
        "source",
        picoThree,
        is(0.3, "A", PICO_SHEET, "keep the load on this pin less than 300 mA"),
        picoPlace(36),
      ),
      pin(
        "vsys",
        "VSYS",
        "supply",
        is(5, "V", PICO_SHEET, "the allowed range 1.8 V to 5.5 V", {
          range: [1.8, 5.5],
          conditions: "5 is what USB gives.",
        }),
        NOT_GIVEN,
        picoPlace(39),
      ),
      ...[3, 8, 13, 18, 23, 28, 38].map((place, n) => ground(`gnd-${n + 1}`, "GND", picoPlace(place))),
    ],
    joined_pins: [Array.from({ length: 7 }, (_, n) => `gnd-${n + 1}`)],
    shared_limits: [
      {
        name: "All pins of the chip",
        pins: picoSignals.map((p) => p.id),
        max_amps: is(0.05, "A", RP2040, "IIOVDD_MAX 50 mA, IIOVSS_MAX 50 mA"),
      },
    ],
    settings: {},
  },
  sizes: {
    from: [PICO_SHEET],
    estimates: "The size of the USB socket.",
  },
  box_mm: { min: [-1.3, 0, 0], max: [51, 21, 3.8] },
  shape: `// A Raspberry Pi Pico, drawn simply. All sizes are in mm. It lies on z = 0, and x goes along
// it from the end with the cable. The outline and the holes are those of its datasheet.
const THICK = 1;

function main(cad) {
  let board = cad.makeBox([0, 0, 0], [51, 21, THICK]);
  for (let n = 0; n < 20; n++) {
    for (const y of [1.61, 19.39]) board = board.cut(cad.makeCylinder(0.5, THICK, [1.37 + 2.54 * n, y, 0]));
  }
  // The four holes for screws.
  for (const x of [2, 49]) {
    for (const y of [4.8, 16.2]) board = board.cut(cad.makeCylinder(1.05, THICK, [x, y, 0]));
  }
  // The micro-USB socket, which hangs a little over the end.
  const usb = cad.makeBox([-1.3, 6.5, THICK], [4.3, 14.5, THICK + 2.8]);
  const chip = cad.makeBox([22, 7, THICK], [29, 14, THICK + 1]);
  return [
    { shape: board, name: "Board", colour: "#1d7a46" },
    { shape: usb, name: "USB socket", colour: "#c9ccd2" },
    { shape: chip, name: "Chip", colour: "#2b2d33" },
  ];
}
`,
};

export const boards: Known[] = [uno, nano, mega, devkit, c3devkit, pico];
