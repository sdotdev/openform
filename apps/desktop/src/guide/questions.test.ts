import type { Project } from "@openform/contracts";
import { expect, test } from "vitest";
import { writtenAnswers } from "./answers";
import { asked, briefed, noted, QUESTIONS_EXAMPLE } from "./briefing";
import { answered, questionsDue } from "./questions";

const project = (parts: number, wires = 0) =>
  ({ parts: Array(parts).fill({}), wires: Array(wires).fill({}) }) as unknown as Project;
const turn = (prompt: string, reply = "") => ({
  prompt,
  items: reply ? [{ kind: "reply" as const, block: "b", text: reply, lastPiece: 0 }] : [],
});

test("batches come at the start, once there are parts, and once they are wired, apart from each other", () => {
  const due = questionsDue([], project(0));
  expect(due).toMatch(/^Questions due \(start\)/);
  // A card that never came is asked for again.
  expect(questionsDue([turn(briefed("A lamp", due))], project(0))).toBe(due);
  const turns = [
    turn(briefed("A lamp", due), QUESTIONS_EXAMPLE),
    turn(writtenAnswers([{ ask: "How?", said: "Sell" }])),
  ];
  expect(questionsDue(turns, project(3))).toBe("");
  turns.push(turn("Make it taller"));
  expect(questionsDue(turns, project(3))).toMatch(/^Questions due \(build\)/);
  turns.push(turn(noted("ok", questionsDue(turns, project(3))), QUESTIONS_EXAMPLE), turn("a"), turn("b"));
  expect(questionsDue(turns, project(3))).toBe("");
  expect(questionsDue(turns, project(3, 2))).toMatch(/^Questions due \(finish\)/);
});

test("a project that was there before is left alone", () => {
  expect(questionsDue([], project(5, 5))).toBe("");
});

test("keeps the answers for a new chat, the latest standing", () => {
  const first = writtenAnswers([{ ask: "How many?", said: "6" }]);
  const later = writtenAnswers([{ ask: "How many?", said: "9" }]);
  expect(answered([turn(briefed(first)), turn(`${later}\n\n(In the 3D view: the lid.)`)])).toContain("- How many? 9");
  expect(answered([turn("Hello")])).toBe("");
  expect(asked(noted("Hello", "Questions due (start)."))).toEqual({
    words: "Hello",
    told: true,
    said: "Questions due (start).",
  });
});
