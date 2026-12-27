import { expect, test } from "vitest";
import { visible } from "./visible";

test("marks that hide or reorder text are shown as codes", () => {
  expect(visible("rm \u202E fr- \u200Bx\u0007\r")).toBe("rm [U+202E] fr- [U+200B]x[U+0007][U+000D]");
  expect(visible("a\u2066b\u2069c\u200Ed\uFEFF\u{E0041}")).toBe("a[U+2066]b[U+2069]c[U+200E]d[U+FEFF][U+E0041]");
});

test("plain text, lines and tabs stay as they are", () => {
  expect(visible("pnpm test\n\t– é 中")).toBe("pnpm test\n\t– é 中");
});
