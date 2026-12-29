import { expect, test } from "vitest";
import { talker } from "./run";

test("a talk is taken step by step, and only words printed after a send answer it", () => {
  const sent: string[] = [];
  const talk = talker([{ expect: "ready" }, { send: "on\n", expect: "ok" }, { send: "off\n", expect: "ok" }], (t) =>
    sent.push(t),
  );
  talk.hear({ text: "ok ready", dropped: 0 });
  expect(sent).toEqual(["on\n"]);
  talk.hear({ text: "ok ready ok", dropped: 0 });
  expect(sent).toEqual(["on\n", "off\n"]);
  expect(talk.results.map((r) => r.ok)).toEqual([true, true, false]);
  // The front of what was printed is let go in a long run.
  talk.hear({ text: " ok ok", dropped: 8 });
  expect(talk.results.every((r) => r.ok)).toBe(true);
});
