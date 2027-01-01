import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, expect, it } from "vitest";
import { loadContact } from "../src/contact.ts";
import { loadPico } from "../src/pico.ts";
import { Twin } from "../src/twin.ts";
import * as b from "./build.ts";

const file = (path: string) => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const program = new Uint8Array(gunzipSync(file("firmware/pico.bin.gz")));

beforeAll(async () => {
  await loadContact();
  await loadPico(async () => file("../esp32-s3/dist/rp2040-rom.bin"));
});

const wires = [
  "pico.gp15 button.a1",
  "button.b1 pico.gnd-1",
  "pico.gp16 r1.a",
  "r1.b lamp.plus",
  "lamp.minus pico.gnd-1",
  "pico.gp17 r2.a",
  "r2.b dimmed.plus",
  "dimmed.minus pico.gnd-1",
  "pico.3v3 dial.end_1",
  "pico.gnd-1 dial.end_2",
  "pico.gp26 dial.wiper",
  "pico.gp2 servo.signal",
  "pico.vbus servo.power",
  "pico.gnd-1 servo.ground",
  "pico.gp4 screen.data",
  "pico.gp5 screen.clock",
  "pico.3v3 screen.power",
  "pico.gnd-1 screen.ground",
];
const pieces = {
  pico: b.pico,
  button: b.button,
  r1: b.resistor(150),
  r2: b.resistor(150),
  lamp: b.light,
  dimmed: b.light,
  dial: b.dial,
  servo: b.servo,
  screen: b.pixels3,
};

it("runs a program for the Raspberry Pi Pico with what is wired to it", () => {
  const twin = new Twin(b.plan({ pieces, wires, hex: program }));
  const printed = () => twin.frame().serial.text;
  twin.give({ input: "dial", instance_id: "dial", share: 0.5 });
  twin.runTo(0.8);
  expect(printed()).toMatch(/pressed=0 volts=1\.[67] screen=0\r?\n/);
  expect(twin.frame().readings.lamp).toMatchObject({ lit: "no" });
  expect(twin.frame().readings.screen).toMatchObject({ on: true });

  twin.give({ input: "press", instance_id: "button" });
  twin.give({ input: "dial", instance_id: "dial", share: 1 });
  twin.give({ input: "serial", instance_id: "pico", text: "9" });
  twin.runTo(1.6);
  expect(printed()).toMatch(/got 9/);
  expect(printed()).toMatch(/pressed=1 volts=0\.0 screen=0\r?\n$/);
  const { lamp, dimmed, servo } = twin.frame().readings;
  expect(lamp).toMatchObject({ lit: "yes" });
  expect(dimmed?.kind === "light" ? (dimmed.average_amps ?? 0) : 0).toBeGreaterThan(0.002);
  expect(servo).toMatchObject({ position: expect.closeTo(150, 0) });
  expect(twin.frame().limits.join(" ")).toMatch(/only the first of its two cores/);
});
