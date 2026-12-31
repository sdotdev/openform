import { example } from "@openform/contracts/example";
import { beforeAll, describe, expect, it } from "vitest";
import { loadContact, type Twin } from "../src/index.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const problems = (twin: Twin) => twin.frame().problems.map((p) => [p.kind, p.text]);
const servoWires = ["uno.d9 servo.signal", "uno.5v servo.power", "uno.gnd-1 servo.ground"];
const idle = b.setPins({});
const measured = (value: ReturnType<typeof b.is>) => ({ kind: "measured" as const, value });

describe("before anything runs", () => {
  const check = (pieces: b.Plan["pieces"], wires: string[]) =>
    problems(b.twin({ pieces: { uno: b.uno, ...pieces }, wires, hex: idle }));

  it("a servo wired right has no problem, also through another ground pin", () => {
    expect(check({ servo: b.servo }, servoWires)).toEqual([]);
    expect(check({ servo: b.servo }, [...servoWires.slice(0, 2), "uno.gnd-2 servo.ground"])).toEqual([]);
  });

  it("missing ground names both ends", () => {
    const [found] = b
      .twin({ pieces: { uno: b.uno, servo: b.servo }, wires: servoWires.slice(0, 2), hex: idle })
      .frame().problems;
    expect(found).toMatchObject({
      kind: "missing_ground",
      pins: [
        { instance_id: "servo", pin_id: "ground" },
        { instance_id: "uno", pin_id: "gnd-1" },
      ],
    });
    expect(found?.text).toContain("servo GROUND is not joined to uno GND-1");
  });

  it("a separate supply also needs the shared ground", () => {
    const wires = ["uno.d9 servo.signal", "battery.plus servo.power", "battery.minus servo.ground"];
    expect(check({ servo: b.servo, battery: b.battery }, wires).map(([kind]) => kind)).toContain("missing_ground");
  });

  it("no supply", () => {
    expect(check({ servo: b.servo }, [servoWires[0] as string, servoWires[2] as string])).toEqual([
      ["not_powered", "servo POWER is not joined straight to a supply, so servo is off in the twin."],
    ]);
  });

  it("a supply that shares no ground powers nothing, although its voltage would fit", () => {
    const pins = b.battery.pins.map((p) => (p.id === "plus" ? { ...p, volts: b.is(5, "V") } : p));
    const wires = ["uno.d9 servo.signal", "battery.plus servo.power", "uno.gnd-1 servo.ground"];
    const twin = b.twin({
      pieces: { uno: b.uno, servo: b.servo, battery: { ...b.battery, pins } },
      wires,
      hex: idle,
    });
    expect(problems(twin).map(([kind]) => kind)).toEqual(expect.arrayContaining(["missing_ground", "not_powered"]));
  });

  it("a supply with too high a voltage names both ends and both figures", () => {
    const wires = [
      "uno.d9 servo.signal",
      "battery.plus servo.power",
      "battery.minus servo.ground",
      "uno.gnd-1 battery.minus",
    ];
    expect(check({ servo: b.servo, battery: b.battery }, wires)).toEqual([
      ["wrong_voltage", "battery PLUS gives 12 V, and servo POWER needs 4.8 V to 6 V."],
    ]);
  });

  it("12 V on a pin of the chip", () => {
    expect(check({ battery: b.battery }, ["battery.plus uno.d2", "battery.minus uno.gnd-1"])).toEqual([
      ["wrong_voltage", "battery PLUS gives 12 V, and uno D2 takes 5.5 V at most. This can break it."],
    ]);
  });

  it("5 V into an input made for 3.3 V", () => {
    const pins = b.servo.pins.map((p) => (p.id === "signal" ? { ...p, volts: b.is(3.3, "V", 2, 3.6) } : p));
    expect(check({ servo: { ...b.servo, pins } }, servoWires)).toEqual([
      ["wrong_voltage", "uno D9 gives 5 V, and servo SIGNAL takes 3.6 V at most. This can break it."],
    ]);
  });

  it("5 V straight to ground", () => {
    expect(check({}, ["uno.5v uno.gnd-1"])[0]?.[1]).toMatch(/^uno GND-1 and uno 5V are joined.*short circuit/);
  });

  it("servos that take more than the 5 V pin gives, only once there are enough of them", () => {
    const two = { one: b.servo, two: b.servo };
    const wire = (id: string) => [`uno.5v ${id}.power`, `uno.gnd-1 ${id}.ground`];
    expect(check({ one: b.servo }, wire("one"))).toEqual([]);
    expect(check(two, [...wire("one"), ...wire("two")])).toEqual([
      [
        "too_much_current",
        "one and two can take 600 mA from uno 5V at worst, and it gives 400 mA. Give it a power supply of its own, and connect that supply's ground (GND) to the board's ground.",
      ],
    ]);
  });

  it("the board's supply joined to another, a light that runs hot and no fuse", () => {
    const socket = b.part("socket", undefined, [
      b.pin("out", "source", b.is(5, "V"), b.is(2, "A")),
      b.pin("gnd", "ground"),
    ]);
    const led = b.part("LED module", undefined, [
      b.pin("plus", "supply", b.is(5, "V", 4, 6), b.is(0.6, "A")),
      b.pin("gnd", "ground"),
    ]);
    const found = check({ socket, led }, [
      "socket.out uno.5v",
      "socket.gnd uno.gnd-1",
      "led.plus uno.5v",
      "led.gnd uno.gnd-1",
    ]);
    expect(found.map(([kind]) => kind)).toContain("two_supplies");
    const limits = b
      .twin({ pieces: { uno: b.uno, led }, wires: ["led.plus uno.5v", "led.gnd uno.gnd-1"], hex: idle })
      .frame()
      .limits.join("\n");
    expect(limits).toContain("about 3 W");
    expect(limits).toContain("no part is a fuse");
    const bright = {
      ...b.light,
      settings: { forward_voltage: measured(b.is(3, "V")), max_current: measured(b.is(1, "A")) },
    };
    expect(
      b
        .twin({ pieces: { uno: b.uno, bright }, wires: [], hex: idle })
        .frame()
        .limits.join(),
    ).toContain("3 W");
  });

  it("a motor straight on a pin", () => {
    expect(check({ motor: b.motor }, ["uno.d9 motor.a", "uno.gnd-1 motor.b"])).toEqual([
      [
        "too_much_current",
        "motor takes up to 1 A, and uno D9 gives 20 mA at most. Put a stronger motor driver between them.",
      ],
    ]);
  });

  it("I2C wires that are swapped", () => {
    const wires = ["uno.a5 letters.data", "uno.a4 letters.clock", "uno.5v letters.power", "uno.gnd-1 letters.ground"];
    const found = check({ letters: b.letters }, wires);
    expect(found.map(([kind]) => kind)).toEqual(["wrong_pin", "wrong_pin"]);
    expect(found[0]?.[1]).toContain("letters DATA carries I2C data (SDA), and uno A5 cannot");
  });

  it("two screens with one address", () => {
    const wire = (id: string) => [
      `uno.a4 ${id}.data`,
      `uno.a5 ${id}.clock`,
      `uno.5v ${id}.power`,
      `uno.gnd-1 ${id}.ground`,
    ];
    const found = check({ one: b.letters, two: b.letters }, [...wire("one"), ...wire("two")]);
    expect(found).toEqual([["same_address", expect.stringContaining("one and two both have the I2C address 0x27")]]);
  });

  it("a part record without the pins that its simulation needs, or with a simulation that does not exist", () => {
    const lame = { ...b.servo, pins: b.servo.pins.filter((p) => p.id !== "signal") };
    expect(check({ servo: lame }, [])).toEqual([["wrong_pin", expect.stringContaining('needs a pin called "signal"')]]);
    expect(check({ odd: b.part("odd", "warp-core", []) }, [])).toEqual([
      ["no_model", expect.stringContaining("warp-core")],
    ]);
  });
});

describe("what depends on the firmware", () => {
  const run = (what: b.Plan, seconds = 0.2) => {
    const made = b.twin(what);
    made.runTo(seconds);
    return made;
  };

  it("two outputs that fight are named, but only when they differ. That they can is said before", () => {
    const joined = ["used_twice", expect.stringContaining("uno D8 and uno D9 are joined. When")];
    const wired = { pieces: { uno: b.uno }, wires: ["uno.d8 uno.d9"] };
    const fighting = run({ ...wired, hex: b.setPins({ ddrb: 0b11, portb: 0b01 }) });
    expect(problems(fighting)).toEqual([
      joined,
      [
        "outputs_fight",
        "uno D8 and uno D9 are joined, and one gives 5 V while the other gives 0 V. This can break them.",
      ],
    ]);
    expect(problems(run({ ...wired, hex: b.setPins({ ddrb: 0b11, portb: 0b11 }) }))).toEqual([joined]);
  });

  it("an output set high on a wire to ground", () => {
    const made = run({ pieces: { uno: b.uno }, wires: ["uno.d8 uno.gnd-1"], hex: b.setPins({ ddrb: 1, portb: 1 }) });
    expect(problems(made)).toEqual([["outputs_fight", expect.stringContaining("uno GND-1 and uno D8")]]);
  });

  const lit = (r: number, wires = [`uno.d8 r${r}.a`, `r${r}.b light.plus`, "light.minus uno.gnd-1"]) => ({
    pieces: { uno: b.uno, light: b.light, [`r${r}`]: b.resistor(r) },
    wires,
    hex: b.setPins({ ddrb: 1, portb: 1 }),
  });

  it("a light at 13.6 mA is fine, and at 30 mA both the light and the pin complain", () => {
    const fine = run(lit(220));
    expect(problems(fine)).toEqual([]);
    expect(fine.frame().readings.light).toMatchObject({ lit: "yes", amps: expect.closeTo(3 / 220, 5) });
    expect(problems(run(lit(100)))).toEqual([
      ["too_much_current", "uno D8 carries 30 mA, and it can take 20 mA."],
      ["too_much_current", "light gets 30 mA, and it can take 20 mA. Use a larger resistor."],
    ]);
  });

  it("a light with no resistor", () => {
    const made = run({ ...lit(220, ["uno.d8 light.plus", "light.minus uno.gnd-1"]) });
    expect(problems(made).map(([, text]) => text)).toEqual([
      "Nothing limits the current through uno D8, and it can take 20 mA. Add a resistor.",
      "Nothing limits the current through light. Put a resistor in line with it, or it will burn out.",
    ]);
  });

  it("a light the wrong way round", () => {
    const made = run(lit(220, ["uno.d8 r220.a", "r220.b light.minus", "light.plus uno.gnd-1"]));
    expect(problems(made)).toEqual([["backwards", expect.stringContaining("light MINUS is at a higher voltage")]]);
    expect(made.frame().readings.light).toMatchObject({ lit: "no", amps: 0 });
  });

  it("pins that are fine alone and too much together", () => {
    const limit = { name: "All pins", pins: ["d8", "d9"], max_amps: b.is(0.025, "A") };
    const pieces = { uno: { ...b.uno, shared_limits: [limit] }, r: b.resistor(330) };
    const more = { ...pieces, s: b.resistor(330) };
    const hex = b.setPins({ ddrb: 0b11, portb: 0b11 });
    expect(problems(run({ pieces, wires: ["uno.d8 r.a", "r.b uno.gnd-1"], hex }))).toEqual([]);
    const both = run({ pieces: more, wires: ["uno.d8 r.a", "r.b uno.gnd-1", "uno.d9 s.a", "s.b uno.gnd-1"], hex });
    expect(problems(both)).toEqual([
      ["too_much_current", "All pins: together they carry 30.3 mA, and the most is 25 mA."],
    ]);
  });

  it("resistors that ask too much of the 5 V pin", () => {
    const made = run({ pieces: { uno: b.uno, r: b.resistor(10) }, wires: ["uno.5v r.a", "r.b uno.gnd-1"], hex: idle });
    expect(problems(made)).toEqual([
      ["too_much_current", "uno 5V feeds its circuit with 500 mA, and it can give 400 mA."],
    ]);
  });

  const pressed = (hex: string) => ({
    pieces: { uno: b.uno, button: b.button },
    wires: ["uno.d2 button.a1", "button.b1 uno.gnd-1"],
    hex,
    run: { inputs: [{ at_seconds: 0.1, input: { input: "press" as const, instance_id: "button" } }] },
  });

  it("a button without a pull-up leaves its pin floating until it is pressed", () => {
    const made = run(pressed(idle), 0.09);
    expect(made.frame().problems).toMatchObject([
      { kind: "floating", now: true, text: expect.stringMatching(/uno D2 and button A1/) },
    ]);
    made.runTo(0.2);
    expect(made.frame().problems).toMatchObject([{ kind: "floating", now: false }]);
  });

  it("a button with the chip's pull-up does not", () => {
    expect(problems(run(pressed(b.setPins({ portd: 0b100 })), 0.2))).toEqual([]);
  });

  it("a button from 5 V to ground is a short circuit while it is pressed", () => {
    const made = run({ ...pressed(idle), wires: ["uno.5v button.a1", "button.b1 uno.gnd-1"] });
    expect(made.frame().problems).toMatchObject([{ kind: "short", first_seconds: 0.1, now: true }]);
  });

  it("a voltage between high and low on a digital pin, but not on an analogue one", () => {
    const pieces = { uno: b.uno, one: b.resistor(1000), two: b.resistor(1001) };
    const wires = (pin: string) => ["uno.5v one.a", `one.b uno.${pin}`, `two.a uno.${pin}`, "two.b uno.gnd-1"];
    expect(problems(run({ pieces, wires: wires("d2"), hex: idle }))).toEqual([
      ["unclear_level", expect.stringContaining("2.5 V on the wire between uno D2")],
    ]);
    expect(problems(run({ pieces, wires: wires("a0"), hex: idle }))).toEqual([]);
  });

  it("a pin that the firmware uses and the record leaves out", () => {
    const pins = b.uno.pins.filter((p) => p.id !== "d8");
    const made = run({ pieces: { uno: { ...b.uno, pins } }, hex: b.setPins({ ddrb: 1, portb: 1 }) });
    expect(made.frame().limits.join()).toContain('uses pin "d8"');
  });
});

it("the example project warns about its servo's stall current and nothing else", () => {
  const [simulation] = example.simulations;
  if (!simulation) throw new Error("The example has no run.");
  const made = b.fromExample();
  made.runTo(simulation.seconds);
  expect(problems(made)).toEqual([
    ["too_much_current", expect.stringContaining("Shoulder servo can take 700 mA from Uno 5V")],
  ]);
});
