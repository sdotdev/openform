import { expect, test } from "vitest";
import { counted, diffLines } from "./diff-lines";

test("numbers the old and the new lines of a hunk", () => {
  const lines = diffLines("@@ -3,3 +3,3 @@\n int a;\n-int b;\n+int c;\n int d;\n\\ No newline at end of file\n");
  expect(lines.map((l) => [l.mark, l.at, l.text])).toEqual([
    [" ", 3, "int a;"],
    ["-", 4, "int b;"],
    ["+", 4, "int c;"],
    [" ", 5, "int d;"],
  ]);
  expect(counted(lines)).toEqual({ added: 1, removed: 1 });
});

test("a new file is all added lines, and dashes in code stay code", () => {
  expect(diffLines("+a\n+--- b\n").map((l) => l.text)).toEqual(["a", "--- b"]);
});

test("a file written anew shows only the lines that differ", () => {
  const lines = diffLines("-a\n-b\n-c\n+a\n+B\n+c\n");
  expect(counted(lines)).toEqual({ added: 1, removed: 1 });
});

test("a change of only the last line's end is still shown", () => {
  expect(counted(diffLines("-hello\n+hello\n\\ No newline at end of file\n"))).toEqual({ added: 1, removed: 1 });
});
