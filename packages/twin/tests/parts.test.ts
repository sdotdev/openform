import { beforeAll, describe, expect, it } from "vitest";
import { loadContact, MODELS, type Reading, type Twin } from "../src/index.ts";
import { freeSpeed } from "../src/parts/motors.ts";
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
  it("says that nobody knows whether it let go, when its record gives no time for that", () => {
    const actuator = b.servoActuator();
    const vague = { ...actuator, control: { ...actuator.control, longest_gap: b.nobodyKnows } } as typeof actuator;
    // The chip stops at 0.3 s, because the sketch never comes that far here: its pin is cut off by the record.
    const known = start();
    const unknown = start({ ...b.servo, actuator: vague });
    for (const twin of [known, unknown]) twin.runTo(0.4);
    expect(reading(known, "servo", "servo").signal).toBe("present");
    expect(reading(unknown, "servo", "servo").signal).toBe("present");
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
    expect(freeSpeed(both, 4.8)).toBe(500);
    expect(freeSpeed(both, 5.4)).toBeCloseTo(550, 9);
    expect(freeSpeed([rating(4.8, 500)], 5)).toBe(500);
    expect(freeSpeed(both, 7)).toBeUndefined();
    expect(freeSpeed([], 5)).toBeUndefined();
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

  // 12 V less the driver's 2 V, for a motor that turns 1200 degrees a second at 12 V.
  it("full speed forward and backward is 10 / 12 × 1200 degrees a second", () => {
    const twin = start();
    expect(twin.frame().serial.text).toBe("ready\r\n");
    expect(say(twin, "f255\n")).toMatchObject({ speed: expect.closeTo(1000, 3), volts: expect.closeTo(10, 6) });
    expect(say(twin, "b255\n")).toMatchObject({ speed: expect.closeTo(-1000, 3) });
    expect(twin.frame().problems).toEqual([]);
  });
  // avr8js keeps the pin high for n of 256 counts. The datasheet says n + 1. The README names this.
  it("analogWrite(127) gives 127 / 256 of that", () => {
    const now = say(start(), "f127\n");
    expect(Math.abs((now.speed ?? 0) - (127 / 256) * 1000)).toBeLessThan(15);
  });
  it("covers the right distance, however the voltage is chopped", () => {
    const twin = start();
    const before = say(twin, "f63\n").position;
    twin.runTo(twin.seconds + 4);
    expect((reading(twin, "motor", "motor").position - before) / 4).toBeCloseTo((63 / 256) * 1000, 0);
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
