import { describe, expect, it } from "vitest";
import { readAnswers, writtenAnswers } from "./answers";

describe("answers", () => {
  const given = [
    { ask: "How many keys?", said: "12" },
    { ask: "Do you want a knob?", said: "Yes\n- two" },
  ];

  it("reads back what it wrote, and what was typed after", () => {
    const read = readAnswers(`${writtenAnswers(given)}\n\nAlso blue.`);
    expect(read).toEqual({ answers: [given[0], { ...given[1], said: "Yes - two" }], rest: "Also blue." });
  });

  it("leaves other words alone", () => {
    expect(readAnswers("Make it blue")).toBeUndefined();
    expect(readAnswers("My answers:\n- How many keys? 12")).toBeUndefined();
  });
});
