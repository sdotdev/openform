import type { SkillText } from "@openform/contracts";
import { expect, it } from "vitest";
import { changes } from "./words";

const skill = (files: Record<string, string>): SkillText => ({
  name: "solder",
  description: "How we solder",
  files: Object.entries(files).map(([path, text]) => ({ path, text })),
  left_out: [],
});

it("says of a newer skill what is new, changed and gone", () => {
  const all = changes(
    skill({ "SKILL.md": "a\nx\nb\nb", "same.md": "s", "new.md": "n" }),
    skill({ "SKILL.md": "b\na\nold", "same.md": "s", "old.md": "one\ntwo" }),
  );
  expect(all.map((f) => [f.path, f.is])).toEqual([
    ["SKILL.md", "changed"],
    ["same.md", undefined],
    ["new.md", "new"],
    ["old.md", "gone"],
  ]);
  // The second "b" was not there before. The first, and "a", only moved.
  expect(all[0]?.lines.map((l) => l.isNew)).toEqual([false, true, false, true]);
  expect(all[0]?.gone).toEqual(["old"]);
  expect(all[3]?.gone).toEqual(["one", "two"]);
});

it("marks nothing in one that is looked at for the first time", () => {
  const [file] = changes(skill({ "SKILL.md": "a" }), undefined);
  expect(file).toEqual({ path: "SKILL.md", lines: [{ text: "a", isNew: false }], gone: [] });
});
