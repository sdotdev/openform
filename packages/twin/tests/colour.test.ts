import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { named } from "../src/esp32-s3.ts";
import { loadContact, loadEsp32S3, type Reading, type Twin } from "../src/index.ts";
import { Uno } from "../src/uno.ts";
import { bench } from "./bench.ts";
import * as b from "./build.ts";

const file = (path: string) => new Uint8Array(readFileSync(new URL(path, import.meta.url)));
const colour = new Uint8Array(gunzipSync(file("firmware/colour.bin.gz")));

beforeAll(async () => {
  await loadContact();
  await loadEsp32S3(async () => ({
    chip: file("../esp32-s3/dist/esp32-s3.wasm"),
    rom: file("../esp32-s3/dist/rom.elf"),
  }));
});

type Colours = Extract<Reading, { kind: "colours" }>;
const asColours = (now: Reading | undefined): Colours => {
  if (now?.kind !== "colours") throw new Error("Not a colour screen.");
  return now;
};
const at = ({ rgba, width }: Colours, x: number, y: number) => [
  ...rgba.slice(4 * (y * width + x), 4 * (y * width + x) + 3),
];
const [RED, GREEN, BLUE, WHITE, BLACK] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 255],
  [0, 0, 0],
];

const onEsp = {
  data: "esp.io11 screen.data",
  clock: "esp.io12 screen.clock",
  select: "esp.io10 screen.select",
  command: "esp.io7 screen.command",
  reset: "esp.io6 screen.reset",
  power: "esp.3v3 screen.power",
  ground: "esp.gnd-1 screen.ground",
};
const onUno = {
  data: "uno.d11 screen.data",
  clock: "uno.d13 screen.clock",
  select: "uno.d10 screen.select",
  command: "uno.d9 screen.command",
  reset: "uno.d8 screen.reset",
  power: "uno.5v screen.power",
  ground: "uno.gnd-1 screen.ground",
};
const esp = (wires: Record<string, string> = onEsp) =>
  b.twin({ pieces: { esp: b.esp, screen: b.colours }, wires: Object.values(wires), hex: colour });
const uno = (hex: string, wires: Record<string, string> = onUno) =>
  b.twin({ pieces: { uno: b.uno, screen: b.colours }, wires: Object.values(wires), hex: b.firmware(hex) });
const shown = (twin: Twin) => asColours(twin.frame().readings.screen);
const said = (twin: Twin) => twin.frame().problems.map((p) => p.text);

/** What the sketch draws, to the pixel. */
function isThePicture(now: Colours, ground: number[] | undefined) {
  expect(now).toMatchObject({ on: true, width: 240, height: 240 });
  for (const [x, y, wanted] of [
    [20, 30, RED],
    [27, 35, RED],
    [19, 30, ground],
    [20, 29, ground],
    [28, 35, ground],
    [27, 36, ground],
    [200, 210, GREEN],
    [209, 219, GREEN],
    [210, 219, ground],
    [0, 0, ground],
    [239, 239, ground],
  ] as const) {
    expect(at(now, x, y), `${x}, ${y}`).toEqual(wanted);
  }
}

describe("a sketch with Adafruit's library draws on a colour screen", { timeout: 60_000 }, () => {
  it("from an ESP32-S3", () => {
    const twin = esp();
    twin.runTo(1.5);
    expect(twin.frame().serial.text).toMatch(/drawn\r?\n$/);
    isThePicture(shown(twin), BLUE);
    expect(said(twin)).toEqual([]);
  });

  it("from an Uno, and goes dark when the sketch says so", () => {
    const twin = uno("colour");
    twin.runTo(2);
    expect(twin.frame().serial.text).toBe("drawn\r\n");
    isThePicture(shown(twin), BLUE);
    expect(said(twin)).toEqual([]);
    twin.give({ input: "serial", instance_id: "uno", text: "o" });
    twin.runTo(2.1);
    expect(shown(twin)).toMatchObject({ on: false, rgba: new Uint8ClampedArray() });
  });

  it("from an Uno whose sketch moves the wires itself", () => {
    const twin = uno("colour-by-hand");
    twin.runTo(2);
    expect(twin.frame().serial.text).toBe("drawn\r\n");
    // Nothing was painted under it, so there is what an empty memory gives.
    isThePicture(shown(twin), BLACK);
    expect(said(twin)).toEqual([]);
  });

  const without = (wires: Record<string, string>, name: string) =>
    Object.fromEntries(Object.entries(wires).filter(([pin]) => pin !== name));
  it.each([
    ["select", onEsp, { select: "esp.io9 screen.select" }, /SELECT never goes low.*names as CS/],
    ["command", onEsp, { command: "esp.3v3 screen.command" }, /never an order.*names as DC/],
    [
      "data and clock",
      onEsp,
      { data: onEsp.clock.replace("clock", "data"), clock: onEsp.data.replace("data", "clock") },
      /on other pins than those/,
    ],
    ["the Uno's clock", onUno, { clock: "uno.d7 screen.clock" }, /on other pins than those/],
  ])("with a wrong wire at %s it stays dark, and says which", (_, right, wrong, why) => {
    const wires = { ...right, ...wrong } as Record<string, string>;
    const twin = right === onUno ? uno("colour", wires) : esp(wires);
    twin.runTo(1.5);
    expect(shown(twin).on).toBe(false);
    expect(said(twin).join(" ")).toMatch(why);
  });

  it.each([
    ["no power", without(onUno, "power")],
    ["its reset held down", { ...onUno, reset: "uno.gnd-2 screen.reset" }],
    ["its light switched off", { ...onUno, backlight: "uno.gnd-2 screen.backlight" }],
  ])("with %s it stays dark", (_, wires) => {
    const twin = uno("colour", wires);
    twin.runTo(1.5);
    expect(shown(twin).on).toBe(false);
  });

  it("finds nothing wrong with a second screen while the sketch draws on the first", () => {
    const second = Object.values(onUno).map((wire) => wire.replace("screen.", "other."));
    const run = (select: string) => {
      const wires = [...Object.values(onUno), ...second.map((wire) => wire.replace("uno.d10", select))];
      const pieces = { uno: b.uno, screen: b.colours, other: b.colours };
      const twin = b.twin({ pieces, wires, hex: b.firmware("colour") });
      twin.runTo(1.5);
      return twin;
    };
    const apart = run("uno.d7");
    isThePicture(shown(apart), BLUE);
    expect(asColours(apart.frame().readings.other).on).toBe(false);
    expect(said(apart).join(" ")).not.toMatch(/never goes low|other pins/);
    isThePicture(asColours(run("uno.d10").frame().readings.other), BLUE);
  });

  it("needs no wire at its reset and its backlight", () => {
    const twin = uno("colour", without(onUno, "reset"));
    twin.runTo(1.5);
    isThePicture(shown(twin), BLUE);
  });
});

describe("what a chip sends over SPI", () => {
  const [ENABLE, MASTER, LOW_BIT_FIRST] = [0x40, 0x10, 0x20];
  const heard = (setup: number, ddrb: number) => {
    const chip = new Uno(b.setPins({ ddrb, spi: [setup, 0b1011_0000] }));
    const sent: unknown[] = [];
    chip.spi = { send: (bytes, wires) => sent.push([...bytes, wires.data, wires.clock]) };
    chip.runTo(0.001);
    return sent;
  };
  it("comes from the Uno as a wire carries it", () => {
    expect(heard(ENABLE | MASTER, 0b10_1000)).toEqual([[0b1011_0000, ["d11"], ["d13"]]]);
    expect(heard(ENABLE | MASTER | LOW_BIT_FIRST, 0b10_1000)).toEqual([[0b0000_1101, ["d11"], ["d13"]]]);
    expect(heard(ENABLE | MASTER, 0b10_0000)).toEqual([[0b1011_0000, [], ["d13"]]]);
    expect(heard(ENABLE, 0b10_1000)).toEqual([]);
  });
  it("comes from any pin of the ESP32-S3", () => {
    expect(named(2 ** 3 + 2 ** 35 + 2 ** 48)).toEqual(["io3", "io35", "io48"]);
  });
});

describe("the screen's own orders", () => {
  /** The screen without a chip. `say` sends an order and what belongs to it. */
  const start = (settings = {}) => {
    const made = bench({ ...b.colours, settings: { ...b.colours.settings, ...settings } });
    const { spi } = made.run;
    if (!spi) throw new Error("Not on SPI.");
    made.volts.select = 0;
    const say = (order: number, ...figures: number[]) => {
      made.volts.command = 0;
      spi.write(Uint8Array.of(order));
      made.volts.command = 5;
      spi.write(Uint8Array.from(figures));
    };
    say(0x11);
    say(0x3a, 0x55);
    say(0x21);
    say(0x29);
    const see = () => asColours(made.run.read());
    /** Where there is something else than black. */
    const lit = () => {
      const now = see();
      const found: string[] = [];
      for (let y = 0; y < now.height; y++)
        for (let x = 0; x < now.width; x++) if (at(now, x, y).some(Boolean)) found.push(`${x},${y}`);
      return found;
    };
    return { ...made, spi, say, see, lit };
  };
  const window = (from: number, to: number) => [from >> 8, from & 255, to >> 8, to & 255];
  const one = [0xff, 0xff];

  it("is dark until it is awake and switched on, and again after a reset", () => {
    const screen = start();
    expect(screen.see().on).toBe(true);
    screen.say(0x10);
    expect(screen.see().on).toBe(false);
    screen.say(0x11);
    expect(screen.see().on).toBe(true);
    screen.say(0x01);
    expect(screen.see().on).toBe(false);
  });

  it("keeps how the picture is turned after the order for a reset, and not after the reset pin", () => {
    const screen = start();
    const begin = () => {
      for (const order of [0x11, 0x21, 0x29]) screen.say(order);
    };
    screen.say(0x36, 0x40);
    screen.say(0x01);
    begin();
    screen.say(0x2c, ...one);
    expect(screen.lit()).toEqual(["239,0"]);

    screen.volts.reset = 0;
    screen.run.changed?.();
    expect(screen.see().on).toBe(false);
    begin();
    screen.volts.reset = 5;
    screen.run.changed?.();
    expect(screen.see().on).toBe(false);
    begin();
    // Three bytes for a colour again.
    screen.say(0x2c, 0, 0, 0xff);
    expect(at(screen.see(), 0, 0)).toEqual(BLUE);
  });

  it("fills a window from left to right and begins again at its end", () => {
    const screen = start();
    screen.say(0x2a, ...window(10, 11));
    screen.say(0x2b, ...window(5, 6));
    screen.say(0x2c, ...one, 0, 0, 0, 0, ...one);
    expect(screen.lit()).toEqual(["10,5", "11,6"]);
    screen.say(0x3c, 0, 0, ...one);
    expect(screen.lit()).toEqual(["11,5", "11,6"]);
  });

  it("turns the picture as the bits of 0x36 say", () => {
    for (const [bits, place] of [
      [0x00, "3,1"],
      [0x40, "236,1"],
      [0x20, "1,3"],
      [0x60, "238,3"],
    ] as const) {
      const screen = start();
      screen.say(0x36, bits);
      screen.say(0x2a, ...window(3, 3));
      screen.say(0x2b, ...window(1, 1));
      screen.say(0x2c, ...one);
      expect(screen.lit(), `0x${bits.toString(16)}`).toEqual([place]);
    }
    // From the bottom of its 320 lines, of which this glass shows the first 240.
    const screen = start();
    screen.say(0x36, 0xc0);
    screen.say(0x2a, ...window(3, 3));
    screen.say(0x2b, ...window(81, 81));
    screen.say(0x2c, ...one);
    expect(screen.lit()).toEqual(["236,238"]);
  });

  it("knows colours of 16 and of 18 bits, and red and blue the other way round", () => {
    const screen = start();
    screen.say(0x2c, 0xf8, 0x00, 0x07, 0xe0, 0x00, 0x1f, 0x84, 0x10);
    const first = () => [0, 1, 2, 3].map((x) => at(screen.see(), x, 0));
    expect(first()).toEqual([RED, GREEN, BLUE, [132, 130, 132]]);
    screen.say(0x36, 0x08);
    expect(first()).toEqual([BLUE, GREEN, RED, [132, 130, 132]]);
    screen.say(0x36, 0x00);
    screen.say(0x3a, 0x66);
    screen.say(0x2c, 0xfc, 0, 0, 0x80, 0x80, 0x80);
    expect(first().slice(0, 2)).toEqual([RED, [130, 130, 130]]);
    screen.say(0x3a, 0x53);
    expect(screen.problems).toEqual(["not_simulated"]);
  });

  it("shows opposite colours on IPS glass without 0x21, and on other glass with it", () => {
    const ips = start();
    expect(at(ips.see(), 0, 0)).toEqual(BLACK);
    ips.say(0x20);
    expect(at(ips.see(), 0, 0)).toEqual(WHITE);
    const other = start({ inverted_glass: { kind: "whole", value: 0 } });
    expect(at(other.see(), 0, 0)).toEqual(WHITE);
    other.say(0x20);
    expect(at(other.see(), 0, 0)).toEqual(BLACK);
  });

  it("rolls the lines between what stays at the top and at the bottom", () => {
    const screen = start();
    screen.say(0x2a, ...window(0, 0));
    screen.say(0x2b, ...window(12, 12));
    screen.say(0x2c, ...one);
    screen.say(0x33, 0, 10, 0, 100, 0, 210);
    screen.say(0x37, 0, 12);
    expect(screen.lit()).toEqual(["0,10"]);
    screen.say(0x37, 0, 13);
    expect(screen.lit()).toEqual(["0,109"]);
  });

  it("takes a bit when its clock rises, and begins a byte again when it was not chosen between", () => {
    const screen = start();
    const put = (pin: string, high: number | boolean) => {
      screen.volts[pin] = high ? 5 : 0;
      screen.run.changed?.();
    };
    /** The data only holds while the clock rises. */
    const bit = (value: number) => {
      put("clock", 0);
      put("data", value);
      put("clock", 1);
      put("data", !value);
    };
    put("command", 0);
    for (const value of [0, 0, 1]) bit(value);
    put("select", 1);
    for (const value of [1, 1, 1]) bit(value);
    put("select", 0);
    // 0x28, which switches it off.
    for (const value of [0, 0, 1, 0, 1, 0, 0, 0]) bit(value);
    expect(screen.see().on).toBe(false);

    // A reset in the middle of a byte, with the clock still going.
    for (const value of [0, 0, 1]) bit(value);
    put("reset", 0);
    bit(1);
    put("clock", 0);
    put("clock", 1);
    put("reset", 1);
    for (const value of [0, 0, 0, 1, 0, 0, 0, 1]) bit(value);
    for (const value of [0, 0, 1, 0, 1, 0, 0, 1]) bit(value);
    expect(screen.see().on).toBe(true);
  });

  it("takes back what it said of a wire as soon as an order arrives", () => {
    const made = bench(b.colours);
    made.volts.command = 0;
    made.run.spi?.missed("other_wires", 64);
    made.run.tick?.(0.01);
    made.run.spi?.missed("not_chosen", 64);
    made.run.tick?.(0.01);
    expect(made.problems).toEqual(["wrong_pin", "wrong_pin"]);
    expect(made.solved).toEqual([]);
    made.run.spi?.write(Uint8Array.of(0x11));
    made.run.tick?.(0.01);
    expect(made.problems).toHaveLength(2);
    expect(made.solved).toEqual(["wrong_pin"]);
  });

  it("says of each figure that it lacks it", () => {
    expect(bench({ ...b.colours, settings: {} }).problems).toEqual(Array(3).fill("unknown_value"));
  });
});
