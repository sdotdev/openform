import { expect, test } from "vitest";
import { attached } from "./attach";

test("a request's files are told apart from its words", () => {
  const prompt =
    "Fit this board\n\nAttached file: attachments/a.pdf\nAttached file: attachments/b.png\n\n(In the 3D view: the lid.)";
  expect(attached(prompt)).toEqual({
    words: "Fit this board\n\n(In the 3D view: the lid.)",
    files: ["a.pdf", "b.png"],
  });
});
