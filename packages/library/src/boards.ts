// The boards that the simulation runs.
import type { PinAbility } from "@openform/contracts";
import { at, ground, is, type Known, maker, NOT_GIVEN, pin, type Source, weighs } from "./known.ts";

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
  const header = (first, last, y) => block([first - 1.27, last + 1.27], [y - 1.27, y + 1.27], THICK, THICK + 8.5);
  for (const one of [
    header(27.94, 45.72, 2.54),
    header(50.8, 63.5, 2.54),
    header(18.8, 41.66, 50.8),
    header(45.72, 63.5, 50.8),
    // The sockets of the USB cable and of the power supply.
    block([-6.35, 9.53], [32.38, 43.81], THICK, THICK + 11),
    block([-1.9, 11.43], [3.18, 12.07], THICK, THICK + 11),
  ]) {
    board = board.fuse(one);
  }
  return board;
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
  for (const x of [1.27, 24.13]) {
    const last = 8 + 2.54 * (HOLES - 1);
    more.push(cad.makeBox([x - 1.27, 8 - 1.27, -2.5], [x + 1.27, last + 1.27, 0]));
    for (let n = 0; n < HOLES; n++) {
      const y = 8 + 2.54 * n;
      more.push(cad.makeBox([x - 0.32, y - 0.32, -8.5], [x + 0.32, y + 0.32, -2.5]));
    }
  }
  for (const one of more) board = board.fuse(one);
  return board;
}
`,
};

export const boards: Known[] = [uno, devkit];
