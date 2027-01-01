// Each part runs in the simulation as it comes out of the library, wired as its own text says.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Part, Project } from "@openform/contracts";
import { BOARDS, checkWires, firstRun, loadContact, loadEsp32S3, MODELS, Twin } from "@openform/twin";
import { beforeAll, describe, expect, it, test } from "vitest";
import * as b from "../../twin/tests/build.ts";
import { known, LIBRARY, recordOf } from "../src/index.ts";

const bytes = (path: string) => new Uint8Array(readFileSync(new URL(`../../twin/${path}`, import.meta.url)));

beforeAll(async () => {
  await loadContact();
  await loadEsp32S3(async () => ({
    chip: bytes("esp32-s3/dist/esp32-s3.wasm"),
    rom: bytes("esp32-s3/dist/rom.elf"),
  }));
});

const take = (id: string, chosen?: Record<string, number>): Part => {
  const entry = known(id);
  if (!entry) throw new Error(`There is no ${id}.`);
  return recordOf(entry, id, id, 9, chosen);
};
const design = (of: b.Plan, file: string): Project => ({
  ...b.plan(of).project,
  simulations: [],
  requirements: [],
  tasks: [],
  artifacts: [
    {
      id: "firmware",
      name: "The program",
      kind: "firmware",
      latest: {
        version: 1,
        made_at: "2026-12-28T10:00:00Z",
        made_by: { who: "openform" },
        sources: [],
        files: [{ path: file, bytes: 1, sha256: "0".repeat(64) }],
      },
    },
  ],
});
/** From the records alone to a run, as the app does it. */
function starts(project: Project, board: string, firmware: string | Uint8Array) {
  const answer = firstRun(project);
  if (!answer.ready) throw new Error(JSON.stringify(answer.missing, null, 1));
  return { answer, twin: new Twin({ project, simulation: answer.simulation, firmware: { [board]: firmware } }) };
}
const serious = (project: Project) => checkWires(project).problems.map((p) => p.text);

test.each(LIBRARY.map((k) => [k.id, k] as const))("%s has the pins and figures that its model reads", (_, entry) => {
  const part = recordOf(entry, "one", entry.name);
  const has = part.pins.map((p) => p.id);
  // Screws, nuts and other pieces with no pins do nothing in a run.
  if (entry.kind === "hardware" || !has.length) return;
  const board = BOARDS.get(entry.figures.twin_model ?? "");
  if (board) {
    for (const pin of part.pins.filter((p) => p.role === "input_or_output")) expect(board.pins).toContain(pin.id);
    return;
  }
  // A wheel is only rolled by its joint, and a battery only feeds wires. Neither has anything to run.
  if (entry.id === "wheel-tt" || entry.id.startsWith("battery-4aa") || entry.id.endsWith("x18650")) return;
  if (entry.id === "battery-9v" || entry.id === "breadboard-power") return;
  // A converter only feeds wires too.
  if (entry.id === "buck-5v") return;
  // openform builds for the Mega and the Pico, but has no simulation of them.
  if (entry.id === "arduino-mega-2560" || entry.id === "raspberry-pi-pico") return;
  const model = MODELS.get(entry.figures.twin_model ?? "");
  expect(model, "It has a model.").toBeDefined();
  for (const pin of model?.pins ?? []) expect(has).toContain(pin);
  for (const setting of Object.keys(model?.settings ?? {})) {
    if (!model?.optional?.includes(setting)) expect(Object.keys(part.settings)).toContain(setting);
  }
});

// A whole run takes as long as the computer needs for it, so the usual 5 seconds are no limit here.
describe("in a run", { timeout: 60_000 }, () => {
  it("the knob dims the light on the Uno", () => {
    const pieces = {
      uno: take("arduino-uno-r3"),
      knob: take("knob-10k"),
      r: take("resistor", { resistance: 220 }),
      lamp: take("led-red-5mm"),
    };
    const wires = [
      "uno.5v knob.end_1",
      "uno.gnd-1 knob.end_2",
      "uno.a0 knob.wiper",
      "uno.d6 r.a",
      "r.b lamp.plus",
      "lamp.minus uno.gnd-2",
    ];
    const project = design({ pieces, wires }, "dial.hex");
    expect(serious(project)).toEqual([]);
    const { twin } = starts(project, "uno", b.firmware("dial"));
    twin.runTo(0.4);
    const light = () => {
      const now = twin.frame().readings.lamp;
      return now?.kind === "light" ? now.amps : undefined;
    };
    const first = light();
    twin.give({ input: "dial", instance_id: "knob", share: 0.5 });
    twin.runTo(0.9);
    expect(twin.frame().problems).toEqual([]);
    expect(first).toBeDefined();
    expect(light()).not.toBeCloseTo(first ?? 0, 3);
  });

  it("the button turns the servo on the Uno", () => {
    const pieces = { uno: take("arduino-uno-r3"), go: take("push-button"), servo: take("servo-sg90") };
    const wires = [
      "uno.d2 go.a1",
      "go.b1 uno.gnd-1",
      "uno.d9 servo.signal",
      "uno.5v servo.power",
      "servo.ground uno.gnd-2",
    ];
    const project = design({ pieces, wires }, "arm.hex");
    // True to the makers: the servo takes 0.6 A at most, and the fuse of the USB cable lets 0.5 A through.
    expect(serious(project)).toEqual([
      "servo can take 600 mA from uno 5V at worst, and it gives 500 mA. Give it a power supply of its own, and connect that supply's ground (GND) to the board's ground.",
    ]);
    const { twin } = starts(project, "uno", b.armHex);
    const angle = () => {
      const now = twin.frame().readings.servo;
      return now?.kind === "servo" ? now.position : undefined;
    };
    twin.give({ input: "press", instance_id: "go" });
    twin.runTo(1.4);
    // The sketch asks for 135 degrees with the pulses of Arduino's own library, 0.544 to 2.4 ms.
    expect(angle()).toBeCloseTo(((0.000544 + (0.0024 - 0.000544) * 0.75 - 0.0005) / 0.0019) * 180, 0);
  });

  it("the endless knob counts up and down on the Uno, wired as its notes say", () => {
    const pieces = { uno: take("arduino-uno-r3"), knob: take("knob-endless") };
    const wires = [
      "uno.d2 knob.a",
      "uno.d3 knob.b",
      "uno.d4 knob.press_1",
      "knob.common uno.gnd-1",
      "knob.press_2 uno.gnd-2",
    ];
    const project = design({ pieces, wires }, "knob.hex");
    expect(serious(project)).toEqual([]);
    const { answer, twin } = starts(project, "uno", b.firmware("knob"));
    twin.runTo(answer.simulation.seconds);
    const { serial, problems } = twin.frame();
    expect(problems).toEqual([]);
    const lines = serial.text.trim().split(/\r?\n/);
    expect([lines.slice(0, 4), lines[26], lines.at(-1)]).toEqual([["ready", "pressed", "let go", "1"], "24", "0"]);
  });

  it("both screens show what the program writes", () => {
    const letters = take("lcd-16x2-i2c");
    // The program writes to 0x27, and this one is sold with 0x20.
    letters.settings.address = { kind: "whole", value: 0x27 };
    const pieces = { uno: take("arduino-uno-r3"), letters, pixels: take("oled-128x64") };
    const wires = ["letters", "pixels"].flatMap((id) => [
      `uno.a4 ${id}.data`,
      `uno.a5 ${id}.clock`,
      `uno.5v ${id}.power`,
      `uno.gnd-1 ${id}.ground`,
    ]);
    const project = design({ pieces, wires }, "screens.hex");
    expect(serious(project)).toEqual([]);
    const { twin } = starts(project, "uno", b.firmware("screens"));
    twin.runTo(0.5);
    const { readings, problems } = twin.frame();
    expect(problems).toEqual([]);
    expect(readings.letters).toMatchObject({ rows: ["Desk arm        ", "135 degrees     "] });
    expect(readings.pixels).toMatchObject({ on: true });
  });

  it.each([
    [
      "an Uno",
      "arduino-uno-r3",
      "colour.hex",
      { clock: "d13", data: "d11", select: "d10", command: "d9", reset: "d8", power: "5v", ground: "gnd-1" },
    ],
    [
      "an ESP32-S3",
      "esp32-s3-devkitc-1",
      "colour.merged.bin",
      { clock: "io12", data: "io11", select: "io10", command: "io7", reset: "io6", power: "3v3-1", ground: "gnd-1" },
    ],
  ])("the colour screen shows the picture that a program on %s draws", (_, board, file, joined) => {
    const pieces = { board: take(board), screen: take("colour-240x240") };
    const wires = Object.entries(joined).map(([pin, to]) => `board.${to} screen.${pin}`);
    const project = design({ pieces, wires }, file);
    expect(serious(project)).toEqual([]);
    const built = file.endsWith(".hex")
      ? b.firmware("colour")
      : new Uint8Array(gunzipSync(bytes("tests/firmware/colour.bin.gz")));
    const { twin } = starts(project, "board", built);
    twin.runTo(1.5);
    const { readings, problems } = twin.frame();
    expect(problems).toEqual([]);
    if (readings.screen?.kind !== "colours") throw new Error("It is no colour screen.");
    const { rgba } = readings.screen;
    const at = (x: number, y: number) => [...rgba.slice(4 * (240 * y + x), 4 * (240 * y + x) + 3)];
    expect([at(0, 0), at(22, 32), at(205, 215)]).toEqual([
      [0, 0, 255],
      [255, 0, 0],
      [0, 255, 0],
    ]);
  });

  it("a macropad of an ESP32-S3 board, key switches and a screen types on the computer", () => {
    const pieces = {
      esp: take("esp32-s3-devkitc-1"),
      ...Object.fromEntries(["k1", "k2", "k3", "k4"].map((id) => [id, take("key-switch-mx")])),
      screen: take("oled-128x64"),
    };
    const wires = [
      "esp.io10 k1.a",
      "esp.io10 k2.a",
      "esp.io11 k3.a",
      "esp.io11 k4.a",
      "k1.b esp.io12",
      "k2.b esp.io13",
      "k3.b esp.io12",
      "k4.b esp.io13",
      "esp.3v3-1 screen.power",
      "esp.gnd-1 screen.ground",
      "esp.io17 screen.data",
      "esp.io18 screen.clock",
    ];
    const project = design({ pieces, wires }, "macropad.merged.bin");
    expect(serious(project)).toEqual([]);
    const { answer, twin } = starts(
      project,
      "esp",
      new Uint8Array(gunzipSync(bytes("tests/firmware/macropad.bin.gz"))),
    );
    expect(answer.does.join(" ")).toMatch(/holds k1, k2, k3 and k4/);
    // The run presses the keys by itself.
    twin.runTo(3);
    expect(twin.frame().usb?.sent).toEqual([
      { text: "Hi!" },
      { keys: "Cmd/Win + C" },
      { keys: "Volume up" },
      { keys: "Shift + F13" },
    ]);
    expect(twin.frame().problems).toEqual([]);
  }, 30_000);
});
