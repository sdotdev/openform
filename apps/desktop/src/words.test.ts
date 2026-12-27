import type { Notice, ReadOnlyReason } from "@openform/contracts";
import { expect, it } from "vitest";
import { noticeText, readOnlyText } from "./words";

it("names the file and the field that make a project read only", () => {
  const text = readOnlyText({ reason: "unknown_field", file: "parts/lid.json", field: "colour" });
  expect(text).toContain("parts/lid.json");
  expect(text).toContain("colour");
  expect(readOnlyText({ reason: "unfinished", file: "openform.json", why: "in use" })).toContain("in use");
});

it("has words for every reason and notice", () => {
  const reasons: ReadOnlyReason[] = [
    { reason: "open_elsewhere" },
    { reason: "newer_version", found: 3, known: 2 },
    { reason: "not_allowed" },
  ];
  const notices: Notice[] = [
    { notice: "save_finished" },
    { notice: "upgraded", from: 1, to: 2, backup: "/b" },
    { notice: "copied", other: "/c" },
    { notice: "moved", from: "/m" },
    { notice: "left_out", file: "f", why: "w" },
    { notice: "kept_aside", file: "f", kept_at: "/k" },
    { notice: "copy_check_failed", why: "w" },
  ];
  for (const said of [...reasons.map(readOnlyText), ...notices.map(noticeText)]) {
    expect(said.length).toBeGreaterThan(20);
  }
});
