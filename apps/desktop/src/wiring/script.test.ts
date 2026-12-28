// Scripts run here in the same Python as in the app, so what is read is what a script really gives.
import type { Project, Wire } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { readCircuit } from "@openform/script";
import { python } from "@openform/script/python";
import { checkWires } from "@openform/twin";
import { beforeAll, describe, expect, test } from "vitest";
import { readReply } from "../guide/blocks";
import { CIRCUIT_EXAMPLE } from "../guide/briefing";
import { type Circuits, ohmsOf, proposed, read, scriptOf, withIt } from "./script";

let box: Circuits;
beforeAll(async () => {
  const run = await python("circuits");
  box = { run: async ({ code, pieces }) => readCircuit(run(code, pieces), pieces), end: () => {} };
}, 300_000);

const propose = (code: string, project: Project = example) => {
  let n = 0;
  return read(code, project, "2026-12-28", () => `new-${++n}`, undefined, box);
};
const nameOf = (project: Project, { instance_id, pin_id }: Wire["from"]) => {
  const piece = project.instances.find((i) => i.id === instance_id);
  const pin = project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
  return `${piece?.name} ${pin?.label}`;
};
const words = (project: Project, wires: Wire[]) =>
  wires.map((w) => `${nameOf(project, w.from)} > ${nameOf(project, w.to)}`);
const START = 'from skidl import *\nuno = Part("project", "Uno")\n';
const bare = { ...example, wires: [], parts: example.parts.map((p) => ({ ...p, joined_pins: [] })) };

describe("the wiring as a script", () => {
  test("says what is there, and reading it again changes nothing", async () => {
    const script = scriptOf(example);
    expect(script).toMatchInlineSnapshot(`
      "from skidl import *

      # The pieces of the project. A pin is found by what is printed beside it.
      uno = Part("project", "Uno")
      button = Part("project", "Button")
      light = Part("project", "Light")
      resistor = Part("project", "Resistor")
      shoulder_servo = Part("project", "Shoulder servo")

      # What is joined now.
      button["B1"] += uno["gnd-1"], shoulder_servo["GND"]
      uno["2"] += button["A1"]
      light["Short leg"] += uno["gnd-2"]
      uno["13"] += resistor["A"]
      resistor["B"] += light["Long leg"]
      uno["5V"] += shoulder_servo["5V"]
      uno["~9"] += shoulder_servo["Signal"]
      "
    `);
    expect(await propose(script)).toEqual({ parts: [], instances: [], wires: [], others: [], notes: [] });
  });

  test("the example that agents are given brings three lights to an Uno", async () => {
    const { block } = readReply(CIRCUIT_EXAMPLE);
    if (block?.kind !== "circuit") throw new Error("not read");
    const found = await propose(block.code);
    expect(found.instances.map((i) => i.name)).toEqual(["R1", "R2", "R3", "D1", "D2", "D3"]);
    expect(found.wires).toHaveLength(9);
  });

  test("pins with one label stay apart when the script is read again", async () => {
    const pins = [1, 2, 3].map((n) => `Pin(num=${n}, name="${n < 3 ? "GND" : "OUT"}")`).join(", ");
    const code = `${START}u = Part(name="Driver", tool=SKIDL, ref="U1", pins=[${pins}])\nuno["gnd-1"] += u[2]\nuno["2"] += u["OUT"]`;
    const project = withIt(bare, await propose(code, bare), false);
    expect(words(project, project.wires)).toHaveLength(2);
    expect(project.wires.map((w) => w.to.pin_id).sort()).toEqual(["2", "3"]);
    expect(await propose(code, project)).toMatchObject({ parts: [], instances: [], wires: [], others: [] });
  });

  test("makes the same nets again from no wires at all", async () => {
    const bareOfWires = { ...example, wires: [] };
    const again = withIt(bareOfWires, await propose(scriptOf(example), bareOfWires), false);
    expect(await propose(scriptOf(example), again)).toMatchObject({ wires: [], others: [] });
    const texts = (project: Project) => checkWires(project).problems.map((p) => p.kind);
    expect(texts(again)).toEqual(texts(example));
  });

  test("tells pins and pieces apart that are called the same, or oddly", async () => {
    const [uno] = example.parts.filter((p) => p.pins.length > 5);
    const [pin] = uno?.pins ?? [];
    if (!uno || !pin) throw new Error("The example has no board.");
    const labels = ["GND", "GND", "gnd", "D[0:3]", "a,b", "3V3 (OUT)", 'say "hi"', "1", "class", "+"];
    const pins = labels.map((label, n) => ({ ...pin, id: n === 0 ? "gnd" : `p${n}`, label }));
    const at = (instance_id: string, n: number) => ({ instance_id, pin_id: pins[n]?.id ?? "" });
    const odd: Project = {
      ...example,
      parts: [{ ...uno, id: "odd", pins, joined_pins: [], shared_limits: [] }],
      instances: ["one", "two", "three"].map((id) => ({
        ...(example.instances[0] as Project["instances"][number]),
        id,
        part_id: "odd",
        name: id === "three" ? "class" : "2 of a kind",
      })),
      wires: labels.map((_, n) => ({ id: `w${n}`, from: at("one", n), to: at(n % 2 ? "two" : "three", n) })),
    };
    expect(await propose(scriptOf(odd), odd)).toEqual({ parts: [], instances: [], wires: [], others: [], notes: [] });
  });

  test("without wires it shows how to begin", () => {
    expect(scriptOf(bare)).toContain('# gnd = Net("GND")');
    expect(scriptOf({ ...example, parts: [], instances: [], wires: [] })).toMatch(
      /^from skidl import \*\n\n# Describe/,
    );
  });
});

describe("what a script would change", () => {
  test("wires go out from the pin that sets the voltage", async () => {
    const { wires } = await propose(
      `${START}servo, light = Part("project", "Shoulder servo"), Part("project", "Light")\nuno["GND"] += light["Short leg"]`,
      bare,
    );
    expect(words(bare, wires).every((w) => w.startsWith("Uno GND > "))).toBe(true);
  });

  test("a wire that is there and that the script does not have is only named", async () => {
    const code = `${START}light = Part("project", "Light")\nuno["13"] += light["Short leg"]`;
    const { wires, others } = await propose(code);
    expect(words(example, wires)).toEqual(["Uno 13 > Light Short leg"]);
    expect(words(example, others)).toMatchInlineSnapshot(`
      [
        "Light Short leg > Uno GND",
      ]
    `);
    const after = withIt(example, await propose(code), true);
    expect(after.wires).toHaveLength(example.wires.length + wires.length - others.length);
    expect(withIt(example, await propose(code), false).wires).toHaveLength(example.wires.length + wires.length);
  });

  test("wires to pieces that the script does not speak of stay out of it", async () => {
    const { others } = await propose(`${START}uno["2"] += uno["~9"]`);
    expect(others.every((w) => w.from.instance_id === w.to.instance_id)).toBe(true);
  });

  test("new parts of one kind are one part with several pieces, and nothing is made up", async () => {
    const found = await propose(
      `${START}a, b = Part("Device", "R", value="4.7k", dest=TEMPLATE)(2)\nled = Part("Device", "LED", ref="D7")\nuno["13"] & a & led["A", "K"] & uno["GND"]\nuno["2"] += b[1]`,
    );
    expect(found.parts.map((p) => [p.name, p.count, p.twin_model])).toEqual([
      ["Resistor 4.7k", 2, "resistor"],
      ["LED", 1, undefined],
    ]);
    expect(found.instances.map((i) => i.name)).toEqual(["R1", "R2", "D7"]);
    expect(found.parts[0]?.settings.resistance).toMatchObject({ value: { number: 4700 } });
    expect(found.parts[1]?.pins.map((p) => [p.label, p.volts.state])).toEqual([
      ["K", "unknown"],
      ["A", "unknown"],
    ]);
    expect(found.notes).toEqual([expect.stringContaining("gives R1, R2 no ref of their own")]);
  });

  test("a script with refs can be read again, and adds nothing", async () => {
    const code = `${START}r = Part("Device", "R", value="220", ref="R1")\nuno["13"] += r[1]\nuno["GND"] += r[2]`;
    const first = await propose(code);
    expect(first.wires).toHaveLength(2);
    const again = await propose(code, withIt(example, first, false));
    expect(again).toEqual({ parts: [], instances: [], wires: [], others: [], notes: [] });
  });

  test("what differs from the project's piece of that name is said, and the project's stays", async () => {
    const code = (value: string) =>
      `${START}r = Part("Device", "R", value="${value}", ref="R1")\nd = Part("Device", "LED", ref="D1")\nuno["13"] += r[1]\nr[2] += d["A"]`;
    const project = withIt(bare, await propose(code("220"), bare), false);
    for (const same of ["220", "220 ohm", "0.22k"]) expect((await propose(code(same), project)).notes).toEqual([]);
    const { notes, ...rest } = await propose(code("330"), project);
    expect(rest).toEqual({ parts: [], instances: [], wires: [], others: [] });
    expect(notes).toEqual([
      "The script describes R1 as “Resistor 330”. In the project R1 is “Resistor 220”, and that stays. Only its wires are taken from the script.",
    ]);
    const diode = code("220").replace('"LED"', '"D"');
    expect((await propose(diode, project)).notes).toEqual([
      expect.stringContaining("D1 as “Diode”. In the project D1 is “LED”"),
    ]);
  });

  test("the longest circuit that is let through does not hold the window up", async () => {
    const many = 20_000;
    const pins = Array.from({ length: many }, (_, n) => ({ id: `p${n}`, label: `P${n}` }));
    const piece = { id: "big", name: "Big", pins };
    const net = pins.map((_, n): [number, number] => [0, n]);
    const began = performance.now();
    const { wires } = proposed(
      { nets: [{ name: "A", pins: net }], parts: [], used: [0], notes: [] },
      [piece],
      { ...bare, wires: [] },
      "2026-12-28",
      () => "w",
    );
    expect(wires).toHaveLength(many - 1);
    expect(performance.now() - began).toBeLessThan(2000);
  });

  test("a new part that is called like a piece with other pins is refused", async () => {
    await expect(
      propose(
        `${START}x = Part(name="X", tool=SKIDL, ref="Light", pins=[Pin(num="9", name="Q")])\nuno["13"] += x["Q"]`,
      ),
    ).rejects.toThrow("the piece Light of the project has no such pin");
  });
});

test("a resistance is read only when it is clear", () => {
  expect(["220", "4.7k", "10 kΩ", "1M", "330R", "2K"].map(ohmsOf)).toEqual([220, 4700, 10_000, 1e6, 330, 2000]);
  expect(["", "5m", "4k7", "about 5", "10uF", "1e3"].map(ohmsOf)).toEqual(Array(6).fill(undefined));
});
