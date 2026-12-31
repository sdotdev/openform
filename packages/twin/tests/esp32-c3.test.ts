import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, expect, it } from "vitest";
import { loadContact } from "../src/contact.ts";
import { Esp32, loadEsp32 } from "../src/esp32-s3.ts";
import { Twin } from "../src/twin.ts";
import * as b from "./build.ts";

const file = (path: string) => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const flash = (name: string) => new Uint8Array(gunzipSync(file(`firmware/${name}.bin.gz`)));
const program = flash("c3");

beforeAll(async () => {
  await loadContact();
  await loadEsp32("esp32-c3", async () => ({
    chip: file("../esp32-s3/dist/esp32-c3.wasm"),
    rom: file("../esp32-s3/dist/rom-c3.elf"),
  }));
});

const wires = [
  "esp.io10 button.a1",
  "button.b1 esp.gnd-1",
  "esp.io4 r1.a",
  "r1.b lamp.plus",
  "lamp.minus esp.gnd-1",
  "esp.io5 r2.a",
  "r2.b dimmed.plus",
  "dimmed.minus esp.gnd-1",
  "esp.3v3 dial.end_1",
  "esp.gnd-1 dial.end_2",
  "esp.io1 dial.wiper",
  "esp.io6 servo.signal",
  "esp.5v servo.power",
  "esp.gnd-1 servo.ground",
  "esp.io8 screen.data",
  "esp.io9 screen.clock",
  "esp.3v3 screen.power",
  "esp.gnd-1 screen.ground",
];
const pieces = {
  esp: b.c3,
  button: b.button,
  r1: b.resistor(150),
  r2: b.resistor(150),
  lamp: b.light,
  dimmed: b.light,
  dial: b.dial,
  servo: b.servo,
  screen: b.pixels3,
};
const setup = () => b.plan({ pieces, wires, hex: program });

it("runs a program for the ESP32-C3 with what is wired to it", () => {
  const twin = new Twin(setup());
  const printed = () => twin.frame().serial.text;
  twin.runTo(0.5);
  expect(printed()).toMatch(/^ESP-ROM:esp32c3-[\s\S]*ready\r?\n$/);
  expect(twin.frame().readings.lamp).toMatchObject({ lit: "no" });
  expect(twin.frame().readings.screen).toMatchObject({ on: true });

  twin.give({ input: "press", instance_id: "button" });
  twin.runTo(0.55);
  expect(twin.frame().readings.lamp).toMatchObject({ lit: "yes" });
  expect(printed()).toMatch(/pressed\r?\n$/);

  twin.give({ input: "dial", instance_id: "dial", share: 0 });
  twin.give({ input: "serial", instance_id: "esp", text: "9" });
  twin.runTo(2);
  const { dimmed, servo } = twin.frame().readings;
  expect(dimmed?.kind === "light" ? (dimmed.average_amps ?? 0) : 0).toBeGreaterThan(0.005);
  expect(servo).toMatchObject({ position: expect.closeTo((180 * (2000 - 544)) / 1856, 0) });
  expect(twin.frame().limits.join(" ")).toMatch(/ESP32-C3 has not been compared with a real board/);
});

it("answers a phone on the sketch's own Wi-Fi", () => {
  const chip = new Esp32("esp32-c3", flash("phone-c3"));
  const run = () => chip.runTo(chip.seconds + 0.5);
  run();
  chip.phone.join("lamp1234");
  run();
  run();
  chip.phone.open("GET", "/toggle");
  run();
  expect(chip.phone.now()?.page?.text).toContain("The lamp is on.");
  expect(chip.drive("io4")).toBe("high");
});

it("refuses a program for another chip", () => {
  expect(() => new Esp32("esp32-c3", program.with(12, 9))).toThrow("built for another chip than the ESP32-C3");
});

/** What goes out over SPI, on the pins that the sketch chose. */
it("sends over SPI on the pins that the sketch chose", () => {
  const chip = new Esp32("esp32-c3", program);
  const sent: unknown[] = [];
  chip.spi = { send: (bytes, wires) => sent.push([[...bytes], wires.data, wires.clock]) };
  chip.runTo(0.5);
  expect(sent).toEqual([[[0xa5], ["io7"], ["io2"]]]);
});
