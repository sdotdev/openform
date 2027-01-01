import type { Part, Pin } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { beforeAll, describe, expect, it } from "vitest";
import { checkWires, loadContact } from "../src/index.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const idle = b.setPins({});
/** What the check says without a run, and what a run says at its start. */
function both(pieces: b.Plan["pieces"], wires: string[]) {
  const plan = { pieces, wires, hex: idle };
  const check = checkWires(b.plan(plan).project);
  const frame = b.twin(plan).frame();
  return { check, run: frame.problems.map(({ kind, text, pins }) => ({ kind, text, pins })), limits: frame.limits };
}
const ground = ["uno.5v servo.power", "uno.gnd-1 servo.ground"];
const kinds = (pieces: b.Plan["pieces"], wires: string[]) => both(pieces, wires).check.problems.map((p) => p.kind);

describe("the check without a run", () => {
  it("names what is wrong in the example, and says what it could not check", () => {
    const { problems, limits } = checkWires(example);
    expect(problems.map((p) => p.kind)).toEqual(["too_much_current"]);
    expect(limits).toEqual([]);
  });

  it("says the same as a run at its start", () => {
    const { uno, servo, battery, light } = b;
    const plans: [b.Plan["pieces"], string[]][] = [
      [{ uno, servo }, ["uno.d9 servo.signal", ...ground]],
      [{ uno, servo }, ["uno.d9 servo.signal", "uno.5v servo.power"]],
      [{ uno, servo }, ["uno.d9 servo.signal", "uno.gnd-1 servo.ground"]],
      [{ uno, servo, battery }, ["uno.d9 servo.signal", "battery.plus servo.power", "battery.minus servo.ground"]],
      [{ uno, battery }, ["uno.5v battery.plus", "uno.gnd-1 battery.minus"]],
      [{ uno, light }, ["uno.d13 light.plus", "light.minus uno.gnd-1"]],
    ];
    let named = 0;
    for (const [pieces, wires] of plans) {
      const { check, run, limits } = both(pieces, wires);
      for (const problem of check.problems) expect(run).toContainEqual(problem);
      for (const limit of check.limits) expect(limits).toContain(limit);
      named += check.problems.length;
    }
    expect(named).toBeGreaterThan(4);
  });

  it("lets the keys of a grid share their pins, with or without a diode, and nothing else with them", () => {
    const { esp, button, servo } = b;
    const diode = b.part("diode", undefined, [b.pin("plus", "passive"), b.pin("minus", "passive")]);
    const grid = ["esp.io10 k1.a1", "esp.io10 k2.a1", "k1.b1 esp.io12"];
    const check = (pieces: b.Plan["pieces"], wires: string[]) => checkWires(b.plan({ pieces, wires }).project);
    const named = (pieces: b.Plan["pieces"], wires: string[]) => check(pieces, wires).problems.map((p) => p.kind);
    expect(check({ esp, k1: button, k2: button }, [...grid, "k2.b1 esp.io13"])).toEqual({ problems: [], limits: [] });
    const pieces = { esp, k1: button, k2: button, diode };
    const behind = [...grid, "k2.b1 diode.plus", "diode.minus esp.io13"];
    expect(named(pieces, behind)).toEqual([]);
    const wires = [...behind, "esp.io10 servo.signal", "esp.5v servo.power", "esp.gnd-1 servo.ground"];
    expect(named({ ...pieces, servo }, wires)).toEqual(["used_twice"]);
    // Two buttons to ground on one pin are the mistake that this is for.
    const both = ["esp.io10 k1.a1", "esp.io10 k2.a1", "k1.b1 esp.gnd-1", "k2.b1 esp.gnd-1"];
    expect(named({ esp, k1: button, k2: button }, both)).toEqual(["used_twice"]);
  });

  it("needs no board", () => {
    const { project } = b.plan({ pieces: { servo: b.servo, battery: b.battery }, wires: [], hex: idle });
    expect(checkWires(project).problems).toEqual([]);
    const wires = ["battery.plus servo.power", "battery.minus servo.ground"];
    const fed = b.plan({ pieces: { servo: b.servo, battery: b.battery }, wires, hex: idle }).project;
    expect(checkWires(fed).problems.map((p) => p.kind)).toEqual(["wrong_voltage"]);
  });

  it("says of a supply with a ground of its own that it is not worked out, and does not call that a mistake", () => {
    const pieces = { uno: b.uno, servo: b.servo, battery: b.battery, r: b.resistor(10) };
    const wires = ["battery.plus servo.power", "battery.minus servo.ground", "battery.minus r.a", "r.b uno.gnd-1"];
    const { check, run } = both(pieces, [...wires, "uno.d9 servo.signal"]);
    expect(check.problems.map((p) => p.kind)).toEqual(["missing_ground"]);
    const said = run.find((p) => p.kind === "not_simulated")?.text;
    expect(said).toContain("The ground of battery");
    expect(check.limits).toContain(said);
  });

  it("a board or a part that openform cannot simulate is no mistake, and what is not checked is said", () => {
    const board = { ...b.uno, id: "teensy", twin_model: "teensy" };
    const odd = b.part("odd", "unheard-of", [b.pin("in", "input")]);
    const pieces = { teensy: board, one: b.servo, two: b.servo, odd };
    const wires = ["one", "two"].flatMap((n) => [`teensy.d9 ${n}.signal`, `teensy.gnd-1 ${n}.ground`]);
    const { problems, limits } = checkWires(b.plan({ pieces, wires, hex: idle }).project);
    expect(problems.map((p) => p.kind)).not.toContain("no_model");
    expect(limits.join()).toContain('no simulation called "unheard-of"');
    expect(limits).toContain(
      "openform does not know the board teensy yet, so whether one of its pins is used twice is not checked.",
    );
    // A board with nothing wired to it needs no word.
    expect(checkWires(b.plan({ pieces, hex: idle }).project).limits.join()).not.toContain("does not know the board");
  });

  it("names a figure in a wrong unit, and says that the rest waits for it", () => {
    const wrong: Part = { ...b.uno, pins: b.uno.pins.map((p) => (p.id === "5v" ? { ...p, volts: b.is(5, "A") } : p)) };
    const { project } = b.plan({ pieces: { uno: wrong, servo: b.servo }, wires: [], hex: idle });
    const { problems, limits } = checkWires(project);
    expect(problems.map((p) => p.kind)).toEqual(["unknown_value"]);
    expect(problems[0]?.text).toMatch(/is given in A, and it must be in V/);
    expect(limits).toEqual(["The rest of the wiring is not checked until that figure is corrected."]);
  });

  it("says once what two boards both see, and names both grounds that it cannot follow", () => {
    const pieces = { one: b.uno, two: b.uno, r: b.resistor(10), servo: b.servo, battery: b.battery };
    const wires = [
      "one.gnd-1 r.a",
      "r.b two.gnd-1",
      "one.d9 two.d9",
      "one.5v r.a",
      "battery.plus servo.power",
      "battery.minus servo.ground",
    ];
    const { problems, limits } = checkWires(b.plan({ pieces, wires, hex: idle }).project);
    expect(problems.map((p) => p.kind).sort()).toEqual(["short", "wrong_voltage"]);
    for (const board of ["one", "two"])
      expect(limits.join()).toContain(`The ground of ${board} is not joined straight`);
  });

  it("looks at each of two boards, and says each thing once", () => {
    const wires = ["one.d9 two.d9", "one.5v servo.power", "one.gnd-1 servo.ground", "two.d5 servo.signal"];
    const { project } = b.plan({ pieces: { one: b.uno, two: b.uno, servo: b.servo }, wires, hex: idle });
    const { problems } = checkWires(project);
    expect(problems.map((p) => p.kind)).toEqual(["missing_ground"]);
    expect(problems[0]?.text).toContain("They need a shared ground");
  });

  it("each of two boards may run on USB, but a wrong supply on either is still found", () => {
    const vin = b.part("board", "uno-r3", [...b.uno.pins, b.pin("vin", "supply", b.is(9, "V", 7, 10))]);
    const pieces = { one: vin, two: vin, low: b.battery };
    const joined = ["one.gnd-1 two.gnd-1"];
    expect(checkWires(b.plan({ pieces, wires: joined, hex: idle }).project).problems).toEqual([]);
    for (const board of ["one", "two"]) {
      const wires = [...joined, `low.plus ${board}.vin`, `low.minus ${board}.gnd-1`];
      const { problems } = checkWires(b.plan({ pieces, wires, hex: idle }).project);
      expect(problems.map((p) => p.kind)).toEqual(["wrong_voltage"]);
      expect(problems[0]?.pins.some((p) => p.instance_id === board)).toBe(true);
    }
  });
});

describe("a wire with too much on it", () => {
  const servos = { uno: b.uno, servo: b.servo, other: b.servo };
  const fed = [...ground, "uno.5v other.power", "uno.gnd-2 other.ground"];
  const out = b.part("sensor", undefined, [
    b.pin("out", "output", b.is(5, "V")),
    b.pin("power", "supply", b.is(5, "V", 4.5, 5.5), b.is(0.01, "A")),
    b.pin("ground", "ground", b.is(0, "V")),
  ]);
  const sensors = (names: string[]) => names.flatMap((n) => [`uno.5v ${n}.power`, `uno.gnd-1 ${n}.ground`]);

  it("two parts on one pin of the board are named, with the pins", () => {
    const { check, run } = both(servos, [...fed, "uno.d9 servo.signal", "uno.d9 other.signal"]);
    const twice = check.problems.filter((p) => p.kind === "used_twice");
    expect(twice).toEqual([
      {
        kind: "used_twice",
        text: "uno D9 is used by servo and other, so they share one signal. Move one to a free pin if they should work apart.",
        pins: [
          { instance_id: "uno", pin_id: "d9" },
          { instance_id: "servo", pin_id: "signal" },
          { instance_id: "other", pin_id: "signal" },
        ],
      },
    ]);
    expect(run).toContainEqual(twice[0]);
    expect(kinds(servos, [...fed, "uno.d9 servo.signal", "uno.d5 other.signal"])).not.toContain("used_twice");
  });

  it("so is a button on the pin of a servo, and not a light", () => {
    const wires = [...ground, "uno.d9 servo.signal"];
    expect(
      kinds({ uno: b.uno, servo: b.servo, button: b.button }, [...wires, "uno.d9 button.a2", "button.b1 uno.gnd-2"]),
    ).toEqual(["used_twice"]);
    const lamp = { uno: b.uno, servo: b.servo, r: b.resistor(220), light: b.light };
    expect(kinds(lamp, [...wires, "uno.d9 r.a", "r.b light.plus", "light.minus uno.gnd-2"])).toEqual([]);
  });

  it("so are two pins of the board that are joined, also through a part", () => {
    const text =
      "uno D2 and uno D9 are joined. When the firmware sets one high and the other low, this can break uno. Use only one of them there.";
    const pins = ["d2", "d9"].map((pin_id) => ({ instance_id: "uno", pin_id }));
    const wires = ["uno.d2 button.a1", "uno.d9 button.a2"];
    const { check, run } = both({ uno: b.uno, button: b.button }, wires);
    expect(check.problems).toEqual([{ kind: "used_twice", text, pins }]);
    expect(run).toEqual(check.problems);
  });

  it("two screens on the pins for I2C are how it is meant", () => {
    const wires = ["letters", "pixels"].flatMap((n) => [
      `uno.a4 ${n}.data`,
      `uno.a5 ${n}.clock`,
      `uno.5v ${n}.power`,
      `uno.gnd-1 ${n}.ground`,
    ]);
    expect(kinds({ uno: b.uno, letters: b.letters, pixels: b.pixels }, wires)).toEqual([]);
  });

  it("two outputs on one wire can break each other", () => {
    const wires = [...sensors(["one", "two"]), "one.out two.out"];
    expect(kinds({ uno: b.uno, one: out, two: out }, wires)).toEqual(["outputs_fight"]);
    // Two pins that are one inside the part are one output.
    const pair = { ...out, pins: [...out.pins, b.pin("out2", "output", b.is(5, "V"))], joined_pins: [["out", "out2"]] };
    const same = [...sensors(["one"]), "one.out uno.d2", "one.out2 uno.d2"];
    expect(kinds({ uno: b.uno, one: pair }, same)).toEqual([]);
    expect(kinds({ uno: b.uno, one: { ...pair, joined_pins: [] } }, same)).toEqual(["outputs_fight"]);
  });

  it("two parts on one SPI bus are how it is meant, and only one may be selected", () => {
    const spi = (id: string, more: Pin[] = []) =>
      b.part(id, undefined, [
        b.pin("in", "input", b.is(5, "V", 2.5, 5.5), b.nobodyKnows, ["spi_data"]),
        b.pin("out", "output", b.is(5, "V"), b.nobodyKnows, ["spi_data"]),
        b.pin("clock", "input", b.is(5, "V", 2.5, 5.5), b.nobodyKnows, ["spi_clock"]),
        b.pin("select", "input", b.is(5, "V", 2.5, 5.5), b.nobodyKnows, ["spi_select"]),
        b.pin("power", "supply", b.is(5, "V", 4.5, 5.5), b.is(0.01, "A")),
        b.pin("ground", "ground", b.is(0, "V")),
        ...more,
      ]);
    const bus = (name: string, select: string) => [
      `uno.d11 ${name}.in`,
      `uno.d12 ${name}.out`,
      `uno.d13 ${name}.clock`,
      `uno.${select} ${name}.select`,
    ];
    const wires = [...sensors(["card", "radio"]), ...bus("card", "d10"), ...bus("radio", "d9")];
    const { check, limits } = both({ uno: b.uno, card: spi("card"), radio: spi("radio") }, wires);
    expect(check.problems).toEqual([]);
    const said =
      "card OUT and radio OUT share one wire of a bus. That works only while no more than one of them is selected at a time, which is not checked.";
    expect(check.limits).toContain(said);
    expect(limits).toContain(said);
    // One pin that selects both is a mistake.
    const same = [...sensors(["card", "radio"]), ...bus("card", "d10"), ...bus("radio", "d10")];
    expect(kinds({ uno: b.uno, card: spi("card"), radio: spi("radio") }, same)).toEqual(["used_twice"]);
    // An output that is not of a bus still fights with one that is.
    expect(
      kinds({ uno: b.uno, card: spi("card"), one: out }, [...sensors(["card", "one"]), "card.out one.out"]),
    ).toEqual(["outputs_fight"]);
  });

  it("an output on the ground or on a supply is a short circuit", () => {
    for (const to of ["uno.gnd-2", "uno.5v"]) {
      const { check } = both({ uno: b.uno, one: out }, [...sensors(["one"]), `one.out ${to}`]);
      expect(check.problems.map((p) => p.kind)).toEqual(["short"]);
      expect(check.problems[0]?.text).toContain("one OUT sets its own voltage");
    }
  });
});
