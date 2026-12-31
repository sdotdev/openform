import { expect, test } from "vitest";
import { heardSince, said } from "./link";

test("the talk is joined by side and keeps only its end", () => {
  const talk = said(said(said([], "app", "a"), "app", "b"), "board", "ok");
  expect(talk).toEqual([
    { from: "app", text: "ab" },
    { from: "board", text: "ok" },
  ]);
  expect(said(talk, "board", "x".repeat(4000))).toEqual([{ from: "board", text: "x".repeat(4000) }]);
});

test("only what is new in a run's serial text is taken, also after it was cut or restarted", () => {
  expect(heardSince({ text: "hello", dropped: 0 }, 3)).toEqual({ text: "lo", seen: 5 });
  expect(heardSince({ text: "lo!", dropped: 3 }, 5)).toEqual({ text: "!", seen: 6 });
  expect(heardSince({ text: "new", dropped: 0 }, 6)).toEqual({ text: "new", seen: 3 });
});
