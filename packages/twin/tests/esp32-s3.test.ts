import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { loadContact } from "../src/contact.ts";
import { Esp32S3, loadEsp32S3, TwoPorts } from "../src/esp32-s3.ts";
import { Twin } from "../src/twin.ts";
import * as b from "./build.ts";

const file = (path: string) => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const controls = new Uint8Array(gunzipSync(file("firmware/controls.bin.gz")));

beforeAll(async () => {
  await loadContact();
  await loadEsp32S3(async () => ({
    chip: file("../esp32-s3/dist/esp32-s3.wasm"),
    rom: file("../esp32-s3/dist/rom.elf"),
  }));
});

/** A light on a button, one dimmed by a dial, one key of a grid, and a servo with a supply of its own. */
const wires = [
  "esp.io4 button.a1",
  "button.b1 esp.gnd-1",
  "esp.io5 r1.a",
  "r1.b lamp.plus",
  "lamp.minus esp.gnd-1",
  "esp.io6 r2.a",
  "r2.b dimmed.plus",
  "dimmed.minus esp.gnd-1",
  "esp.3v3 dial.end_1",
  "esp.gnd-1 dial.end_2",
  "esp.io1 dial.wiper",
  "esp.io10 key.a1",
  "key.b1 esp.io11",
  "esp.io7 servo.signal",
  "esp.5v servo.power",
  "esp.gnd-1 servo.ground",
];
const pieces = {
  esp: b.esp,
  button: b.button,
  key: b.button,
  r1: b.resistor(150),
  r2: b.resistor(150),
  lamp: b.light,
  dimmed: b.light,
  dial: b.dial,
  servo: b.servo,
};
const setup = (run = {}) => b.plan({ pieces, wires, hex: controls, run });
const printed = (twin: Twin) => twin.frame().serial.text;

describe("a program for the ESP32-S3", () => {
  it("runs with what is wired to it", () => {
    const twin = new Twin(setup());
    twin.runTo(0.4);
    expect(printed(twin)).toMatch(/^ESP-ROM:esp32s3-[\s\S]*\nentry 0x[0-9a-f]+\r?\nready\r?\n$/);
    expect(twin.frame().readings.lamp).toMatchObject({ lit: "no" });

    twin.give({ input: "press", instance_id: "button" });
    twin.runTo(0.45);
    expect(twin.frame().readings.lamp).toMatchObject({ lit: "yes" });
    twin.give({ input: "let_go", instance_id: "button" });
    twin.runTo(0.5);
    expect(twin.frame().readings.lamp).toMatchObject({ lit: "no" });
    expect(printed(twin)).toMatch(/ready\r?\npressed\r?\nlet go\r?\n$/);
  });

  it("reads a key of a grid in the same moment in which it drives the row", () => {
    const twin = new Twin(setup());
    twin.runTo(0.4);
    twin.give({ input: "press", instance_id: "key" });
    twin.runTo(0.45);
    expect(printed(twin)).toMatch(/ready\r?\nkey down\r?\n$/);
    twin.give({ input: "let_go", instance_id: "key" });
    twin.runTo(0.5);
    expect(printed(twin)).toMatch(/key down\r?\nkey up\r?\n$/);
  });

  it("dims a light by what it measures, and puts a servo where the text says", () => {
    const twin = new Twin(setup());
    const light = (share: number, until: number) => {
      twin.give({ input: "dial", instance_id: "dial", share });
      twin.runTo(until);
      const { dimmed } = twin.frame().readings;
      return dimmed?.kind === "light" ? (dimmed.average_amps ?? 0) : 0;
    };
    const [dark, half, full] = [light(1, 0.8), light(0.5, 1.2), light(0, 1.6)];
    expect(dark).toBe(0);
    // What it measures above 2.9 V is only roughly right.
    expect(full / ((3.3 - 2) / 150)).toBeGreaterThan(0.95);
    // The chip's converter is not a straight line, so half the voltage is only roughly half the light.
    expect(half / full).toBeGreaterThan(0.35);
    expect(half / full).toBeLessThan(0.6);
    twin.give({ input: "serial", instance_id: "esp", text: "9" });
    twin.runTo(3);
    expect(printed(twin)).toMatch(/servo 2000\r?\n$/);
    // 544 µs is 0°, and 2400 µs is 180°.
    expect(twin.frame().readings.servo).toMatchObject({ position: expect.closeTo((180 * (2000 - 544)) / 1856, 0) });
  });

  it("gives the same run again, however the way there is cut up", () => {
    const inputs = [
      { at_seconds: 0.4003, input: { input: "press" as const, instance_id: "button" } },
      { at_seconds: 0.4507, input: { input: "let_go" as const, instance_id: "button" } },
    ];
    const whole = new Twin(setup({ inputs }));
    whole.runTo(0.6);
    const cut = new Twin(setup({ inputs }));
    for (let at = 0; at < 0.6; at += 0.00037) cut.runTo(at);
    cut.runTo(0.6);
    expect(cut.frame()).toEqual(whole.frame());
    expect(printed(whole)).toContain("let go");
  });

  it("says what it leaves out, and that nobody compared it with a real board", () => {
    const { limits } = new Twin(setup()).frame();
    expect(limits.join(" ")).toMatch(/not been compared with a real board/);
    expect(limits.join(" ")).toMatch(/only Wi-Fi is the board.s own network.*no Bluetooth/);
    expect(limits.join(" ")).not.toMatch(/Uno/);
  });
});

it("says when a pin gets 5 V, which this chip does not stand", () => {
  const twin = b.twin({
    pieces: { esp: b.esp, r1: b.resistor(1000) },
    wires: ["esp.5v r1.a", "r1.b esp.io4"],
    hex: controls,
  });
  twin.runTo(0.4);
  expect(
    twin
      .frame()
      .problems.map((p) => p.text)
      .join(" "),
  ).toMatchInlineSnapshot(
    `"esp 5V gives 5 V, which reaches esp IO4. That takes 3.6 V at most, and this can break it. The sketch measures esp IO1, and nothing sets its voltage. A real board reads chance there."`,
  );
});

describe("a file that is not for this chip", () => {
  const changed = (at: number, value: number) => controls.with(at, value);
  it.each([
    ["is empty", new Uint8Array(), /does not start with a bootloader/],
    ["is the program alone", controls.slice(0x10000), /only a part of the flash/],
    ["is for another chip", changed(12, 5), /built for another chip/],
  ])("%s", (_, flash, why) => {
    expect(() => new Esp32S3(flash)).toThrow(why);
  });
  it("is an Uno's, or the other way round", () => {
    expect(() => b.twin({ pieces: { esp: b.esp }, hex: ":00000001FF" })).toThrow(/for another board.*ESP32-S3/);
    expect(() => b.twin({ pieces: { uno: b.uno }, hex: controls })).toThrow(/for another board.*Arduino Uno/);
  });
});

describe("the two ports of the chip", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const read = (...said: [number, string][]) => {
    const ports = new TwoPorts();
    return said.map(([port, text]) => String.fromCharCode(...ports.take(port, bytes(text)))).join("");
  };
  it("say the same once, also when one is behind", () => {
    expect(read([0, "boot\nlo"], [1, "boo"], [0, "ad\n"], [1, "t\nload\n"])).toBe("boot\nload\n");
  });
  it("lose nothing of the program's own text", () => {
    expect(read([0, "boot\nuart 1\n"], [1, "boot\nusb 1\n"], [0, "x\n"], [1, "x\n"])).toBe(
      "boot\nuart 1\nusb 1\nx\nx\n",
    );
  });
});
