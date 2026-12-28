import { example } from "@openform/contracts/example";
import { describe, expect, test } from "vitest";
import { planned, takingBack } from "./apply";
import { type Design, readReply, shownReply } from "./blocks";
import { asked, BRIEFING, briefed, DESIGN_EXAMPLE, QUESTIONS_EXAMPLE } from "./briefing";

const design = readReply(DESIGN_EXAMPLE).block as Design;
const block = (value: unknown) => `Here.\n\`\`\`openform\n${JSON.stringify(value)}\n\`\`\`\nDone.`;
const counter = () => {
  let n = 0;
  return () => `id-${++n}`;
};

test("the examples that agents are given are read", () => {
  expect(readReply(QUESTIONS_EXAMPLE).block?.kind).toBe("questions");
  expect(design.kind).toBe("design");
});

test("words around a block are kept", () => {
  const reply = readReply(block(JSON.parse(QUESTIONS_EXAMPLE.split("\n").slice(1, -1).join("\n"))));
  expect([reply.before, reply.block?.kind, reply.after]).toEqual(["Here.", "questions", "Done."]);
});

test("a block that has not ended is not shown as code", () => {
  expect(readReply('One moment.\n```openform\n{"kind":')).toEqual({
    before: "One moment.",
    after: "",
    unfinished: true,
  });
});

describe("anything that is not right stays plain text", () => {
  const good = { ...design };
  test.each([
    ["not JSON", "```openform\n{oops\n```"],
    ["another kind", block({ kind: "other" })],
    [
      "a wire to a pin that is not there",
      block({ ...good, wires: [{ from: { part: "board", pin: "x" }, to: { part: "switch", pin: "a" } }] }),
    ],
    [
      "a wire to a piece that is not there",
      block({ ...good, wires: [{ from: { part: "board", pin: "gnd", piece: 2 }, to: { part: "switch", pin: "a" } }] }),
    ],
    ["too many of a part", block({ ...good, parts: [{ id: "a", name: "A", count: 1e9 }], wires: [] })],
    ["two parts with one id", block({ ...good, parts: [good.parts[0], good.parts[0]], wires: [] })],
    ["a question without a choice", block({ kind: "questions", questions: [{ id: "a", ask: "?", options: [] }] })],
  ])("%s", (_, reply) => {
    expect(readReply(reply)).toEqual({ before: reply, after: "" });
  });
});

test("the user's words come back out of what was sent", () => {
  expect(asked(briefed("A macropad"))).toEqual({ words: "A macropad", told: true });
  expect(asked("A macropad")).toEqual({ words: "A macropad", told: false });
  expect(BRIEFING).not.toContain("</openform-guide>");
});

// The core's own test reads this file and puts it through its checks.
test("the example design becomes these records", async () => {
  const plan = planned(design, "Codex", example, counter());
  await expect(`${JSON.stringify(plan.records, null, 2)}\n`).toMatchFileSnapshot(
    "../../../../tests/fixtures/guide/design.json",
  );
  expect(plan.shapes.map((s) => s.name)).toEqual(["Case"]);
});

test("names that are taken get a number, and nothing is measured or priced", () => {
  const first = planned(design, "Codex", example, counter());
  const parts = first.records.flatMap((r) => (r.record === "part" ? [r.value] : []));
  const project = { ...example, parts: [...example.parts, ...parts] };
  const names = planned(design, "Codex", project, counter()).records.flatMap((r) =>
    r.record === "part" ? [r.value.name] : [],
  );
  expect(names).toContain("Case 2");
  expect(JSON.stringify(first.records)).not.toContain('"known","number"');
});

test("taking it out takes the wires first, then the pieces and the parts", () => {
  const added = planned(design, "Codex", example, counter()).records.map((r) => ({
    record: r.record,
    id: (r.value as { id: string }).id,
  }));
  const order = takingBack(added as never, example).map((t) => t.record);
  expect(order.indexOf("wire")).toBeLessThan(order.indexOf("instance"));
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
});
