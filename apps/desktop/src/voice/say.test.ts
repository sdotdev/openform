import { expect, test } from "vitest";
import { isEcho, sentences, speakable } from "./say";

test("a reply is spoken without its code and marks", () => {
  expect(speakable("## Done\n\n- I **changed** `the lid`.\n```js\nx()\n```\nSee [the docs](https://a.b).")).toBe(
    "Done\nI changed the lid.\n \nSee the docs.",
  );
});

test("only whole sentences are said until the reply ends", () => {
  const first = sentences("One. Two is not do", 0, false);
  expect(first.say).toEqual(["One."]);
  expect(sentences("One. Two is not done", first.upTo, true).say).toEqual(["Two is not done"]);
  expect(sentences("It is 3.5 cm", 0, false).say).toEqual([]);
});

test("the call's own voice is not taken for the person's", () => {
  expect(isEcho("i changed the lid", "I changed the lid and the base.")).toBe(true);
  expect(isEcho("stop make it blue instead", "I changed the lid and the base.")).toBe(false);
});
