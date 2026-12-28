import type { GitNow } from "@openform/contracts";
import { expect, it } from "vitest";
import { newestText, savedText } from "./words";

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
});
