// Circuits that are wrong, or partly unknown, and must never look fine.
import type { Quantity } from "@openform/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { loadContact, type Twin } from "../src/index.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const idle = b.setPins({});
const run = (what: b.Plan, seconds = 0.2) => {
  const twin = b.twin(what);
  twin.runTo(seconds);
  return twin;
};
const problems = (twin: Twin) => twin.frame().problems.map((p) => [p.kind, p.text]);
const kinds = (twin: Twin) => twin.frame().problems.map((p) => p.kind);
const batteryOf = (volts: Quantity, amps: Quantity = b.is(5, "A")) => ({
  ...b.battery,
  pins: b.battery.pins.map((p) => (p.id === "plus" ? { ...p, volts, max_amps: amps } : p)),
});
const press = (at_seconds: number) => ({ at_seconds, input: { input: "press" as const, instance_id: "button" } });
const letGo = (at_seconds: number) => ({ at_seconds, input: { input: "let_go" as const, instance_id: "button" } });

describe("too high a voltage that arrives through a part", () => {
  const ground = "battery.minus uno.gnd-1";
  it("through a button, only while it is pressed", () => {
    const twin = b.twin({
      pieces: { uno: b.uno, battery: b.battery, button: b.button },
      wires: [ground, "battery.plus button.a1", "button.b1 uno.d2"],
      hex: idle,
      run: { inputs: [press(0.02), letGo(0.04)] },
    });
    twin.runTo(0.01);
    expect(kinds(twin)).not.toContain("wrong_voltage");
    const wrong = () => twin.frame().problems.find((p) => p.kind === "wrong_voltage");
    twin.runTo(0.03);
    expect(wrong()).toMatchObject({
      now: true,
      text: "battery PLUS gives 12 V, which reaches uno D2. That takes 5.5 V at most, and this can break it.",
      pins: [
        { instance_id: "battery", pin_id: "plus" },
        { instance_id: "uno", pin_id: "d2" },
      ],
    });
    twin.runTo(0.05);
    expect(wrong()?.now).toBe(false);
  });
  it("through a resistor", () => {
    const pieces = { uno: b.uno, battery: b.battery, r: b.resistor(100) };
    const twin = run({ pieces, wires: [ground, "battery.plus r.a", "r.b uno.d2"], hex: idle });
    expect(kinds(twin)).toContain("wrong_voltage");
  });
  it("from a dial, once it is turned far enough", () => {
    const twin = run({
      pieces: { uno: b.uno, battery: b.battery, dial: b.dial },
      wires: [ground, "dial.end_1 uno.gnd-1", "dial.end_2 battery.plus", "dial.wiper uno.a0"],
      hex: b.firmware("dial"),
    });
    twin.give({ input: "dial", instance_id: "dial", share: 0.4 });
    expect(problems(twin)).toEqual([]);
    twin.give({ input: "dial", instance_id: "dial", share: 0.5 });
    expect(problems(twin)).toEqual([["wrong_voltage", expect.stringContaining("6 V of it reaches uno A0")]]);
  });
  it("into a part", () => {
    const pins = b.servo.pins.map((p) => (p.id === "signal" ? { ...p, volts: b.is(3.3, "V", 2, 3.6) } : p));
    const twin = run({
      pieces: { uno: b.uno, servo: { ...b.servo, pins }, r: b.resistor(1000) },
      wires: ["uno.d9 r.a", "r.b servo.signal", "uno.5v servo.power", "uno.gnd-1 servo.ground"],
      hex: b.setPins({ ddrb: 2, portb: 2 }),
    });
    expect(problems(twin)).toEqual([["wrong_voltage", expect.stringContaining("which reaches servo SIGNAL")]]);
  });
});

describe("a circuit without a board", () => {
  const loop = ["battery.plus r.a", "r.b light.plus", "light.minus battery.minus"];
  const pieces = { battery: b.battery, r: b.resistor(1000), light: b.light };
  it("works from its own ground", () => {
    const twin = run({ pieces, wires: loop });
    expect(twin.frame().readings.light).toMatchObject({ lit: "yes", amps: expect.closeTo(0.01, 6) });
    expect(problems(twin)).toEqual([]);
  });
  it("works beside a board that it does not touch", () => {
    const twin = run({ pieces: { ...pieces, uno: b.uno }, wires: loop, hex: idle });
    expect(twin.frame().readings.light).toMatchObject({ lit: "yes", amps: expect.closeTo(0.01, 6) });
    expect(problems(twin)).toEqual([]);
  });
  it("needs the shared ground as soon as it does touch the board", () => {
    const twin = run({ pieces: { ...pieces, uno: b.uno }, wires: [...loop, "uno.d2 r.a"], hex: idle });
    expect(kinds(twin)).toContain("missing_ground");
  });
  it("adds up two batteries in a row", () => {
    const twin = run({
      pieces: { ...pieces, second: b.battery, r: b.resistor(2200) },
      wires: ["battery.plus second.minus", "second.plus r.a", "r.b light.plus", "light.minus battery.minus"],
    });
    expect(twin.frame().readings.light).toMatchObject({ amps: expect.closeTo(0.01, 6) });
    expect(problems(twin)).toEqual([]);
  });
  it("says that a voltage below ground is not simulated", () => {
    const twin = run({ pieces: { ...pieces, uno: b.uno }, wires: [...loop, "battery.plus uno.gnd-1"], hex: idle });
    expect(kinds(twin)).toEqual(["not_simulated"]);
  });
  it("says that a supply without a ground pin is not simulated", () => {
    const alone = { ...b.battery, pins: b.battery.pins.slice(0, 1) };
    expect(problems(run({ pieces: { ...pieces, battery: alone }, wires: loop.slice(0, 2) }))).toEqual([
      ["unknown_value", expect.stringContaining("battery has no ground pin")],
    ]);
  });
});

describe("a figure that nobody knows", () => {
  const pieces = { battery: batteryOf(b.nobodyKnows), r: b.resistor(1000), light: b.light };
  it("does not make a light on an unknown supply look off", () => {
    const wires = ["battery.plus r.a", "r.b light.plus", "light.minus battery.minus"];
    const twin = run({ pieces, wires });
    const { light, r } = twin.frame().readings;
    expect(light).toEqual({ kind: "light", lit: "unknown" });
    expect(r).toEqual({ kind: "resistor" });
    expect(problems(twin)).toEqual([["unknown_value", expect.stringContaining("The voltage that battery PLUS gives")]]);
  });
  it("is named when it is what a supply can give", () => {
    const wires = ["battery.plus r.a", "r.b battery.minus"];
    const twin = run({ pieces: { battery: batteryOf(b.is(12, "V"), b.nobodyKnows), r: b.resistor(1000) }, wires });
    expect(twin.frame().limits).toContain("How much current battery PLUS can give is not known.");
  });
  it("does not hide that nothing limits a current", () => {
    const pins = b.uno.pins.map((p) => ({ ...p, max_amps: b.nobodyKnows }));
    const { max_current: _, ...settings } = b.light.settings;
    const twin = run({
      pieces: { uno: { ...b.uno, pins }, light: { ...b.light, settings } },
      wires: ["uno.d8 light.plus", "light.minus uno.gnd-1"],
      hex: b.setPins({ ddrb: 1, portb: 1 }),
    });
    expect(kinds(twin)).toEqual(["too_much_current", "too_much_current"]);
  });
});

describe("a plain motor", () => {
  const { actuator, ...plain } = b.motor;
  if (!actuator) throw new Error("The motor of the tests has no actuator.");
  const ratings = actuator.ratings.map((rating) => ({ ...rating, volts: b.is(5, "V") }));
  const pieces = { uno: b.uno, motor: { ...plain, actuator: { ...actuator, ratings } } };
  const weak = "motor can take 1 A from uno 5V at worst, and it gives 400 mA";
  it("on the 5 V pin is too much for it, also through a button", () => {
    const straight = run({ pieces, wires: ["uno.5v motor.a", "motor.b uno.gnd-1"], hex: idle });
    expect(problems(straight)).toEqual([["too_much_current", expect.stringContaining(weak)]]);
    const wires = ["uno.5v button.a1", "button.b1 motor.a", "motor.b uno.gnd-1"];
    const button = run({ pieces: { ...pieces, button: b.button }, wires, hex: idle });
    expect(problems(button)).toEqual([["too_much_current", expect.stringContaining(weak)]]);
  });
  it("on an output pin, through a button", () => {
    const wires = ["uno.d9 button.a1", "button.b1 motor.a", "motor.b uno.gnd-1"];
    const twin = run({ pieces: { ...pieces, button: b.button }, wires, hex: idle });
    expect(problems(twin)).toContainEqual(["too_much_current", expect.stringContaining("uno D9 gives 20 mA at most")]);
  });
  it("behind a resistor is not known, and does not turn", () => {
    const wires = ["uno.d9 r.a", "r.b motor.a", "motor.b uno.gnd-1"];
    const twin = run({ pieces: { ...pieces, r: b.resistor(100) }, wires, hex: b.setPins({ ddrb: 2, portb: 2 }) });
    expect(problems(twin)).toEqual([["not_simulated", expect.stringContaining("The current of motor goes through")]]);
    expect(twin.frame().readings.motor).toEqual({ kind: "motor", position: 0 });
  });
  it("turns on a strong battery, and not on one far above its figures", () => {
    const wires = ["battery.plus motor.a", "motor.b battery.minus"];
    const on = (volts: number) => run({ pieces: { battery: batteryOf(b.is(volts, "V")), motor: b.motor }, wires });
    expect(on(12).frame().readings.motor).toMatchObject({ speed: expect.closeTo(1200, 3) });
    expect(on(6).frame().readings.motor).toMatchObject({ speed: expect.closeTo(600, 3) });
    const high = on(48);
    expect(problems(high)).toEqual([
      ["wrong_voltage", expect.stringContaining("motor gets 48 V, and its record has figures up to 12 V only")],
    ]);
    expect(high.frame().readings.motor).toEqual({ kind: "motor", position: 0 });
  });
});

it("the 5 V pin feeds its circuit and its servo together", () => {
  // The servo takes 0.3 A when it is stuck, and the pin gives 0.4 A.
  const on = (ohms: number) =>
    problems(
      run({
        pieces: { uno: b.uno, servo: b.servo, r: b.resistor(ohms) },
        wires: ["uno.d9 servo.signal", "uno.5v servo.power", "uno.gnd-1 servo.ground", "uno.5v r.a", "r.b uno.gnd-1"],
        hex: b.setPins({ ddrb: 2 }),
      }),
    );
  expect(on(100)).toEqual([]);
  expect(on(25)).toEqual([
    [
      "too_much_current",
      expect.stringContaining("with 200 mA, and servo can take 300 mA more at worst. It can give 400 mA"),
    ],
  ]);
});

describe("a pin that the sketch measures", () => {
  it("with nothing wired to it is reported", () => {
    const twin = run({ pieces: { uno: b.uno }, hex: b.firmware("dial") });
    expect(problems(twin)).toEqual([["floating", expect.stringContaining("The sketch measures uno A0")]]);
  });
  it("on an unknown voltage is reported", () => {
    const pieces = { uno: b.uno, battery: batteryOf(b.nobodyKnows) };
    const twin = run({ pieces, wires: ["battery.minus uno.gnd-1", "battery.plus uno.a0"], hex: b.firmware("dial") });
    expect(problems(twin)).toContainEqual(["unknown_value", expect.stringContaining("The sketch measures uno A0")]);
  });
});

describe("a record that cannot be", () => {
  const start = (value: Quantity) => () =>
    run({
      pieces: { uno: b.uno, r: { ...b.resistor(1), settings: { resistance: { kind: "measured", value } } } },
      hex: idle,
    });
  it("is refused, and names the piece", () => {
    expect(start(b.is(220, "mm"))).toThrow("The resistance of r is given in mm, and it must be in ohm.");
    expect(start(b.is(-5, "ohm"))).toThrow("The resistance of r is -5 ohm, which cannot be.");
    expect(start(b.is(0, "ohm"))).not.toThrow();
  });
  it("an empty hex file", () => {
    expect(() => run({ pieces: { uno: b.uno }, hex: b.rawHex([]) })).toThrow("The firmware is empty.");
  });
});
