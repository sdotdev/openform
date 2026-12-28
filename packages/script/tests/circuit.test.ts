// What a SKiDL script gives and what it is told, in the same Python and with the same files as in the app.
import { beforeAll, describe, expect, test } from "vitest";
import { type GivenPiece, readCircuit } from "../src/circuit.ts";
import { python } from "./python.ts";

let run: Awaited<ReturnType<typeof python>>;
beforeAll(async () => {
  run = await python("circuits");
}, 300_000);

const piece = (name: string, ...pins: [id: string, label: string][]): GivenPiece => ({
  id: name.toLowerCase().replace(" ", "-"),
  name,
  pins: pins.map(([id, label]) => ({ id, label })),
});
const PIECES = [
  piece("Uno", ["gnd", "GND"], ["d13", "13"], ["v5", "5V"], ["gnd2", "GND"], ["sda", "A4/SDA"]),
  piece("My lamp", ["plus", "A"], ["minus", "K"]),
  piece("Resistor", ["a", "1"], ["b", "2"]),
  piece("Twin", ["x", "1"]),
  { ...piece("Twin", ["x", "1"]), id: "twin-2" },
];
const circuit = (code: string) => readCircuit(run(`from skidl import *\n${code}`, PIECES), PIECES);
/** Each net as the names of its pins. */
const joined = (code: string) => {
  const { nets, parts } = circuit(code);
  const all = [...PIECES, ...parts.map((p) => ({ name: p.ref, pins: p.pins }))];
  return nets.map(({ pins }) => pins.map(([p, n]) => `${all[p]?.name} ${all[p]?.pins[n]?.label}`).join(", "));
};
const why = (code: string) => {
  try {
    circuit(code);
  } catch (error) {
    return (error as Error).message;
  }
  return "It worked.";
};
const START = `uno, lamp, r = [Part("project", name) for name in ("Uno", "My lamp", "Resistor")]\n`;

describe("the pieces of the project", () => {
  test("are found by name or id, and their pins by label or id", () => {
    expect(
      joined(
        `${START}gnd = Net("GND")\ngnd += uno["gnd2"], lamp["K"]\nuno[13] += r[1]\nPart("project", "resistor")["b"] += lamp["plus"]`,
      ),
    ).toEqual(["Uno 13, Resistor 1", "Uno GND, My lamp K", "My lamp A, Resistor 2"]);
  });

  test("only what is exactly there is taken, and a row of labels too", () => {
    expect(why(`${START}uno["gnd"] += lamp["k"]`)).toContain("My lamp has no pin k. Its pins are: A, K");
    expect(joined(`${START}uno["13 5V"] += lamp["A,K"]`)).toEqual(["Uno 13, My lamp A", "Uno 5V, My lamp K"]);
    const own =
      'u = Part(name="X", tool=SKIDL, ref="U9", pins=[Pin(num=1, name="Short leg"), Pin(num=2, name="D0"), Pin(num=3, name="D1")])';
    expect(joined(`${START}${own}\nuno["13"] += u["Short leg"]\nuno["5V"] += u["D[0:1]"]`)).toEqual([
      "Uno 13, U9 Short leg",
      "Uno 5V, U9 D0, U9 D1",
    ]);
  });

  test("both pins with one label are meant by it", () => {
    expect(joined(`${START}uno["GND"] += lamp["K"]`)).toEqual(["Uno GND, Uno GND, My lamp K"]);
  });

  test("a net joins in a row, over a bus and in a part of the circuit", () => {
    expect(joined(`${START}uno["13"] & r & lamp["A", "K"] & uno["gnd"]`)).toHaveLength(3);
    expect(joined(`${START}b = Bus("B", 2)\nb[0:1] += r[1, 2]\nb[0] += uno[13]\nb[1] += lamp["A"]`)).toHaveLength(2);
    expect(joined(`${START}@subcircuit\ndef light(pin):\n    pin & r & lamp["A"]\nlight(uno["13"])`)).toHaveLength(2);
  });

  test("one piece taken twice is one piece, and its nets are one", () => {
    expect(joined(`${START}again = Part("project", "Uno")\nuno[13] += r[1]\nagain[13] += lamp["A"]`)).toEqual([
      "Uno 13, My lamp A, Resistor 1",
    ]);
  });

  test("one that is not there, or not clear, or copied, is a mistake with its line", () => {
    expect(why(`${START}x = Part("project", "Motor")`)).toMatch(
      /in line 3\..*no piece "Motor" with pins. It has: Uno,/,
    );
    expect(why(`Part("project", "Twin")`)).toContain('several pieces called "Twin"');
    expect(why(`Part("project", "twin-2")[1] += Part("project", "Uno")[13]`)).toBe("It worked.");
    expect(why(`${START}x = r()`)).toContain('"Resistor" is one piece of the project and cannot be copied');
    // SKiDL itself would only write this down and leave the wire out.
    expect(why(`${START}n = Net()\nn += uno["D99"]`)).toMatch(
      /in line 4\..*Uno has no pin D99. Its pins are: GND, 13, 5V, GND, A4/,
    );
  });
});

describe("new parts", () => {
  test("can be common ones, with the pins as in KiCad", () => {
    const { parts } = circuit(
      `${START}led = Part("Device", "LED")\nr2 = Part("Device", "R", value="220", ref="R7")\nr2[1] += led["A"]\nled["K"] += uno["gnd"]`,
    );
    expect(parts).toEqual([
      {
        name: "LED",
        ref: "D1",
        named: false,
        value: "",
        pins: [
          { num: "1", label: "K", role: "passive" },
          { num: "2", label: "A", role: "passive" },
        ],
      },
      {
        name: "R",
        ref: "R7",
        named: true,
        value: "220",
        pins: [
          { num: "1", label: "1", role: "passive" },
          { num: "2", label: "2", role: "passive" },
        ],
      },
    ]);
  });

  test("copies of one are parts of their own", () => {
    const { parts } = circuit(
      `${START}r = Part("Device", "R", value="1k", dest=TEMPLATE)\na, b = r(2)\nc = r(ref="R9")\na[1] += b[1], c[1]`,
    );
    expect(parts.map((p) => [p.ref, p.named, p.value])).toEqual([
      ["R1", false, "1k"],
      ["R2", false, "1k"],
      ["R9", true, "1k"],
    ]);
  });

  test("can be described with their pins, and the kind of each pin is kept", () => {
    const kinds = ["PWRIN", "PWRIN", "BIDIR", "OUTPUT", "PWROUT", "PASSIVE"];
    const names = ["VCC", "GND", "SDA", "INT", "3VO", "X"];
    const pins = names.map((name, n) => `Pin(num=${n + 1}, name="${name}", func=Pin.types.${kinds[n]})`).join(", ");
    const { parts } = circuit(
      `${START}x = Part(name="BME280", tool=SKIDL, ref="U2", pins=[${pins}])\nx["VCC"] += uno["5V"]\nNC += x["INT"]`,
    );
    expect(parts[0]?.pins.map((p) => p.role)).toEqual([
      "supply",
      "ground",
      "input_or_output",
      "output",
      "source",
      "passive",
    ]);
  });

  test("one that openform cannot know says how to describe it", () => {
    expect(why(`Part("Sensor", "BME280")`)).toContain('no part "BME280" from a library "Sensor"');
  });
});

test("what scripts often end with does nothing, and a script that joins nothing says so", () => {
  expect(why(`${START}uno[13] += r[1]\nERC()\ngenerate_netlist()\ngenerate_svg()\ndefault_circuit.ERC()`)).toBe(
    "It worked.",
  );
  expect(why("x = 1")).toContain("The script joins nothing");
  expect(why(`${START}NC += uno[13], r[1]`)).toContain("The script joins nothing");
});

test("nothing of one script is left for the next", () => {
  circuit(`${START}uno[13] += Part("Device", "R")[1]`);
  expect(circuit(`${START}uno[13] += Part("Device", "R")[1]`).parts.map((p) => p.ref)).toEqual(["R1"]);
});

test("the browser is not there by name", () => {
  expect(why(`${START}import js\njs.fetch("x")`)).toContain("js.fetch is not in openform");
});

describe("an answer is not believed", () => {
  const good = {
    nets: [
      {
        name: "A",
        pins: [
          [0, 0],
          [1, 1],
        ],
      },
    ],
    parts: [],
    used: [0, 99, "x"],
    notes: ["a\nb"],
  };
  const read = (more: object) => {
    try {
      return readCircuit(JSON.stringify({ ...good, ...more }), PIECES);
    } catch (error) {
      return (error as Error).message;
    }
  };
  test("what is right is read, and made plain", () => {
    expect(read({})).toMatchObject({ used: [0], notes: ["a b"] });
  });
  test.each([
    ["no pin", { nets: [{ name: "A", pins: [[0, 9]] }] }],
    ["no piece", { nets: [{ name: "A", pins: [[5, 0]] }] }],
    ["half a pin", { nets: [{ name: "A", pins: [[0]] }] }],
    ["no list", { nets: {} }],
    ["no name", { nets: [{ pins: [] }] }],
    ["another role", { parts: [{ name: "a", ref: "b", value: "", pins: [{ num: "1", label: "1", role: "x" }] }] }],
    ["a part that is a word", { parts: ["a"] }],
  ])("%s", (_, more) => {
    expect(read(more)).toContain("Python stopped");
  });
  test.each([
    ["parts", { parts: Array(501).fill({ name: "", ref: "", value: "", pins: [] }) }],
    [
      "pins",
      {
        parts: Array(100).fill({
          name: "",
          ref: "",
          value: "",
          pins: Array(51).fill({ num: "", label: "", role: "input" }),
        }),
      },
    ],
    ["nets", { nets: Array(5001).fill(0) }],
    ["joins", { nets: Array(3).fill({ name: "", pins: Array(7000).fill([0, 0]) }) }],
  ])("too many %s are refused", (_, more) => {
    expect(read(more)).toContain("too much detail");
  });
  test("a very long one is refused", () => {
    expect(read({ notes: ["x".repeat(200_000)] })).toContain("too much detail");
  });
});

test("a transistor has its legs in the order that its name says", () => {
  const { parts } = circuit(
    `${START}q = Part("Device", "Q_NPN_CBE")\nm = Part("Device", "Q_NMOS_GDS")\nuno[13] += q["B"], m["G"]`,
  );
  expect(parts.map((p) => [p.ref, ...p.pins.map((pin) => `${pin.num}${pin.label}`)])).toEqual([
    ["Q1", "1C", "2B", "3E"],
    ["Q2", "1G", "2D", "3S"],
  ]);
  expect(() => circuit(`${START}Part("Device", "Q_NPN_BBE")`)).toThrow(/no part "Q_NPN_BBE"/);
});
