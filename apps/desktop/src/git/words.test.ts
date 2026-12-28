import type { GitNow } from "@openform/contracts";
import { expect, it } from "vitest";
import { newestText, savedText, shown } from "./words";

const at = (id: string, subject = "Lid: height 60 to 80 mm"): GitNow => ({
  kept: { how: "by_openform", on: true, name: "openform" },
  newest: { id, subject, at: "2026-12-28T04:00:00Z" },
  left_out: [],
});

it("names the newest commit, or says that there is none", () => {
  expect(newestText(at("a").newest, "en-GB")).toMatch(/“Lid: height 60 to 80 mm”, 2[78] Dec 2026/);
  expect(newestText(undefined)).toBe("There is no commit yet.");
});

it("says that a state was saved only when there is a new commit", () => {
  expect(savedText(at("a"), at("b", "Mine"))).toBe("Saved as “Mine”.");
  expect(savedText(undefined, at("b", "Mine"))).toBe("Saved as “Mine”.");
  expect(savedText(at("a"), at("a"))).toContain("Nothing has changed");
  // What was left out may well have changed.
  const left_out = [{ path: ".env", why: "It looks like a password or a key." }];
  expect(savedText(at("a"), { ...at("a"), left_out })).toContain("apart from what was left out");
});

it("shows what a name hides, and cuts one without end", () => {
  expect(shown("ma\u202Ein")).toBe("ma[U+202E]in");
  expect(shown("x".repeat(1000))).toBe(`${"x".repeat(200)}…`);
  expect(newestText(at("a", "a\u202Eb").newest)).toContain("a[U+202E]b");
  expect(savedText(undefined, at("a", "a\u202Eb"))).toContain("a[U+202E]b");
});
