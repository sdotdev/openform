import type { Notice, ReadOnlyReason } from "@openform/contracts";
import { expect, it } from "vitest";
import { massText, noticeText, readOnlyText } from "./words";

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
    { notice: "copy_late", file: "f", why: "w" },
    { notice: "copy_check_failed", why: "w" },
    { notice: "history_repaired", kept_at: "/h", saved: 1200, lost: 1 },
    { notice: "work_interrupted" },
    { notice: "set_aside", count: 1, not_kept: 0 },
    { notice: "set_aside", count: 0, not_kept: 2 },
    { notice: "history_failed", why: "The disk is full. Free some space." },
    { notice: "not_in_git", why: "A merge has begun.", next_step: "Finish it." },
  ];
  for (const said of [...reasons.map(readOnlyText), ...notices.map(noticeText)]) {
    expect(said.length).toBeGreaterThan(20);
  }
});

it("says what a repair of the history saved, and what it is known to have lost", () => {
  const repaired = { notice: "history_repaired", kept_at: "/h", saved: 1200, lost: 1 } as const;
  expect(noticeText(repaired)).toContain("saved 1,200 events from it, and at least 1 event could not be read");
  expect(noticeText({ ...repaired, lost: 0 })).not.toContain("could not be read");
});

it("says how a given weight was come by, and calls a guess a guess", () => {
  const given = (obtained: string) =>
    massText({ from: "supplied", mass: { state: "known", evidence: { obtained } } } as never, () => undefined);
  expect(given("measured")).toBe("Weight measured on a scale");
  expect(given("estimate")).toBe("Weight is an estimate");
});
