import type { Part } from "@openform/contracts";
import {
  ESP32_C3_LEVELS,
  ESP32_C3_NUMBERS,
  ESP32_S3_LEVELS,
  ESP32_S3_NUMBERS,
  PICO_LEVELS,
  PICO_NUMBERS,
  UNO_LEVELS,
  UNO_PLACES,
} from "../board.ts";
import { clock, humiditySensor, motionChip } from "./chips.ts";
import { colourScreen } from "./colour-screen.ts";
import { fourDigits, ledMatrix } from "./displays.ts";
import { cardReader, irReceiver, keypad } from "./handheld.ts";
import {
  analogSensor,
  joystick,
  powerSwitch,
  rgbLight,
  sensorResistor,
  sevenSegment,
  slideSwitch,
  tiltSwitch,
} from "./kit.ts";
import { motionSensor, relay, shiftRegister } from "./logic.ts";
import { madeModel } from "./made.ts";
import type { PartModel } from "./model.ts";
import { driver, dualDriver, motor, servo } from "./motors.ts";
import { characterScreen, pixelScreen } from "./screens.ts";
import { buzzer, distance, obstacle } from "./sense.ts";
import { button, dial, endlessKnob, keySwitch, light, resistor } from "./simple.ts";
import { stepper } from "./stepper.ts";
import { mosfet, npn } from "./transistors.ts";

/** Every part that the twin can run, by the `twin_model` in its record. */
export const MODELS: ReadonlyMap<string, PartModel> = new Map(
  [
    button,
    keySwitch,
    resistor,
    light,
    mosfet,
    npn,
    dial,
    endlessKnob,
    servo,
    motor,
    driver,
    dualDriver,
    distance,
    obstacle,
    powerSwitch,
    buzzer,
    characterScreen,
    pixelScreen,
    colourScreen,
    analogSensor,
    sensorResistor,
    tiltSwitch,
    slideSwitch,
    rgbLight,
    joystick,
    sevenSegment,
    motionSensor,
    relay,
    shiftRegister,
    fourDigits,
    ledMatrix,
    stepper,
    clock,
    motionChip,
    humiditySensor,
    keypad,
    irReceiver,
    cardReader,
  ].map((m) => [m.name, m]),
);

/** Every board that the twin runs, by the `twin_model` in its part, with the kind of file that it runs. */
export const BOARDS: ReadonlyMap<
  string,
  {
    name: string;
    file: ".hex" | ".bin";
    todo: string;
    /** The ids that its pins must have, in words and as they are. */
    called: string;
    pins: readonly string[];
    mostVolts: number;
    /** How long a first run waits before the first press, so that the start of the program is seen as well. */
    before: number;
  }
> = new Map([
  [
    "uno-r3",
    {
      name: "Arduino Uno",
      file: ".hex",
      todo: "Build the sketch for the Arduino Uno. openform runs the built file, which ends in .hex.",
      called: "d0 to d13 and a0 to a5",
      pins: [...UNO_PLACES.keys()],
      mostVolts: UNO_LEVELS.mostVolts,
      before: 0.5,
    },
  ],
  [
    // The same chip as an Uno, so the Uno's run. Its A6 and A7 are not in it.
    "nano-v3",
    {
      name: "Arduino Nano",
      file: ".hex",
      todo: "Build the sketch for the Arduino Nano. openform runs the built file, which ends in .hex.",
      called: "d0 to d13 and a0 to a5",
      pins: [...UNO_PLACES.keys()],
      mostVolts: UNO_LEVELS.mostVolts,
      before: 0.5,
    },
  ],
  [
    "esp32-s3",
    {
      name: "ESP32-S3",
      file: ".bin",
      todo: "Build the sketch for the ESP32-S3. openform runs the merged file of the whole flash, which ends in .merged.bin.",
      called: "io0 to io21 and io33 to io48",
      pins: ESP32_S3_NUMBERS.map((n) => `io${n}`),
      mostVolts: ESP32_S3_LEVELS.mostVolts,
      // Its keyboard is a new device to the computer, which takes most of this to get to know it.
      before: 1,
    },
  ],
  [
    "esp32-c3",
    {
      name: "ESP32-C3",
      file: ".bin",
      todo: "Build the sketch for the ESP32-C3. openform runs the merged file of the whole flash, which ends in .merged.bin.",
      called: "io0 to io10 and io18 to io21",
      pins: ESP32_C3_NUMBERS.map((n) => `io${n}`),
      mostVolts: ESP32_C3_LEVELS.mostVolts,
      before: 0.5,
    },
  ],
  [
    "pico",
    {
      name: "Raspberry Pi Pico",
      file: ".bin",
      todo: "Build the sketch for the Raspberry Pi Pico. openform runs the built file, which ends in .bin.",
      called: "gp0 to gp22 and gp26 to gp28",
      pins: PICO_NUMBERS.map((n) => `gp${n}`),
      mostVolts: PICO_LEVELS.mostVolts,
      // Its USB serial port is a new device to the computer, which takes a moment to get to know it.
      before: 0.5,
    },
  ],
]);

/** Boards that openform builds programs for and cannot run yet. */
export const NOT_RUN: ReadonlySet<string> = new Set(["mega2560"]);

export const boardOf = ({ twin_model }: Part) => BOARDS.get(twin_model ?? "");

/** The model of a part, when its record has the pins that the model needs. */
export function modelOf(part: Part): PartModel | undefined {
  const { twin_model, pins } = part;
  const model = MODELS.get(twin_model ?? "");
  // A board is run by its chip, and a model of openform's own wins over one from the project.
  if (!model) return BOARDS.has(twin_model ?? "") ? undefined : madeModel(part);
  if (!model.pins.every((id) => pins.some((p) => p.id === id))) return undefined;
  if (model.outputs?.some((id) => pins.some((p) => p.id === id && p.role !== "output"))) return undefined;
  return model;
}
