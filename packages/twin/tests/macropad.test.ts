import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { loadContact } from "../src/contact.ts";
import { Esp32S3, loadEsp32S3 } from "../src/esp32-s3.ts";
import { Twin } from "../src/twin.ts";
import * as b from "./build.ts";

const file = (path: string) => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const macropad = new Uint8Array(gunzipSync(file("firmware/macropad.bin.gz")));

beforeAll(async () => {
  await loadContact();
  await loadEsp32S3(async () => ({
    chip: file("../esp32-s3/dist/esp32-s3.wasm"),
    rom: file("../esp32-s3/dist/rom.elf"),
  }));
});

const pieces = { esp: b.esp, k1: b.button, k2: b.button, k3: b.button, k4: b.button, screen: b.pixels3 };
const keys = [
  "esp.io10 k1.a1",
  "esp.io10 k2.a1",
  "esp.io11 k3.a1",
  "esp.io11 k4.a1",
  "k1.b1 esp.io12",
  "k2.b1 esp.io13",
  "k3.b1 esp.io12",
  "k4.b1 esp.io13",
  "esp.3v3 screen.power",
  "esp.gnd-1 screen.ground",
];
const wires = [...keys, "esp.io17 screen.data", "esp.io18 screen.clock"];
const start = (more = {}) => new Twin(b.plan({ pieces, wires, hex: macropad, ...more }));

/** The left upper part of the screen, where the sketch writes. The letters of its font are 5 by 7, twice as large. */
function drawn(twin: Twin, letters: number) {
  const { screen } = twin.frame().readings;
  if (screen?.kind !== "pixels") throw new Error("There is no screen.");
  const dot = (x: number, y: number) => ((screen.bits[y * 16 + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
  return Array.from({ length: 7 }, (_, y) =>
    Array.from({ length: letters * 6 }, (_, x) => (dot(2 * x, 2 * y) ? "#" : ".")).join(""),
  );
}

function tap(twin: Twin, key: string) {
  twin.give({ input: "press", instance_id: key });
  twin.runTo(twin.seconds + 0.1);
  twin.give({ input: "let_go", instance_id: key });
  twin.runTo(twin.seconds + 0.1);
}

describe("a macropad with an ESP32-S3", () => {
  it("shows its text on a screen that is on pins of the sketch's own choice", () => {
    const twin = start();
    twin.runTo(0.5);
    expect(twin.frame().serial.text).toMatch(/screen ready\r?\n$/);
    expect(drawn(twin, 5)).toEqual([
      "####..................#.......",
      "#...#.................#.......",
      "#...#..###...##....##.#.#...#.",
      "####..#...#....#..#..##.#...#.",
      "#.#...#####..###..#...#..####.",
      "#..#..#.....#..#..#..##.....#.",
      "#...#..###...####..##.#.#...#.",
    ]);
  });

  it("types on the computer what each key stands for, and nothing before", () => {
    const twin = start();
    twin.runTo(1.5);
    expect(twin.frame().usb).toEqual({ connected: true, name: "Test macropad", sent: [], dropped: 0 });
    for (const key of ["k1", "k2", "k3", "k4"]) tap(twin, key);
    expect(twin.frame().usb?.sent).toEqual([
      { text: "Hi!" },
      { keys: "Cmd/Win + C" },
      { keys: "Volume up" },
      { keys: "Shift + F13" },
    ]);
    expect(twin.frame().limits).toContainEqual(expect.stringMatching(/A real computer may refuse the device/));
    // A row of the grid that rests between two looks is no fault.
    expect(twin.frame().problems).toEqual([]);
  });

  it("finds no screen on other pins, or on wires that nothing holds up", () => {
    const swapped = start({ wires: [...keys, "esp.io18 screen.data", "esp.io17 screen.clock"] });
    swapped.runTo(0.5);
    expect(swapped.frame().readings.screen).toMatchObject({ on: false });
    const loose = start({ wires: [...keys, "esp.io17 screen.data"] });
    loose.runTo(0.5);
    expect(loose.frame().readings.screen).toMatchObject({ on: false });
  });

  it("finds no screen when something holds a wire low", () => {
    const held = start({
      pieces: { ...pieces, r: b.resistor(1000) },
      wires: [...wires, "esp.io17 r.a", "r.b esp.gnd-1"],
    });
    held.runTo(0.5);
    expect(held.frame().readings.screen).toMatchObject({ on: false });
  });

  it("only ever pulls its two wires down, from the first call on", () => {
    const chip = new Esp32S3(macropad);
    const seen: unknown[] = [];
    chip.bus = {
      connect: (address, write, wires) => {
        seen.push([address, write, wires, chip.drive("io17"), chip.drive("io18")]);
        return true;
      },
      write: () => true,
      read: () => 0,
      stop: () => {},
    };
    chip.runTo(0.3);
    expect(seen.length).toBeGreaterThan(10);
    expect(new Set(seen.map((one) => JSON.stringify(one)))).toEqual(
      new Set([JSON.stringify([0x3c, true, { data: "io17", clock: "io18" }, "pulled_up", "pulled_up"])]),
    );
  });

  it("types nothing without a press, and gives the same run again however it is cut up", () => {
    const inputs = [
      { at_seconds: 1.2003, input: { input: "press" as const, instance_id: "k1" } },
      { at_seconds: 1.3507, input: { input: "let_go" as const, instance_id: "k1" } },
    ];
    const whole = start({ run: { inputs } });
    whole.runTo(1.5);
    const cut = start({ run: { inputs } });
    for (let at = 0; at < 1.5; at += 0.0137) cut.runTo(at);
    cut.runTo(1.5);
    expect(whole.frame().usb?.sent).toEqual([{ text: "Hi!" }]);
    expect(cut.frame()).toEqual(whole.frame());
  });
});
