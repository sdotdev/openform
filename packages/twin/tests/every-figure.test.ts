// The rule itself: a figure that a run uses must be mentioned when nobody knows it.
import type { Quantity } from "@openform/contracts";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadContact, type Setup, Twin } from "../src/index.ts";
import * as b from "./build.ts";

// The check of units reads every figure, so it would hide which ones the run needs.
vi.mock("../src/figures.ts", () => ({ checkFigures: () => [] }));
beforeAll(loadContact);

type Known = Extract<Quantity, { state: "known" }>;

/** The setup with every known figure of the project passed through `change`. Its place in the project names it. */
function withFigures(setup: Setup, change: (figure: Known, path: string) => Quantity): Setup {
  const walk = (value: unknown, path: string): unknown => {
    if (Array.isArray(value)) return value.map((v, n) => walk(v, `${path}/${v?.id ?? n}`));
    if (typeof value !== "object" || value === null) return value;
    if ("state" in value && value.state === "known" && "unit" in value) return change(value as Known, path);
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, walk(v, `${path}/${key}`)]));
  };
  return { ...setup, project: walk(setup.project, "") as Setup["project"] };
}

function run(setup: Setup) {
  const twin = new Twin(setup);
  twin.runTo(setup.simulation.seconds);
  const { problems, limits } = twin.frame();
  return new Set([...problems.map((p) => p.text), ...limits]);
}

/** Runs once, and notes each figure that something read. */
function usedFigures(setup: Setup) {
  const used = new Set<string>();
  const before = run(
    withFigures(setup, (figure, path) => {
      const note = <T>(value: T) => {
        used.add(path);
        return value;
      };
      return {
        ...figure,
        get number() {
          return note(figure.number);
        },
        get range() {
          return note(figure.range);
        },
      } as Known;
    }),
  );
  return { used: [...used], before };
}

/** The name of whatever holds the figure. */
function owner({ project }: Setup, path: string) {
  const [, records, id] = path.split("/");
  if (records === "joints") return project.joints.find((j) => j.id === id)?.name;
  return project.instances.find((i) => i.part_id === id)?.name;
}

/** Its own run presses the button for a second. A shorter press uses the same figures. */
function shortExample() {
  const setup = b.exampleSetup();
  const inputs = setup.simulation.inputs.map((given, n) => ({ ...given, at_seconds: 0.1 + n * 0.15 }));
  return { ...setup, simulation: { ...setup.simulation, inputs, seconds: 0.4 } };
}

/** One of everything that the example does not have. */
const bench = () =>
  b.plan({
    pieces: {
      uno: {
        ...b.uno,
        pins: [...b.uno.pins, b.pin("vin", "supply", b.is(9, "V", 7, 12))],
        shared_limits: [{ name: "All pins", pins: ["d6", "d7", "d8"], max_amps: b.is(0.2, "A") }],
      },
      driver: b.driver,
      motor: { ...b.motor, actuator: b.motorActuator({}, b.is(50, "kg*mm2")) },
      base: b.plain("base"),
      wheel: b.weighs(b.plain("wheel"), 0.05, [10, 0, 0], [20, 20, 40]),
      battery: b.battery,
      dial: b.dial,
      letters: b.letters,
      pixels: b.pixels,
      lamp: b.light,
      r: b.resistor(220),
    },
    wires: [
      ...["uno.d7 driver.in_1", "uno.d8 driver.in_2", "uno.d6 driver.enable", "uno.5v driver.power"],
      ...["uno.gnd-1 driver.ground", "battery.minus uno.gnd-2", "battery.plus driver.motor_power"],
      "battery.plus uno.vin",
      ...["driver.out_1 motor.a", "driver.out_2 motor.b"],
      ...["uno.5v dial.end_2", "dial.end_1 uno.gnd-1", "dial.wiper uno.a0"],
      ...["uno.d7 r.a", "r.b lamp.plus", "lamp.minus uno.gnd-1"],
      ...["letters", "pixels"].flatMap((id) => [
        `uno.a4 ${id}.data`,
        `uno.a5 ${id}.clock`,
        `uno.5v ${id}.power`,
        `uno.gnd-1 ${id}.ground`,
      ]),
    ],
    at: { base: [0, 0, 0], wheel: [0, 0, 0] },
    joints: [
      b.turns("axle", "base", "wheel", [0, 0, 0], {
        moves: {
          motion: "turns",
          about_mm: [0, 0, 0],
          axis: [0, 1, 0],
          lowest: b.is(-1e6, "deg"),
          highest: b.is(1e6, "deg"),
          friction: b.is(1, "N*mm"),
          to_start: b.is(2, "N*mm"),
        },
        driven_by: { motor: "motor", ratio: 1, offset: 0, efficiency: b.is(0.9, "1") },
      }),
    ],
    hex: b.firmware("motor"),
    run: {
      seconds: 0.4,
      inputs: [
        { at_seconds: 0, input: { input: "dial", instance_id: "dial", share: 0.5 } },
        { at_seconds: 0.1, input: { input: "serial", instance_id: "uno", text: "f255\n" } },
      ],
    },
  });

describe.each([
  ["the example project", shortExample, 20],
  ["the parts that the example does not have", bench, 25],
])("%s", (_, make, least) => {
  it("mentions each figure that it uses, when that figure is not known", () => {
    const setup = make();
    const { used, before } = usedFigures(setup);
    const silent: string[] = [];
    for (const target of used) {
      const after = run(withFigures(setup, (figure, path) => (path === target ? b.nobodyKnows : figure)));
      const name = owner(setup, target) ?? "?";
      if (![...after].some((text) => !before.has(text) && text.includes(name))) silent.push(target);
    }
    expect(silent).toEqual([]);
    expect(used.length).toBeGreaterThanOrEqual(least);
  });

  it("refuses each of them in a wrong unit", async () => {
    const { checkFigures } = await vi.importActual<typeof import("../src/figures.ts")>("../src/figures.ts");
    const setup = make();
    checkFigures(setup.project);
    const accepted = usedFigures(setup).used.filter((target) => {
      const { project } = withFigures(setup, (figure, path) =>
        path === target ? { ...figure, unit: "N/mm2" } : figure,
      );
      try {
        checkFigures(project);
        return true;
      } catch (error) {
        expect(String(error)).toMatch(/is given in N\/mm2, and it must be in/);
        return false;
      }
    });
    expect(accepted).toEqual([]);
  });
});
