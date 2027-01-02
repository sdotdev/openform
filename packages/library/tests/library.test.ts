import { describe, expect, it } from "vitest";
import {
  entryOf,
  find,
  KINDS,
  known,
  LIBRARY,
  listForAgents,
  nameFor,
  recordOf,
  sourcesOf,
  wrongChoice,
} from "../src/index.ts";

const entry = (id: string) => {
  const found = known(id);
  if (!found) throw new Error(`There is no ${id}.`);
  return found;
};
const ids = (text: string) => find(text).map((k) => k.id);

describe("the library", () => {
  it("has ids and pins that are each used once", () => {
    const all = LIBRARY.map((k) => k.id);
    expect(new Set(all).size).toBe(all.length);
    for (const { figures } of LIBRARY) {
      const pins = figures.pins.map((p) => p.id);
      expect(new Set(pins).size).toBe(pins.length);
      const named = [...figures.joined_pins.flat(), ...figures.shared_limits.flatMap((l) => l.pins)];
      for (const id of named) expect(pins).toContain(id);
    }
  });

  it("gives a source and a day for every figure, or the reason why there is none", () => {
    const look = (value: unknown, path: string): void => {
      if (value === null || typeof value !== "object") return;
      const one = value as { state?: string; reason?: string; evidence?: { source?: string; date?: string } };
      if (one.state === "unknown") {
        expect(one.reason, path).toMatch(/\.$/);
        return;
      }
      if (one.state === "known") {
        expect(one.evidence?.source, path).toBeTruthy();
        expect(one.evidence?.date, path).toMatch(/^2026-/);
        return;
      }
      for (const [key, next] of Object.entries(value)) look(next, `${path}.${key}`);
    };
    for (const k of LIBRARY) look(recordOf(k, "one", k.name), k.id);
  });

  it("names every document with an address, and says which are openform's own estimates", () => {
    for (const k of LIBRARY) {
      const all = sourcesOf(k);
      expect(all.length, k.id).toBeGreaterThan(0);
      for (const { source } of all) expect(source).toMatch(/https:\/\//);
      expect(new Set(all.map((s) => s.source)).size).toBe(all.length);
    }
    const uno = sourcesOf(entry("arduino-uno-r3")).find((s) => s.source.startsWith("KiCad"));
    expect(uno?.licence).toMatch(/CC-BY-SA/);
  });

  it("finds a part by any words, in any order", () => {
    expect(ids("arduino")).toEqual(["arduino-uno-r3", "arduino-nano", "arduino-mega-2560"]);
    expect(ids("I2C screen")).toEqual(["oled-128x64", "oled-128x64-242", "lcd-16x2-i2c"]);
    expect(ids("  ")).toHaveLength(LIBRARY.length);
    expect(ids("flux capacitor")).toEqual([]);
    for (const k of LIBRARY) expect(KINDS[k.kind]).toBeTruthy();
  });

  it("puts a chosen figure into the record, and the usual one when none is chosen", () => {
    const resistance = (chosen?: Record<string, number>) => {
      const setting = recordOf(entry("resistor"), "r", "R1", 1, chosen).settings.resistance;
      return setting?.kind === "measured" && setting.value.state === "known" ? setting.value.number : undefined;
    };
    expect(resistance()).toBe(220);
    expect(resistance({ resistance: 4700 })).toBe(4700);
    expect(wrongChoice(entry("resistor"), { resistance: 0 })).toBe("Resistance must be between 1 and 22100000 Ω.");
    expect(wrongChoice(entry("resistor"), { resistance: Number.NaN })).toMatch(/must be between/);
    expect(wrongChoice(entry("led-red-5mm"), { volts: 2 })).toBe(
      'Red LED has no figure called "volts" to choose. It has none.',
    );
    expect(() => recordOf(entry("resistor"), "r", "R1", 1, { ohms: 5 })).toThrow('It has "resistance".');
  });

  it("names a part by its chosen figure", () => {
    const names = [undefined, 4700, 1_000_000].map((n) => nameFor(entry("resistor"), n ? { resistance: n } : {}));
    expect(names).toEqual(["Resistor 220 Ω", "Resistor 4.7 kΩ", "Resistor 1 MΩ"]);
    expect(nameFor(entry("push-button"))).toBe("Push button");
  });

  it("tells an agent the id and the pins of each in one short line", () => {
    const lines = listForAgents().split("\n");
    expect(lines).toHaveLength(LIBRARY.filter((k) => k.kind !== "hardware").length + 1);
    expect(lines[0]).toMatch(
      /^- arduino-uno-r3: Arduino Uno .* Pins: 3v3, 5v, a0 to a5, d0 to d13, gnd-1 to gnd-3, vin\./,
    );
    expect(lines[3]).toContain("io0 to io21, io38 to io48");
    expect(lines.join("\n")).toContain('Choose "resistance" in Ω, or it is 220.');
    expect(listForAgents().length).toBeLessThan(17_500);
  });

  it("gives a new record each time, so that a change to one does not reach the library", () => {
    const one = recordOf(entry("push-button"), "a", "A");
    one.pins.length = 0;
    one.settings.x = { kind: "yes", value: true };
    expect(recordOf(entry("push-button"), "b", "B").pins).toHaveLength(4);
    expect(entry("push-button").figures.settings).toEqual({});
  });

  it("has the pins where the makers' drawings have them", () => {
    const place = (id: string, pin: string) => {
      const found = entry(id).figures.pins.find((p) => p.id === pin)?.place;
      return found?.state === "known" ? found.at_mm.slice(0, 2) : undefined;
    };
    // From the end with the cables, which lies left of the digital side at the top.
    const uno = (pin: string) => place("arduino-uno-r3", pin);
    expect([uno("d0"), uno("d7"), uno("d8"), uno("d13")]).toEqual([
      [63.5, 50.8],
      [45.72, 50.8],
      [41.66, 50.8],
      [28.96, 50.8],
    ]);
    expect([uno("5v"), uno("a0"), uno("a5")]).toEqual([
      [38.1, 2.54],
      [50.8, 2.54],
      [63.5, 2.54],
    ]);
    // With the cables towards you: 3V3 is far left, TX far right, and 5V near left.
    const esp = (pin: string) => place("esp32-s3-devkitc-1", pin);
    expect([esp("3v3-1"), esp("io43"), esp("5v"), esp("io19")]).toEqual([
      [1.27, 61.34],
      [24.13, 58.8],
      [1.27, 10.54],
      [24.13, 13.08],
    ]);
  });

  it("knows its own parts again, also under another name", () => {
    for (const one of LIBRARY) expect(entryOf(recordOf(one, "x", "Mine", 7))?.id).toBe(one.id);
    const servo = recordOf(entry("servo-sg90"), "x", "Mine");
    expect(entryOf({ ...servo, pins: servo.pins.slice(1) })).toBeUndefined();
  });

  // The app sees by the code whether a part was changed. Sizes that can be changed beside the code would need a look too.
  it("has no sizes to change beside the code of a shape", () => {
    for (const { shape } of LIBRARY) expect(shape).not.toMatch(/\bsizes\b\s*=/);
  });

  it("joins only what is one inside the part", () => {
    expect(entry("push-button").figures.joined_pins).toEqual([
      ["a1", "a2"],
      ["b1", "b2"],
    ]);
    expect(entry("key-switch-mx").figures.joined_pins).toEqual([]);
  });

  it("leaves out the pins that the memory of the ESP32-S3 board uses", () => {
    const pins = entry("esp32-s3-devkitc-1").figures.pins.map((p) => p.id);
    for (const id of ["io35", "io36", "io37"]) expect(pins).not.toContain(id);
    expect(pins.filter((id) => id.startsWith("io"))).toHaveLength(33);
  });
});
