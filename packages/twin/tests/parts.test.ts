import { beforeAll, describe, expect, it } from "vitest";
import { loadContact, MODELS, type Reading, type Twin } from "../src/index.ts";
import { figureAt } from "../src/parts/motors.ts";
import { readHex } from "../src/uno.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const reading = <K extends Reading["kind"]>(twin: Twin, id: string, kind: K) => {
  const found = twin.frame().readings[id];
  if (found?.kind !== kind) throw new Error(`${id} is not a ${kind}.`);
  return found as Extract<Reading, { kind: K }>;
};

describe("firmware files", () => {
  const good = b.setPins({ ddrb: 1 });
  it("a damaged file is refused, with the line", () => {
    expect(() => readHex(good.replace(":0A", ":0B").replace(/^:(..)(..)/, ":$1ff"))).toThrow(
      /line 1 has a bad checksum/,
    );
    expect(() => readHex("#include <Servo.h>")).toThrow(/line 1 is not in Intel HEX format/);
    expect(() => readHex(good.split("\n").slice(0, -1).join("\n"))).toThrow(/has no end/);
  });
  it("Windows line endings are fine", () => {
    expect(readHex(good.replaceAll("\n", "\r\n"))).toEqual(readHex(good));
  });
  it("one that is larger than the chip is refused", () => {
    expect(() => readHex(":0100000400FB\n:01800000007F\n:00000001FF")).toThrow(/bad checksum|32 KB/);
    expect(() => readHex(":01800000007F\n:00000001FF")).toThrow(/32 KB/);
  });
});

describe("servo", () => {
  const wires = ["uno.d9 servo.signal", "uno.5v servo.power", "uno.gnd-1 servo.ground"];
  const start = (servo = b.servo, more: string[] = wires) =>
    b.twin({
      pieces: { uno: b.uno, servo, button: b.button },
      wires: [...more, "uno.d2 button.a1", "button.b1 uno.gnd-1"],
      hex: b.armHex,
      run: { inputs: [{ at_seconds: 0.5, input: { input: "press", instance_id: "button" } }] },
    });

  it("goes to 0 and then 135 degrees, from the pulses alone", () => {
    const twin = start();
    twin.runTo(0.45);
    expect(reading(twin, "servo", "servo")).toMatchObject({ signal: "present", position: expect.closeTo(0, 0) });
    twin.runTo(1);
    const now = reading(twin, "servo", "servo");
    // Servo.write(135) is 544 + 135 / 180 × 1856 = 1936 µs.
    expect(Math.abs((now.pulse_seconds ?? 0) * 1e6 - 1936)).toBeLessThan(3);
    expect(Math.abs(now.position - 135)).toBeLessThan(0.3);
  });

  it("moves at the speed in its record: 600 degrees a second", () => {
    const twin = start();
    twin.runTo(0.55);
    const from = reading(twin, "servo", "servo").position;
    twin.runTo(0.65);
    expect(reading(twin, "servo", "servo").position - from).toBeCloseTo(60, 6);
  });

  const stays = (servo: typeof b.servo, more?: string[]) => {
    const twin = start(servo, more);
    twin.runTo(1);
    expect(reading(twin, "servo", "servo").position).toBe(0);
    return twin.frame();
  };
  it("stays where it is without power, ground, the right wire or enough voltage", () => {
    stays(b.servo, [wires[0], wires[2]] as string[]);
    stays(b.servo, [wires[0], wires[1]] as string[]);
    stays(b.servo, ["uno.d10 servo.signal", wires[1], wires[2]] as string[]);
    const hungry = b.servo.pins.map((p) => (p.id === "power" ? { ...p, volts: b.is(6, "V", 5.5, 7) } : p));
    stays({ ...b.servo, pins: hungry });
  });
  it("stays where it is, and says why, when a figure is not known", () => {
    const text = stays({ ...b.servo, actuator: b.servoActuator({ free_speed: b.nobodyKnows }) });
    expect(text.problems).toMatchObject([
      { kind: "unknown_value", text: expect.stringContaining("gives no speed for a supply of 5 V") },
    ]);
    const vague = b.servo.pins.map((p) => (p.id === "signal" ? { ...p, volts: b.is(5, "V") } : p));
    expect(stays({ ...b.servo, pins: vague }).problems[0]?.text).toContain("does not say from which voltage");
  });
  it("takes its speed from the maker's figures, and never from beyond them", () => {
    const rating = (volts: number, speed: number) => ({
      volts: b.is(volts, "V"),
      free_speed: b.is(speed, "deg/s"),
      stall_strength: b.nobodyKnows,
      free_amps: b.nobodyKnows,
      stall_amps: b.nobodyKnows,
      idle_amps: b.nobodyKnows,
    });
    const both = [rating(6, 600), rating(4.8, 500)];
    expect(figureAt(both, "free_speed", 4.8)).toBe(500);
    expect(figureAt(both, "free_speed", 5.4)).toBeCloseTo(550, 9);
    expect(figureAt([rating(4.8, 500)], "free_speed", 5)).toBe(500);
    expect(figureAt(both, "free_speed", 7)).toBeUndefined();
    expect(figureAt([], "free_speed", 5)).toBeUndefined();
  });
});

describe("dial and light", () => {
  const pieces = { uno: b.uno, dial: b.dial, light: b.light, r: b.resistor(220) };
  const wires = [
    "uno.gnd-1 dial.end_1",
    "uno.5v dial.end_2",
    "dial.wiper uno.a0",
    "uno.d6 r.a",
    "r.b light.plus",
    "light.minus uno.gnd-1",
  ];
  it.each([
    [0, 0],
    [0.25, 256],
    [0.5, 512],
    [1, 1023],
  ])("a dial at %d reads %d, and dims the light to match", (share, expected) => {
    const twin = b.twin({
      pieces,
      wires,
      hex: b.firmware("dial"),
      run: { inputs: [{ at_seconds: 0, input: { input: "dial", instance_id: "dial", share } }] },
    });
    twin.runTo(0.6);
    const read = Number(twin.frame().serial.text.trim().split("\n").at(-2));
    expect(Math.abs(read - expected)).toBeLessThanOrEqual(1);
    // 0 and 255 are always off and on.
    const level = Math.floor(read / 4);
    const high = level === 255 ? 1 : level / 256;
    expect(reading(twin, "light", "light").average_amps).toBeCloseTo((high * 3) / 220, 3);
    expect(reading(twin, "dial", "dial")).toMatchObject({ share, volts: expect.closeTo(5 * share, 3) });
    expect(twin.frame().problems).toEqual([]);
  });
});

it("a dial that a person takes hold of is no longer turned by the run's script", () => {
  const twin = b.twin({
    pieces: { uno: b.uno, dial: b.dial },
    wires: ["dial.wiper uno.a0", "uno.5v dial.end_2", "uno.gnd-1 dial.end_1"],
    hex: b.firmware("dial"),
    run: { inputs: [{ at_seconds: 0.2, input: { input: "dial", instance_id: "dial", share: 1 } }] },
  });
  twin.give({ input: "dial", instance_id: "dial", share: 0.25 });
  twin.runTo(0.4);
  expect(twin.frame().readings.dial).toMatchObject({ share: 0.25 });
});

describe("endless knob", () => {
  const wires = [
    "uno.d2 knob.a",
    "uno.d3 knob.b",
    "uno.d4 knob.press_1",
    "knob.common uno.gnd-1",
    "knob.press_2 uno.gnd-1",
  ];
  const start = (knob = b.endlessKnob) =>
    b.twin({ pieces: { uno: b.uno, knob }, wires, hex: b.firmware("knob"), run: { seconds: 20 } });
  const said = (twin: ReturnType<typeof start>) => twin.frame().serial.text.trim().split(/\r?\n/);
  const turn = (twin: ReturnType<typeof start>, share: number, until: number) => {
    twin.give({ input: "dial", instance_id: "knob", share });
    twin.runTo(until);
  };

  it("is counted click by click by a program, up clockwise and down again", () => {
    const twin = start();
    twin.runTo(0.1);
    turn(twin, 5 / 24, 0.5);
    expect(said(twin)).toEqual(["ready", "1", "2", "3", "4", "5"]);
    expect(reading(twin, "knob", "endless_knob")).toEqual({ kind: "endless_knob", turns: 5 / 24, pressed: false });
    turn(twin, 3 / 24, 0.8);
    expect(said(twin).slice(6)).toEqual(["4", "3"]);
    turn(twin, 1, 2);
    expect(said(twin).at(-1)).toBe("24");
    expect(twin.frame().problems).toEqual([]);
  });

  it("takes a second for a whole turn", () => {
    const twin = start();
    turn(twin, 1, 0.5);
    expect(reading(twin, "knob", "endless_knob").turns).toBeCloseTo(0.5, 1);
    twin.runTo(0.95);
    expect(reading(twin, "knob", "endless_knob").turns).toBeLessThan(1);
    twin.runTo(1.01);
    expect(reading(twin, "knob", "endless_knob").turns).toBe(1);
  });

  it("falls into the nearest click, with both contacts open", () => {
    const twin = start();
    twin.runTo(0.1);
    turn(twin, 2.4 / 24, 0.5);
    expect(reading(twin, "knob", "endless_knob").turns).toBeCloseTo(2 / 24, 9);
    expect(said(twin)).toEqual(["ready", "1", "2"]);
  });

  it("is pressed on its own, also while it turns", () => {
    const twin = start();
    twin.runTo(0.1);
    twin.give({ input: "press", instance_id: "knob" });
    twin.runTo(0.2);
    expect(said(twin)).toEqual(["ready", "pressed"]);
    turn(twin, 1 / 24, 0.4);
    expect(reading(twin, "knob", "endless_knob").pressed).toBe(true);
    twin.give({ input: "let_go", instance_id: "knob" });
    twin.runTo(0.5);
    expect(said(twin)).toEqual(["ready", "pressed", "1", "let go"]);
  });

  it("does not turn when its record does not say how often it closes, and says so", () => {
    const { clicks_per_turn } = b.endlessKnob.settings;
    const twin = start({ ...b.endlessKnob, settings: { ...(clicks_per_turn && { clicks_per_turn }) } });
    twin.runTo(0.1);
    turn(twin, 1, 0.5);
    expect(said(twin)).toEqual(["ready"]);
    expect(twin.frame().problems).toMatchObject([{ kind: "unknown_value", text: expect.stringMatching(/one turn/) }]);
  });

  it("stops anywhere when it has no clicks", () => {
    const pulses = { pulses_per_turn: { kind: "whole" as const, value: 24 } };
    for (const settings of [pulses, { ...pulses, clicks_per_turn: { kind: "whole" as const, value: 0 } }]) {
      const twin = start({ ...b.endlessKnob, settings });
      turn(twin, 0.5 / 24, 0.4);
      expect(reading(twin, "knob", "endless_knob").turns).toBeCloseTo(0.5 / 24, 9);
      expect(twin.frame().limits.join(" ").includes("stop anywhere")).toBe(!("clicks_per_turn" in settings));
    }
  });
});

describe("motor behind a driver", () => {
  const pieces = { uno: b.uno, driver: b.driver, motor: b.motor, battery: b.battery };
  const wires = [
    "uno.d7 driver.in_1",
    "uno.d8 driver.in_2",
    "uno.d6 driver.enable",
    "uno.5v driver.power",
    "uno.gnd-1 driver.ground",
    "battery.minus uno.gnd-2",
    "battery.plus driver.motor_power",
    "driver.out_1 motor.a",
    "driver.out_2 motor.b",
  ];
  const start = (more: Partial<typeof pieces> = {}) => {
    const twin = b.twin({ pieces: { ...pieces, ...more }, wires, hex: b.firmware("motor") });
    twin.runTo(0.1);
    return twin;
  };
  const say = (twin: Twin, text: string, seconds = 1.5) => {
    twin.give({ input: "serial", instance_id: "uno", text });
    twin.runTo(twin.seconds + seconds);
    return reading(twin, "motor", "motor");
  };

  // Its winding is 12 V / 1 A = 12 ohm. With nothing to move it takes 0.1 A, so of the 12 V it makes 10.8 V
  // itself at 1200 degrees a second: 0.009 V for each. The driver leaves 10 V, so it turns at (10 - 1.2) / 0.009.
  const steady = (share: number) => (10 - 1.2 / share) / 0.009;
  it("full speed forward and backward is what 10 V leaves after its own friction", () => {
    const twin = start();
    expect(twin.frame().serial.text).toBe("ready\r\n");
    expect(say(twin, "f255\n")).toMatchObject({
      speed: expect.closeTo(steady(1), 1),
      amps: expect.closeTo(0.1, 5),
      volts: expect.closeTo(10, 6),
    });
    expect(say(twin, "b255\n")).toMatchObject({ speed: expect.closeTo(-steady(1), 1) });
    expect(twin.frame().problems).toEqual([]);
  });
  // avr8js keeps the pin high for n of 256 counts. The datasheet says n + 1. The README names this.
  it("analogWrite(127) leaves it less push, and the same friction", () => {
    const now = say(start(), "f127\n");
    expect(Math.abs((now.speed ?? 0) - steady(127 / 256))).toBeLessThan(15);
  });
  it("covers the right distance, however the voltage is chopped", () => {
    const twin = start();
    const before = say(twin, "f63\n").position;
    twin.runTo(twin.seconds + 4);
    expect((reading(twin, "motor", "motor").position - before) / 4).toBeCloseTo(steady(63 / 256), -1);
  });
  it("stops when both inputs are the same", () => {
    const twin = start();
    say(twin, "f255\n");
    expect(say(twin, "s255\n")).toMatchObject({ speed: 0 });
    expect(reading(twin, "driver", "driver").output).toBe("stopped");
  });
  it("a driver of unknown voltage drop leaves the motor still, and says so", () => {
    const twin = start({ driver: { ...b.driver, settings: {} } });
    expect(say(twin, "f255\n").position).toBe(0);
    expect(twin.frame().problems.map((p) => p.kind)).toContain("unknown_value");
  });
});

describe("screens", () => {
  const wire = (id: string) => [
    `uno.a4 ${id}.data`,
    `uno.a5 ${id}.clock`,
    `uno.5v ${id}.power`,
    `uno.gnd-1 ${id}.ground`,
  ];
  const start = (more: Partial<b.Plan> = {}) => {
    const twin = b.twin({
      pieces: { uno: b.uno, letters: b.letters, pixels: b.pixels },
      wires: [...wire("letters"), ...wire("pixels")],
      hex: b.firmware("screens"),
      ...more,
    });
    twin.runTo(0.5);
    return twin;
  };

  it("show what the sketch writes and draws", () => {
    const twin = start();
    const frame = twin.frame();
    expect(frame.serial.text).toBe("found 39\r\nfound 60\r\ndone\r\n");
    expect(frame.problems).toEqual([]);
    expect(reading(twin, "letters", "characters")).toMatchObject({
      on: true,
      backlight: true,
      rows: ["Desk arm        ", "135 degrees     "],
    });
    const { bits, on } = reading(twin, "pixels", "pixels");
    expect(on).toBe(true);
    for (let y = 0; y < 64; y++) {
      const row = [...bits.subarray(y * 16, y * 16 + 16)];
      const full = y === 0 || y === 63;
      expect(row, `row ${y}`).toEqual(full ? Array(16).fill(0xff) : [0x80, ...Array(14).fill(0), 0x01]);
    }
  });

  it.each([
    [
      "swapped wires",
      { wires: [...wire("pixels"), "uno.a5 letters.data", "uno.a4 letters.clock", ...wire("letters").slice(2)] },
    ],
    ["no ground", { wires: [...wire("pixels"), ...wire("letters").slice(0, 3)] }],
    ["no data wire", { wires: [...wire("pixels"), ...wire("letters").slice(1)] }],
    ["no clock wire", { wires: [...wire("pixels"), ...wire("letters").filter((w) => !w.includes("clock"))] }],
    [
      "another address",
      {
        pieces: {
          uno: b.uno,
          pixels: b.pixels,
          letters: {
            ...b.letters,
            settings: { ...b.letters.settings, address: { kind: "whole" as const, value: 0x3f } },
          },
        },
      },
    ],
  ])("%s: the screen does not answer, and stays empty", (_, more) => {
    const twin = start(more);
    expect(twin.frame().serial.text).not.toContain("found 39");
    expect(reading(twin, "letters", "characters").rows).toEqual([" ".repeat(16), " ".repeat(16)]);
    expect(reading(twin, "pixels", "pixels").on).toBe(true);
  });
});

it("every model says how it gets its currents and what it leaves out", () => {
  for (const model of MODELS.values()) {
    expect(model.currents.length, model.name).toBeGreaterThan(20);
    expect(model.leavesOut.length, model.name).toBeGreaterThan(0);
  }
});
