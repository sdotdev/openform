import { readFileSync } from "node:fs";
import type { OpenedProject, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { LIBRARY, recordOf } from "@openform/library";
import { ESTIMATE } from "@openform/materials/print";
import { firstRun, Twin } from "@openform/twin";
import { describe, expect, test, vi } from "vitest";
import { changedSince, partsThere, planned, revisionsOf, takingBack } from "./apply";
import { type Design, read, readParts, readReply, shownReply } from "./blocks";
import { asked, BRIEF_EXAMPLE, BRIEFING, BUILD_EXAMPLE, briefed, DESIGN_EXAMPLE, QUESTIONS_EXAMPLE } from "./briefing";
import { listedToo, type TurnChange, turnChange, undoOf } from "./changes";
import { changeAt, changeKey, keepChange, MOST_KEPT } from "./kept-changes";

const design = readReply(DESIGN_EXAMPLE).block as Design;
const block = (value: unknown) => `Here.\n\`\`\`openform\n${JSON.stringify(value)}\n\`\`\`\nDone.`;
const counter = () => {
  let n = 0;
  return () => `id-${++n}`;
};

test("the examples that agents are given are read", () => {
  expect(readReply(QUESTIONS_EXAMPLE).block?.kind).toBe("questions");
  expect(design.kind).toBe("design");
  expect(readReply(BRIEF_EXAMPLE).broken).toBeUndefined();
  expect(readReply(BRIEF_EXAMPLE).block?.kind).toBe("brief");
});

test("words around a block are kept", () => {
  const reply = readReply(block(JSON.parse(QUESTIONS_EXAMPLE.split("\n").slice(1, -1).join("\n"))));
  expect([reply.before, reply.block?.kind, reply.after]).toEqual(["Here.", "questions", "Done."]);
});

test("every block of a reply is read, with the words between them", () => {
  const parts = readParts(`One.\n${BRIEF_EXAMPLE}\nTwo.\n${QUESTIONS_EXAMPLE}\nThree.`);
  expect(parts.map((p) => [p.before, p.block?.kind, p.after])).toEqual([
    ["One.", "brief", ""],
    ["Two.", "questions", "Three."],
  ]);
  // The next one while it is still being written, and a reply with none.
  expect(readParts(`${BRIEF_EXAMPLE}\n\`\`\`openform\n{"kind"`)[1]).toEqual({
    before: "",
    after: "",
    unfinished: true,
  });
  expect(readParts("Words.")).toEqual([{ before: "Words.", after: "" }]);
});

test("a block that has not ended is not shown as code", () => {
  expect(readReply('One moment.\n```openform\n{"kind":')).toEqual({
    before: "One moment.",
    after: "",
    unfinished: true,
  });
});

describe("a block that is not exactly right says where and why", () => {
  const good = JSON.parse(DESIGN_EXAMPLE.split("\n").slice(1, -1).join("\n"));
  const wire = (from: object) => block({ ...good, wires: [{ from, to: { part: "switch", pin: "a" } }] });
  test.each([
    ["a script without its code", block({ kind: "circuit", summary: "Lights." }), "code: must be"],
    ["not JSON", "```openform\n{oops\n```", "not valid JSON"],
    ["another kind", block({ kind: "other" }), '"kind" must be'],
    [
      "a pin that is not there",
      wire({ part: "board", pin: "x" }),
      'wires[0].from.pin: the part "board" has no pin "x"',
    ],
    ["a piece that is not there", wire({ part: "board", pin: "io4", piece: 2 }), "wires[0].from.piece"],
    [
      "too many of a part",
      block({ ...good, parts: [{ id: "a", name: "A", count: 1e9 }], wires: [] }),
      "parts[0].count",
    ],
    [
      "a long label",
      block({ ...good, parts: [{ id: "a", name: "A", pins: [{ id: "p", label: "x".repeat(21), role: "input" }] }] }),
      "parts[0].pins[0].label: at most 20 letters",
    ],
    [
      "a known part that openform does not know",
      block({ ...good, parts: [{ id: "a", known: "arduino-mega" }], wires: [] }),
      "parts[0].known: one of arduino-uno-r3, arduino-nano, arduino-mega-2560, esp32-s3-devkitc-1,",
    ],
    [
      "pins for a known part",
      block({ ...good, parts: [{ id: "a", known: "resistor", pins: [] }], wires: [] }),
      "parts[0].pins: leave it out",
    ],
    [
      "code for a known part",
      block({ ...good, parts: [{ id: "a", known: "resistor", shape: "x" }], wires: [] }),
      "parts[0].shape: leave it out",
    ],
    [
      "a figure that the known part does not have",
      block({ ...good, parts: [{ id: "a", known: "resistor", chosen: { volts: 3 } }], wires: [] }),
      'does not know, "volts"',
    ],
    [
      "a figure out of reach",
      block({ ...good, parts: [{ id: "a", known: "resistor", chosen: { resistance: -1 } }], wires: [] }),
      "parts[0].chosen: Resistance must be between",
    ],
    [
      "a figure in words",
      block({ ...good, parts: [{ id: "a", known: "resistor", chosen: { resistance: "330" } }], wires: [] }),
      "each figure must be a number",
    ],
    [
      "a chosen figure without a known part",
      block({ ...good, parts: [{ id: "a", name: "A", chosen: { resistance: 330 } }], wires: [] }),
      "parts[0].chosen: only for a known part",
    ],
    ["a part with no name", block({ ...good, parts: [{ id: "a" }], wires: [] }), "parts[0].name: must be text"],
    [
      "a pin that the known part does not have",
      wire({ part: "board", pin: "io35" }),
      'the part "board" has no pin "io35"',
    ],
    ["a field nobody knows", block({ ...good, price: 3 }), 'does not know, "price"'],
    [
      "two parts with one id",
      block({ ...good, parts: [good.parts[0], good.parts[0]], wires: [] }),
      "each id only once",
    ],
  ])("%s", (_, reply, why) => {
    const read = readReply(reply);
    expect(read.block).toBeUndefined();
    expect(read.broken?.why).toContain(why);
  });
});

test("what the user changed or added since is named before it is taken out", () => {
  const targets = [
    { record: "part", id: "lid" },
    { record: "part", id: "arm" },
  ] as never;
  const revisions = (lid: string) =>
    revisionsOf(targets, [
      { target: { record: "part", id: "lid" }, revision: lid },
      { target: { record: "part", id: "arm" }, revision: "a" },
    ] as never);
  expect(changedSince(revisions("1"), revisions("1"), example)).toEqual([]);
  expect(changedSince(revisions("1"), revisions("2"), example)).toEqual(["the part Lid"]);
});

test("the user's words come back out of what was sent", () => {
  expect(asked(briefed("A macropad"))).toEqual({ words: "A macropad", told: true });
  expect(asked("A macropad")).toEqual({ words: "A macropad", told: false });
  expect(BRIEFING).not.toContain("</openform-guide>");
});

// The core's own test reads this file and puts it through its checks.
test("the example design becomes these records", async () => {
  const plan = planned(design, "Codex", { ...example, materials: [] }, counter());
  await expect(`${JSON.stringify(plan.records, null, 2)}\n`).toMatchFileSnapshot(
    "../../../../tests/fixtures/guide/design.json",
  );
  expect(plan.shapes.map((s) => s.name)).toEqual(["ESP32-S3 board", "Key switch", "Small buzzer", "Case"]);
});

test("names that are taken get a number, and nothing is measured or priced", () => {
  const first = planned(design, "Codex", example, counter());
  const parts = first.records.flatMap((r) => (r.record === "part" ? [r.value] : []));
  const project = { ...example, parts: [...example.parts, ...parts] };
  // Asked for, a second one of each.
  const all = new Set(design.parts.map((p) => p.id));
  const names = planned(design, "Codex", project, counter(), all).records.flatMap((r) =>
    r.record === "part" ? [r.value.name] : [],
  );
  expect(names).toContain("Case 2");
  const own = parts.filter((p) => p.twin_model === undefined);
  expect(own.map((p) => p.name)).toEqual(["Small buzzer", "Case"]);
  expect(JSON.stringify(own)).not.toContain('"known","number"');
});

describe("a part that openform knows", () => {
  const lamp = readReply(
    block({
      kind: "design",
      summary: "A light with a button.",
      requirements: [{ text: "The button switches the light.", priority: "must" }],
      parts: [
        { id: "uno", known: "arduino-uno-r3", at: [[0, 0, 0]] },
        { id: "button", known: "push-button", at: [[80, 0, 0]] },
        { id: "led", known: "led-red-5mm", name: "Status light", count: 2 },
        { id: "r", known: "resistor", count: 2, chosen: { resistance: 330 } },
      ],
      wires: [
        { from: { part: "uno", pin: "d2" }, to: { part: "button", pin: "a1" } },
        { from: { part: "button", pin: "b1" }, to: { part: "uno", pin: "gnd-1" } },
        ...[1, 2].flatMap((piece) => [
          { from: { part: "uno", pin: `d${piece + 11}` }, to: { part: "r", piece, pin: "a" } },
          { from: { part: "r", piece, pin: "b" }, to: { part: "led", piece, pin: "plus" } },
          { from: { part: "led", piece, pin: "minus" }, to: { part: "uno", pin: "gnd-2" } },
        ]),
      ],
    }),
  ).block as Design;
  const empty = { ...example, parts: [], instances: [], wires: [], joints: [], simulations: [], artifacts: [] };
  const { records, shapes } = planned(lamp, "Codex", empty, counter());

  test("comes with the library's own record and shape", () => {
    const parts = records.flatMap((r) => (r.record === "part" ? [r.value] : []));
    expect(parts.map((p) => p.name)).toEqual(["Arduino Uno", "Push button", "Status light", "Resistor 330 Ω"]);
    for (const [n, part] of parts.entries()) {
      const { known, chosen } = lamp.parts[n] as Design["parts"][number];
      const entry = LIBRARY.find((k) => k.id === known);
      if (!entry) throw new Error(`${known} is not in the library.`);
      expect(part).toEqual(recordOf(entry, part.id, part.name, part.count, chosen));
      expect(shapes[n]).toEqual({ partId: part.id, name: part.name, code: entry.shape });
    }
  });

  test("lacks only its program before it can run", () => {
    const project: Project = { ...empty };
    for (const { record, value } of records) {
      if (record === "part") project.parts = [...project.parts, value];
      if (record === "instance") project.instances = [...project.instances, value];
      if (record === "wire") project.wires = [...project.wires, value];
    }
    const plan = firstRun(project);
    expect(plan.ready ? [] : plan.missing.map((m) => m.text)).toEqual([expect.stringContaining("Arduino Uno")]);
    const files = [{ path: "firmware/light.hex", bytes: 1, sha256: "0".repeat(64) }];
    const made = { version: 1, made_at: "2026-12-28T10:00:00Z", made_by: { who: "openform" as const }, sources: [] };
    const program = { id: "program", name: "Light", kind: "firmware" as const, latest: { ...made, files } };
    expect(firstRun({ ...project, artifacts: [program] })).toMatchObject({ ready: true });
  });

  test("each is in what the agent is told, with its pins", () => {
    for (const { id, kind, figures } of LIBRARY) {
      // Screws, nuts and the like have no pins and share one line. A wheel has none either.
      if (kind === "hardware" || figures.pins.length === 0) {
        expect(BRIEFING).toContain(id);
        continue;
      }
      const line = BRIEFING.split("\n").find((l) => l.startsWith(`- ${id}: `));
      expect(line).toContain(`Pins: `);
      expect(line).toContain(figures.pins.map((p) => p.id).sort()[0]);
    }
  });
});

describe("what holds what", () => {
  const script = JSON.parse(
    readFileSync(new URL("../../../../tests/fake-agent/scripts/design.json", import.meta.url), "utf8"),
  );
  const flag = readReply(script.steps[0].pieces[0]).block as Design;
  const of = (up: [number, number, number], design = flag): Project => {
    const none = { parts: [], instances: [], wires: [], joints: [], simulations: [], artifacts: [] };
    const project: Project = { ...example, ...none, manifest: { ...example.manifest, up } };
    for (const { record, value } of planned(design, "Codex", project, counter()).records) {
      if (record === "part") project.parts = [...project.parts, value];
      if (record === "instance") project.instances = [...project.instances, value];
      if (record === "wire") project.wires = [...project.wires, value];
      if (record === "joint") project.joints = [...project.joints, value];
    }
    return project;
  };

  test("a piece on a known servo gets its line, its ends and its motor", () => {
    const { joints, instances } = of([0, 0, 1]);
    expect(instances.filter((i) => !i.held).map((i) => i.name)).toEqual(["Flag"]);
    const id = (name: string) => instances.find((i) => i.name === name)?.id;
    expect(joints).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^id-/),
        parent: id("Small servo"),
        child: id("Flag"),
        moves: expect.objectContaining({
          motion: "turns",
          axis: [0, 0, 1],
          about_mm: [20, -40, 29.5],
          lowest: expect.objectContaining({ number: -90 }),
          highest: expect.objectContaining({ number: 90 }),
        }),
        driven_by: expect.objectContaining({ motor: id("Small servo"), ratio: 1, offset: -90 }),
      }),
    ]);
  });

  // A run takes as long as the computer needs for it.
  test("the flag swings in a run of that design", { timeout: 60_000 }, () => {
    const project = of([0, 0, 1]);
    const id = (name: string) => project.instances.find((i) => i.name === name)?.id as string;
    const hex = readFileSync(
      new URL("../../../../tests/fixtures/projects/v2/firmware/arm.hex", import.meta.url),
      "utf8",
    );
    const twin = new Twin({
      project,
      simulation: {
        id: "run",
        name: "Run",
        boards: [{ instance_id: id("Arduino Uno"), firmware: { artifact_id: "arm", version: 1 } }],
        start: [],
        contact: "is_reported",
        inputs: [],
        seconds: 2,
      },
      firmware: { [id("Arduino Uno")]: hex },
    });
    twin.give({ input: "press", instance_id: id("Push button") });
    twin.runTo(1.6);
    // The sketch turns the servo from its middle to about 134 degrees.
    expect(twin.frame().joints[project.joints[0]?.id as string]?.position).toBeGreaterThan(40);
    expect(twin.frame().readings[id("Red LED")]).toMatchObject({ lit: "yes" });
  });

  const lid = (more: object) =>
    readReply(
      block({
        kind: "design",
        summary: "A box.",
        requirements: [{ text: "It opens.", priority: "must" }],
        parts: ["box", "lid"].map((id, n) => ({ id, name: id, shape: "x", at: [[0, 0, 20 * n]] })),
        wires: [],
        joints: [{ piece: { part: "lid" }, on: { part: "box" }, how: "turns", ...more }],
      }),
    );
  const hinge = { along: "y", at: [10, 20, 30], lowest: 0, highest: 110 };

  test("a part without a shape or pins is a piece when it holds or is held", () => {
    const design = lid({ how: "fixed" }).block as Design;
    const bare = (id: string) => ({
      ...design,
      parts: design.parts.map(({ shape, ...p }) => (p.id === id || !shape ? p : { ...p, shape })),
    });
    for (const id of ["box", "lid"]) {
      const { joints, instances } = of([0, 0, 1], bare(id));
      const named = (name: string) => instances.find((i) => i.name === name)?.id;
      expect(joints).toMatchObject([{ parent: named("box"), child: named("lid"), moves: { motion: "fixed" } }]);
    }
    // One that is only on the list stays there.
    expect(of([0, 0, 1], { ...bare("lid"), joints: [] }).instances.map((i) => i.name)).toEqual(["box"]);
  });

  test("a hinge turns the same way whichever way is up in the project", () => {
    const moves = (up: [number, number, number]) => of(up, lid(hinge).block as Design).joints[0]?.moves;
    expect(moves([0, 0, 1])).toMatchObject({ axis: [0, 1, 0], about_mm: [10, 20, 30] });
    expect(moves([0, 1, 0])).toMatchObject({ axis: [0, 0, -1], about_mm: [10, 30, -20] });
    expect(moves([0, 0, 1])).toMatchObject({
      lowest: { number: 0, unit: "deg" },
      highest: {
        number: 110,
        unit: "deg",
        evidence: { supplied_by: "agent", obtained: "estimate", source: "A first sketch by Codex" },
      },
    });
  });

  test.each([
    ["no line", { ...hinge, along: undefined }, "joints[0].along: one of x, y, z"],
    ["no point", { ...hinge, at: undefined }, "joints[0].at: a point of the line"],
    ["ends the wrong way round", { ...hinge, lowest: 120 }, "joints[0].lowest: must be below highest"],
    ["a word for an end", { ...hinge, lowest: "shut" }, "joints[0].lowest: a number"],
    ["the desk turning something", { ...hinge, on: "outside" }, "joints[0].how: what something outside holds is fixed"],
    ["a part that is not there", { ...hinge, on: { part: "wall" } }, 'joints[0].on.part: there is no part "wall"'],
    ["itself", { ...hinge, on: { part: "lid" } }, "joints[0]: the pieces hold each other in a circle"],
  ])("%s is refused", (_, more, why) => {
    expect(lid(more).broken?.why).toContain(why);
  });

  test("a line of its own for what stands on a known servo is refused, and so is a piece with no place", () => {
    const joints = (joint: object, parts = flag.parts) => {
      const raw = JSON.parse(script.steps[0].pieces[0].split("```openform\n")[1].split("\n```")[0]);
      const all = raw.parts.map((p: { id: string }) => (parts.some((q) => q.id === p.id) ? p : { ...p, at: [] }));
      return readReply(block({ ...raw, parts: all, joints: [joint] })).broken?.why;
    };
    const on = { piece: { part: "flag" }, on: { part: "servo" }, how: "turns" };
    // The shaft is the line, so what else is said about one is left out.
    expect(joints({ ...on, along: "x" })).toBeUndefined();
    expect(joints({ ...on, how: "slides" })).toContain("what stands on the shaft of a motor turns");
    const twice = script.steps[0].pieces[0].replace('"joints": [', `"joints": [${JSON.stringify(on)}, `);
    expect(readReply(twice).broken?.why).toBe("joints: each piece only once");
    // The ends of its own that it keeps are those of the servo.
    const reach = "as drawn, the motor is in its middle and reaches from -90 to 90";
    expect(joints({ ...on, lowest: 100 })).toBe(`joints[0].lowest: ${reach}, so give less than 90`);
    expect(joints({ ...on, highest: -90 })).toBe(`joints[0].highest: ${reach}, so give more than -90`);
    expect(joints({ ...on, lowest: 100, highest: 120 })).toContain("joints[0].lowest");
    expect(joints({ ...on, lowest: 80 })).toBeUndefined();
    expect(joints({ ...on, lowest: -120, highest: -80 })).toBeUndefined();
    const less = flag.parts.filter((p) => p.id !== "servo");
    expect(joints(on, less)).toContain('say in the "at" of the part "servo"');
  });
});

test("taking it out takes the wires first, then the pieces and the parts", () => {
  const added = planned(design, "Codex", example, counter()).records.map((r) => ({
    record: r.record,
    id: (r.value as { id: string }).id,
  }));
  const order = takingBack(added as never, example).map((t) => t.record);
  expect(order.lastIndexOf("wire")).toBeLessThan(order.indexOf("joint"));
  expect(order.lastIndexOf("joint")).toBeLessThan(order.indexOf("instance"));
  expect(order.lastIndexOf("instance")).toBeLessThan(order.indexOf("part"));
  expect(order).toHaveLength(added.length);
});

test("a block with Windows line ends is read", () => {
  expect(readReply(QUESTIONS_EXAMPLE.replaceAll("\n", "\r\n")).block?.kind).toBe("questions");
});

test("hidden characters that the JSON spells out are made safe too, but not the code", () => {
  const hidden = block({
    kind: "design",
    summary: "a\u202Eb",
    requirements: [{ text: "c\u202Ed", priority: "must" }],
    parts: [{ id: "p", name: "e\u202Ef", shape: "// \u202E" }],
  });
  const shown = shownReply(readReply(hidden), (t) => t.replaceAll("\u202E", "?")).block as Design;
  expect([shown.summary, shown.requirements[0]?.text, shown.parts[0]?.name]).toEqual(["a?b", "c?d", "e?f"]);
  expect(shown.parts[0]?.shape).toBe("// \u202E");
  const script = block({ kind: "circuit", summary: "a\u202Eb", code: "# \u202E" });
  expect(shownReply(readReply(script), (t) => t.replaceAll("\u202E", "?")).block).toMatchObject({
    summary: "a?b",
    code: "# \u202E",
  });
});

describe("a design that is applied again", () => {
  const empty: Project = {
    ...example,
    requirements: [],
    parts: [],
    instances: [],
    wires: [],
    joints: [],
    artifacts: [],
  };
  const after = (project: Project, { records }: ReturnType<typeof planned>): Project => {
    const next = { ...project };
    for (const { record, value } of records) {
      const list = `${record}s` as "requirements" | "parts" | "instances" | "wires" | "joints";
      const id = (value as { id: string }).id;
      next[list] = [...(next[list] as { id: string }[]).filter((r) => r.id !== id), value] as never;
    }
    return next;
  };
  const first = planned(design, "Codex", empty, counter());
  const once = after(empty, first);
  // With the shapes that openform made for it.
  const shaped: Project = {
    ...once,
    artifacts: first.shapes.map(({ partId }) => ({
      ...(example.artifacts[0] as Project["artifacts"][number]),
      id: `shape-${partId}`,
      kind: "shape" as const,
      about: { record: "part" as const, id: partId },
    })),
  };

  test("adds nothing", () => {
    expect(planned(design, "Codex", shaped, counter())).toMatchObject({ records: [], before: [], shapes: [] });
  });

  test("makes the shapes that could not be made last time", () => {
    expect(planned(design, "Codex", once, counter()).shapes.map((s) => s.name)).toEqual(
      first.shapes.map((s) => s.name),
    );
  });

  test("adds only the pieces that are lacking, and their wires and joints", () => {
    const more: Design = {
      ...design,
      parts: design.parts.map((p) => (p.id === "switch" ? { ...p, count: 2 } : p)),
      wires: [
        ...design.wires,
        { from: { part: "board", piece: 1, pin: "io6" }, to: { part: "switch", piece: 2, pin: "a" } },
      ],
      joints: [...design.joints, { piece: { part: "switch", piece: 2 }, on: { part: "case", piece: 1 }, how: "fixed" }],
    };
    let n = 0;
    const plan = planned(more, "Codex", shaped, () => `more-${++n}`);
    expect(plan.records.map((r) => r.record)).toEqual(["part", "instance", "wire", "joint"]);
    expect(plan.before).toEqual([
      expect.objectContaining({ record: "part", value: expect.objectContaining({ count: 1 }) }),
    ]);
    expect(plan.shapes).toEqual([]);
  });

  test("takes a part with a shape of its own for a known part of its name, and moves it when asked", () => {
    const own = {
      ...shaped,
      parts: shaped.parts.map(({ twin_model, ...p }) => ({
        ...p,
        ...(p.name !== "Key switch" && twin_model && { twin_model }),
      })),
    };
    expect(partsThere(design, own).has("switch")).toBe(true);
    const move = {
      ...design,
      parts: design.parts.map((p) => (p.id === "switch" ? { ...p, move: true, at: [[1, 2, 3]] as const } : p)),
    } as typeof design;
    const plan = planned(move, "Codex", shaped, counter());
    expect(plan.records.map((r) => r.record)).toEqual(["instance"]);
    expect(plan.before.map((r) => r.record)).toEqual(["instance"]);
    // Named alone, with no shape or pins said again, it still moves.
    const bare = {
      ...design,
      parts: [{ id: "case", name: "Case", count: 1, pins: [], at: [[1, 2, 3]], move: true }],
      wires: [],
      joints: [],
    } as unknown as typeof design;
    expect(planned(bare, "Codex", shaped, counter()).records.map((r) => r.record)).toContain("instance");
  });

  test("changes the joint of a part that it moves, and says how to set one free", () => {
    const joint = (more: object) =>
      ({
        ...design,
        parts: design.parts.map((p) => (p.id === "switch" ? { ...p, move: true, at: [[1, 2, 3]] as const } : p)),
        joints: [{ piece: { part: "switch", piece: 1 }, on: { part: "case", piece: 1 }, how: "fixed", ...more }],
      }) as unknown as typeof design;
    const turns = { how: "turns", along: "x", at: [1, 2, 3] };
    const held = after(shaped, planned(joint(turns), "Codex", shaped, counter()));
    // Moved along with its joint: still one record for it, and the old one to undo to.
    const again = planned(joint({ ...turns, along: "z", at: [4, 5, 6] }), "Codex", held, counter());
    const names = (list: typeof again.records) => list.filter((r) => r.record === "joint").length;
    expect([names(again.records), names(again.before)]).toEqual([1, 1]);
    expect(() => planned(joint({ on: "outside" }), "Codex", held, counter())).toThrow("delete joints/");
  });

  test("adds a second one of a part when that is asked for", () => {
    const plan = planned(design, "Codex", shaped, () => crypto.randomUUID(), new Set(["switch"]));
    expect(plan.records.flatMap((r) => (r.record === "part" ? [r.value.name] : []))).toEqual(["Key switch 2"]);
  });

  test("a part of the same name that is made from another one is not taken for it", () => {
    const own = {
      ...shaped,
      parts: shaped.parts.map((p) => (p.name === "Key switch" ? { ...p, twin_model: "x" } : p)),
    };
    expect([...partsThere(design, own).keys()]).toEqual(["board", "buzzer", "case"]);
  });

  test("leaves a piece that something outside holds as it is", () => {
    const held = {
      ...shaped,
      joints: [],
      instances: shaped.instances.map((i) => ({ ...i, held: true })),
    };
    expect(planned(design, "Codex", held, counter()).records).toEqual([]);
  });

  test("taking it out takes along a wire on a pin that it gave to a part", () => {
    const part = once.parts.find((p) => p.name === "Small buzzer") as Project["parts"][number];
    const old = { ...part, pins: part.pins.slice(0, 1) };
    const added = once.instances.find((i) => i.part_id === part.id)?.id as string;
    const on = (w: Project["wires"][number]) =>
      [w.from, w.to].some((end) => end.instance_id === added && end.pin_id === part.pins[1]?.id);
    const wire = once.wires.find(on) as Project["wires"][number];
    const before = [{ record: "part" as const, value: old }];
    expect(takingBack([], once, [], before)).toEqual([{ record: "wire", id: wire.id }]);
  });

  test("taking a plan out takes along what was joined to its pieces since", () => {
    const refs = first.records.map((r) => ({ record: r.record, id: (r.value as { id: string }).id }));
    const later = { record: "wire" as const, value: { id: "later", from: once.wires[0]?.from, to: once.wires[1]?.to } };
    const project = { ...once, wires: [...once.wires, later.value as Project["wires"][number]] };
    expect(takingBack(refs as never, project)).toContainEqual({ record: "wire", id: "later" });
  });
});

describe("a sketch in a brief", () => {
  const brief = (sketch: string) =>
    readReply(block({ kind: "brief", tagline: "T", summary: "S", concepts: [{ name: "A", idea: "B", sketch }] }));

  test("is one svg, and gets the name space that a picture needs", () => {
    const read = brief('<svg viewBox="0 0 4 3"><path d="M0 0h4"/></svg>').block;
    expect(read?.kind === "brief" && read.concepts[0]?.sketch).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  test.each(["<p>no</p>", "<svg></svg>", `<svg viewBox="0 0 1 1">${"x".repeat(13_000)}</svg>`])(
    "anything else is refused",
    (sketch) => {
      expect(brief(sketch).broken?.why).toMatch(/concepts\[0\]\.sketch/);
    },
  );
});

describe("a change against a clash", () => {
  const good = {
    kind: "fix",
    pieces: ["arm", "lid"],
    summary: "A higher lid.",
    sizes: [{ part: "lid", size: "height", to: 100 }],
  };
  const move = { piece: "lid", to: [0, 60, 50] };

  test("is read, with sizes of one part or with moves and stops", () => {
    expect(readReply(block(good)).block).toEqual({ ...good, moves: [], stops: [] });
    const other = { ...good, sizes: undefined, moves: [move], stops: [{ joint: "shoulder-turn", highest: 40 }] };
    expect(readReply(block(other)).block).toMatchObject({ sizes: [], moves: [move], stops: [{ highest: 40 }] });
  });

  test.each([
    ["one piece", { pieces: ["arm"] }, "pieces: between 2 and 2"],
    ["the same piece twice", { pieces: ["arm", "arm"] }, "two different pieces"],
    ["an id that no record can have", { pieces: ["arm", "a lid"] }, "pieces[1]: must be an id"],
    ["nothing to change", { sizes: [] }, "give sizes, moves or stops"],
    ["a size and a move", { moves: [move] }, "not both"],
    ["sizes of two parts", { sizes: [good.sizes[0], { part: "arm", size: "x", to: 1 }] }, "sizes of one part only"],
    ["a size twice", { sizes: [good.sizes[0], good.sizes[0]] }, "each size only once"],
    ["a size in words", { sizes: [{ part: "lid", size: "height", to: "100 mm" }] }, "sizes[0].to: must be a number"],
    ["a stop without a figure", { sizes: [], stops: [{ joint: "shoulder-turn" }] }, "give lowest, highest or both"],
    ["a field nobody knows", { works: true }, 'does not know, "works"'],
  ])("with %s says where and why", (_, more, why) => {
    const read = readReply(block({ ...good, ...more }));
    expect(read.block).toBeUndefined();
    expect(read.broken?.why).toContain(why);
  });
});

test("a build block is read, and holds nothing but its kind", () => {
  expect(readReply(BUILD_EXAMPLE).block).toEqual({ kind: "build" });
  expect(readReply('```openform\n{"kind":"build","run":"x"}\n```').broken?.why).toContain('"run"');
});

describe("what a turn changed", () => {
  const at = (project: Project, revisions: Record<string, string>): OpenedProject =>
    ({
      project,
      revisions: Object.entries(revisions).map(([key, revision]) => {
        const [record, id] = key.split("/");
        return { target: id ? { record, id } : { record }, revision };
      }),
    }) as unknown as OpenedProject;
  const part = (id: string, name: string) => ({ ...(example.parts[0] as Project["parts"][number]), id, name });
  const bare: Project = {
    ...example,
    requirements: [],
    parts: [],
    instances: [],
    wires: [],
    joints: [],
    artifacts: [],
  };
  const before = at({ ...bare, parts: [part("a", "Lid"), part("b", "Arm")] }, { "part/a": "1", "part/b": "1" });
  const after = at({ ...bare, parts: [part("a", "Cover"), part("c", "Knob")] }, { "part/a": "2", "part/c": "1" });
  const change = turnChange(before, after) as TurnChange;

  test("is named", () => {
    expect([change.added, change.changed, change.removed].map((all) => all.map((one) => one.name))).toEqual([
      ["part Knob"],
      ["part Cover"],
      ["part Arm"],
    ]);
    expect(turnChange(before, before)).toBeUndefined();
  });

  test("is put back as it was", () => {
    const undo = undoOf(change, after);
    expect(undo.since).toEqual([]);
    expect(undo.gone).toEqual([{ record: "part", id: "c" }]);
    expect(undo.write.map((r) => (r.value as { name: string }).name).sort()).toEqual(["Arm", "Lid"]);
  });

  test("names what was changed and is gone since, which would come back", () => {
    const later = at({ ...bare, parts: [part("c", "Knob")] }, { "part/c": "1" });
    expect(undoOf(change, later).since).toEqual(["part Cover"]);
  });

  test("names what another turn lists too", () => {
    const other = turnChange(before, at({ ...bare, parts: [part("a", "Lid 2")] }, { "part/a": "9" })) as TurnChange;
    expect(listedToo(change, [other])).toEqual(["part Cover", "part Arm"]);
  });

  test("is kept within bounds, and listed without how it was when there is no room", () => {
    const store = new Map<string, string>();
    let full = false;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full) throw new Error("full");
        store.set(key, value);
      },
      removeItem: (key: string) => store.delete(key),
    });
    for (let n = 0; n <= MOST_KEPT; n++) keepChange(changeKey("p", `t${n}`), change);
    expect(changeAt(changeKey("p", "t0"))).toBeUndefined();
    expect(changeAt(changeKey("p", `t${MOST_KEPT}`))).toEqual(change);
    expect(store.size).toBeLessThanOrEqual(MOST_KEPT + 1);
    full = true;
    keepChange(changeKey("p", "late"), change);
    const listed = changeAt(changeKey("p", "late"));
    expect(listed?.unkept).toBe(true);
    expect(listed?.removed).toEqual([{ target: { record: "part", id: "b" }, name: "part Arm" }]);
    vi.unstubAllGlobals();
  });

  test("names what was changed again since", () => {
    const edit = (f: (p: Project["parts"][number]) => Project["parts"][number]) => {
      const parts = after.project.parts.map((p) => (p.id === "a" ? f(p) : p));
      return at({ ...after.project, parts }, { "part/a": "3", "part/c": "1" });
    };
    expect(
      undoOf(
        change,
        edit((p) => ({ ...p, count: 2 })),
      ).since,
    ).toEqual(["part Cover"]);
    // openform's own estimate of a print's weight is nobody's change.
    const weighed = edit((p) => {
      if (p.mass.from !== "calculated") throw new Error("The example's first part is printed.");
      const mass = {
        state: "known" as const,
        value: 3,
        evidence: { source: ESTIMATE, date: "2027-01-02", obtained: "calculated" as const, supplied_by: "openform" },
      };
      const kept = p.mass.masses.filter((m) => !(m.mass.state === "known" && m.mass.evidence.source === ESTIMATE));
      return { ...p, mass: { ...p.mass, masses: [...kept, { mass, made_for: "x" }] } } as typeof p;
    });
    expect(undoOf(change, weighed).since).toEqual([]);
  });
});

test("a shape can be a build123d script, and is then kept as Python", () => {
  const part = { id: "neck", name: "Neck", shape: "from build123d import *\npart = Box(1, 1, 1)", at: [[0, 0, 0]] };
  const base = {
    kind: "design",
    summary: "A lamp.",
    requirements: [{ text: "It shines.", priority: "must" }],
    wires: [],
  };
  const scripted = (language: string) => readReply(block({ ...base, parts: [{ ...part, language }] }));
  const { shapes } = planned(scripted("build123d").block as Design, "Codex", example, counter());
  expect(shapes).toMatchObject([
    {
      name: "Neck",
      language: "build123d",
      code: `# First sketch by Codex. Not checked.\n${part.shape}\n`,
    },
  ]);
  expect(scripted("blender").broken?.why).toContain("parts[0].language");
});

test("a block whose backticks were left off is still read", () => {
  expect(readParts('openform\n{"kind":"build"}\n```')[0]?.block).toEqual({ kind: "build" });
});

test("prints a part with the filament and infill that the design chooses", () => {
  const block = read(
    JSON.stringify({
      kind: "design",
      summary: "An arm.",
      parts: [{ id: "arm", name: "Arm", shape: "x", print: { material: "petg", infill: 0.1 } }],
      wires: [],
      requirements: [],
    }),
  );
  if (!("kind" in block) || block.kind !== "design") throw new Error(JSON.stringify(block));
  const empty = { ...example, parts: [], instances: [], wires: [], joints: [], materials: [], artifacts: [] };
  const { records } = planned(block, "the agent", empty, counter());
  expect(records.flatMap((r) => (r.record === "material" ? [r.value.id] : []))).toEqual(["petg"]);
  expect(records.flatMap((r) => (r.record === "part" ? [r.value.mass] : []))[0]).toMatchObject({
    material_id: "petg",
    process: { process: "printed", settings: { walls: 3, infill: 0.1 } },
  });
});
