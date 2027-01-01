// A new design has parts, wires and firmware, and no run. These tests start from such projects, not from the desk arm.
import type { Artifact, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { beforeAll, describe, expect, it } from "vitest";
import { BOARDS, firstRun, loadContact, Twin, withNewest } from "../src/index.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const result = (id: string, kind: Artifact["kind"], files: string[][], more: Partial<Artifact> = {}): Artifact => ({
  id,
  name: id,
  kind,
  latest: {
    version: files.length,
    made_at: `2026-12-2${files.length}T10:00:00Z`,
    made_by: { who: "openform" },
    sources: [],
    files: (files.at(-1) ?? []).map((path) => ({ path, bytes: 1, sha256: "0".repeat(64) })),
  },
  ...more,
});
const hex = result("knob program", "firmware", [["knob.hex"]]);

/** A light that goes out as the knob is turned. */
const knob: b.Plan = {
  pieces: { uno: b.uno, knob: b.dial, r: b.resistor(220), lamp: b.light },
  wires: [
    "uno.5v knob.end_1",
    "uno.gnd-1 knob.end_2",
    "uno.a0 knob.wiper",
    "uno.d6 r.a",
    "r.b lamp.plus",
    "lamp.minus uno.gnd-2",
  ],
};
const design = (of: b.Plan, artifacts: Artifact[] = [hex]): Project => ({
  ...b.plan(of).project,
  simulations: [],
  requirements: [],
  tasks: [],
  artifacts,
});
const ready = (project: Project) => {
  const answer = firstRun(project);
  if (!answer.ready) throw new Error(JSON.stringify(answer.missing));
  return answer;
};
const missing = (project: Project) => {
  const answer = firstRun(project);
  if (answer.ready) throw new Error("It is ready.");
  return answer.missing;
};
/** The whole run, with the program that the test names. */
const runs = (project: Project, name: string) => {
  const { simulation } = ready(project);
  const [board] = simulation.boards;
  const twin = new Twin({ project, simulation, firmware: { [board?.instance_id ?? ""]: b.firmware(name) } });
  return { twin, simulation };
};

describe("a design that has all it needs", () => {
  it("gets a run that turns its knob from one end to the other, and the twin runs it", () => {
    const project = design(knob);
    const { twin, simulation } = runs(project, "dial");
    expect(simulation).toMatchObject({
      id: "first-run",
      boards: [{ instance_id: "uno", firmware: { artifact_id: "knob program", version: 1 } }],
      contact: "is_reported",
    });
    const seen: unknown[] = [];
    for (const at of [0.4, 1.02, simulation.seconds]) {
      twin.runTo(at);
      const { knob, lamp } = twin.frame().readings;
      seen.push([(knob as { share: number }).share, (lamp as { lit: string }).lit]);
    }
    expect(seen).toEqual([
      [0, "yes"],
      [0.5, "yes"],
      [1, "no"],
    ]);
    expect(ready(project).does).toEqual([
      'uno runs "knob program", version 1.',
      "It turns knob from one end to the other.",
    ]);
    expect(ready(project).without).toEqual([]);
  });

  it("holds every button, one after the other", () => {
    const wires = ["uno.d2 one.a1", "one.b1 uno.gnd-1", "uno.d3 two.a1", "two.b1 uno.gnd-1"];
    const project = design({ pieces: { uno: b.uno, one: b.button, two: b.button, spare: b.button }, wires });
    const { twin, simulation } = runs(project, "dial");
    expect(
      simulation.inputs.map(({ at_seconds, input }) => [
        at_seconds,
        input.input,
        "instance_id" in input && input.instance_id,
      ]),
    ).toEqual([
      [0.5, "press", "one"],
      [1.5, "let_go", "one"],
      [2, "press", "two"],
      [3, "let_go", "two"],
    ]);
    const closed = () =>
      ["one", "two", "spare"].filter((id) => (twin.frame().readings[id] as { closed: boolean }).closed);
    const seen = [1, 1.7, 2.5, 3.2].map((at) => {
      twin.runTo(at);
      return closed();
    });
    expect(seen).toEqual([["one"], [], ["two"], []]);
    expect(ready(project).without).toEqual(["spare is not wired to anything."]);
  });

  it("presses an endless knob and turns it once around and back", () => {
    const wires = ["uno.d2 turn.a", "uno.d3 turn.b", "turn.common uno.gnd-1"];
    const push = ["uno.d4 turn.press_1", "turn.press_2 uno.gnd-1"];
    const project = design({ pieces: { uno: b.uno, turn: b.endlessKnob }, wires: [...wires, ...push] });
    const { twin, simulation } = runs(project, "knob");
    twin.runTo(simulation.seconds);
    const lines = twin.frame().serial.text.trim().split(/\r?\n/);
    const up = Array.from({ length: 24 }, (_, n) => `${n + 1}`);
    expect(lines).toEqual(["ready", "pressed", "let go", ...up, ...up.slice(0, -1).reverse(), "0"]);
    expect(ready(project).does.slice(1)).toEqual(["It holds turn for 1 s.", "It turns turn once around and back."]);
    // Without wires on its switch there is nothing to press.
    expect(ready(design({ pieces: { uno: b.uno, turn: b.endlessKnob }, wires })).does.slice(1)).toEqual([
      "It turns turn once around and back.",
    ]);
  });

  it("stays short with the keys of a keyboard", () => {
    const keys = Array.from({ length: 16 }, (_, n) => `key${n}`);
    const wires = keys.flatMap((key, n) => [`uno.${n < 14 ? `d${n}` : `a${n - 14}`} ${key}.a1`, `${key}.b1 uno.gnd-1`]);
    const project = design({
      pieces: { uno: b.uno, ...Object.fromEntries(keys.map((key) => [key, b.button])) },
      wires,
    });
    const { simulation } = ready(project);
    expect(simulation.inputs).toHaveLength(32);
    expect(simulation.seconds).toBeLessThan(10);
    expect(simulation.inputs.every((i) => i.at_seconds <= simulation.seconds)).toBe(true);
  });

  it("takes the newest build, and never one that is about another board", () => {
    const two = result("newer", "firmware", [["a.hex"], ["a.hex"], ["a.hex"]]);
    const other = result(
      "other",
      "firmware",
      [[], [], [], ["o.hex"]].map((f) => f),
      {
        about: { record: "instance", id: "second" },
      },
    );
    const pieces = { ...knob.pieces, second: b.uno };
    expect(ready(design(knob, [hex, two])).does[0]).toBe('uno runs "newer", version 3, the newest of its programs.');
    const about = { ...hex, about: { record: "instance", id: "uno" } } as const;
    const both = ready(design({ ...knob, pieces }, [about, other]));
    expect(both.simulation.boards).toEqual([
      { instance_id: "uno", firmware: { artifact_id: "knob program", version: 1 } },
    ]);
    expect(both.without).toEqual(["second is not run, because openform runs one board at a time."]);
  });

  it("says what it cannot show, and no more than that", () => {
    const strange = b.part("radio", "no-such-model", [b.pin("tx", "output"), b.pin("vcc", "supply")]);
    const lid = b.turns("hinge", "uno", "case", [0, 0, 0]);
    const pieces = { ...knob.pieces, radio: strange, cell: b.battery, case: b.plain("case") };
    expect(ready(design({ ...knob, pieces, joints: [lid] })).without).toEqual([
      "openform cannot simulate radio, and only shows it.",
      "Nothing drives hinge, so it stays where it is.",
    ]);
    expect(ready(design({ pieces: { uno: b.uno } })).without).toEqual([
      "Nothing is wired to uno, so only its own program runs.",
    ]);
  });

  it("does not take the name of a run that is there", () => {
    const project = design(knob);
    const { simulation } = ready(project);
    const there = { ...project, simulations: [simulation, { ...simulation, id: "first-run-2" }] };
    expect(ready(there).simulation.id).toBe("first-run-3");
  });

  it("gives the same answer again, and changes nothing", () => {
    const project = design(knob);
    const before = structuredClone(project);
    expect(firstRun(project)).toEqual(firstRun(project));
    expect(project).toEqual(before);
  });
});

describe("a design that lacks something", () => {
  it("says so for an empty project", () => {
    expect(missing(design({ pieces: {} }, []))).toMatchObject([{ what: "pieces" }]);
  });

  it("names a board that openform cannot simulate, and offers what it can", () => {
    const keys = ["io1", "io2", "io3"].map((id) => b.pin(id, "input_or_output"));
    const esp = b.part("ESP32-S3", undefined, keys);
    const [board, ...rest] = missing(design({ pieces: { "main board": esp, key: b.button } }, []));
    expect(board).toMatchObject({
      what: "board",
      text: "openform can only simulate an Arduino Uno, an Arduino Nano, an ESP32-S3, an ESP32-C3 or a Raspberry Pi Pico, and main board is not marked as one.",
      todo: 'If it is one, say so in its part: twin_model "uno-r3" or "nano-v3" or "esp32-s3" or "esp32-c3" or "pico". If not, make a version of the design with an Arduino Uno, an Arduino Nano, an ESP32-S3, an ESP32-C3 or a Raspberry Pi Pico to see it run. Its shape and wiring can be checked without a run.',
    });
    // Its program would not help, so nobody is sent to write one.
    expect(rest).toEqual([]);
    expect(missing(design({ pieces: { key: b.button } }, []))[0]?.text).toContain(
      "no board that openform can simulate",
    );
  });

  it("says of a board that it builds for and cannot run that it cannot yet", () => {
    const mega = b.part("Mega", "mega2560", [b.pin("d2", "input_or_output")]);
    expect(missing(design({ pieces: { "main board": mega } }, []))).toMatchObject([
      { what: "board", text: "openform can build the program for main board, but cannot simulate that board yet." },
    ]);
  });

  it("tells a program that nobody wrote from one that is not built, or not one .hex file", () => {
    expect(missing(design(knob, []))).toMatchObject([
      { what: "firmware", text: "There is no program for uno yet, so it would do nothing." },
    ]);
    const sketch = result("knob.ino", "sketch", [["knob.ino"]]);
    expect(missing(design(knob, [sketch]))).toMatchObject([
      { text: '"knob.ino" is not built yet, so uno has nothing to run.' },
    ]);
    for (const files of [["a.elf"], ["a.hex", "b.hex"], []]) {
      const bad = result("bad", "firmware", [["a.hex"], files]);
      expect(missing(design(knob, [bad]))).toMatchObject([
        { text: expect.stringContaining('"bad" is not one single .hex file') },
      ]);
    }
  });

  it("asks for the kind of file that the board runs", () => {
    const board: b.Plan = { pieces: { main: b.esp } };
    const of = (path: string) => result("keys", "firmware", [[path]]);
    expect(ready(design(board, [of("keys.ino.merged.bin")])).does[0]).toBe('main runs "keys", version 1.');
    expect(missing(design(board, [of("keys.hex")]))).toMatchObject([
      { text: expect.stringContaining("not one single .bin file"), todo: expect.stringContaining("ESP32-S3") },
    ]);
    expect(missing(design(knob, [of("keys.bin")]))[0]?.text).toContain("not one single .hex file");
    expect(missing(design(board, []))[0]?.todo).toMatch(/^Write a sketch for it\. .*ends in \.merged\.bin\.$/);
  });

  it("says which pins of a board the simulation does not know by their ids", () => {
    const renamed = { ...b.esp, pins: b.esp.pins.map((p) => ({ ...p, id: p.id.replace("io", "gpio") })) };
    const keys = result("keys", "firmware", [["keys.merged.bin"]]);
    const of = (board: typeof renamed, pin: string) =>
      design({ pieces: { main: board, key: b.button }, wires: [`main.${pin} key.a1`, "key.b1 main.gnd-1"] }, [keys]);
    expect(missing(of(renamed, "gpio4"))).toEqual([
      {
        what: "board",
        text: 'The simulation of an ESP32-S3 does not know "gpio4" of main, so nothing would reach what is wired there.',
        todo: "Give the pins in the part of main the ids io0 to io21 and io33 to io48. The label can stay as it is.",
      },
    ]);
    // A computer needs most of the first second to get to know its keyboard, and would miss an earlier key.
    expect(ready(of(b.esp, "io4")).simulation.inputs[0]?.at_seconds).toBe(1);
    for (const { id, role } of [...b.uno.pins, ...b.esp.pins].filter((p) => p.role === "input_or_output"))
      expect(
        [...BOARDS.values()].some((board) => board.pins.includes(id)),
        `${id} ${role}`,
      ).toBe(true);
  });

  it("does not guess which of two boards a program is for", () => {
    const pieces = { ...knob.pieces, second: b.uno };
    expect(missing(design({ ...knob, pieces }))).toMatchObject([
      { text: expect.stringContaining("does not say which") },
    ]);
  });

  it("lists all of it at once, with a figure that cannot be", () => {
    const bad = b.resistor(-5);
    const list = missing(design({ ...knob, pieces: { ...knob.pieces, r: bad } }, []));
    expect(list.map((m) => m.what)).toEqual(["firmware", "figure"]);
    expect(list[1]).toEqual({
      what: "figure",
      text: "The resistance of r is -5 ohm, which cannot be.",
      todo: "Correct it in the record.",
    });
  });
});

it("moves a run on to the newest build, and leaves one alone that has it", () => {
  const project = { ...example, artifacts: [result("firmware", "firmware", [["a.hex"], ["a.hex"]])] };
  const [press] = example.simulations;
  if (!press) throw new Error("no run");
  const next = withNewest(project, press);
  expect(next).toEqual({
    ...press,
    boards: [{ instance_id: "board", firmware: { artifact_id: "firmware", version: 2 } }],
  });
  expect(next && withNewest(project, next)).toBeUndefined();
  const broken = { ...example, artifacts: [result("firmware", "firmware", [["a.hex"], ["a.elf"]])] };
  expect(withNewest(broken, press)).toBeUndefined();
});
