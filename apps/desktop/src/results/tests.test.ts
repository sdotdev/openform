import type { ReceivedEvent } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it } from "vitest";
import { allTests, checkRuns } from "./tests";

const event = (id: string, payload: object) =>
  ({ event_id: id, timestamp: "2026-12-29T07:00:00Z", kind: "test.recorded", payload }) as unknown as ReceivedEvent;

it("lists a check with its command, version, time and log, and leaves out what ran none", () => {
  const ran = event("a", {
    name: "Tests pass",
    passed: false,
    evidence: "1 failed",
    command: "npm test",
    version: "0123456789abcdef",
  });
  expect(checkRuns([ran, event("b", { name: "Looks right", passed: true, evidence: "" })])).toEqual([
    {
      id: "a",
      name: "Tests pass",
      passed: false,
      command: "npm test",
      version: "Project 0123456789ab",
      time: "2026-12-29T07:00:00Z",
      log: "1 failed",
    },
  ]);
});

it("gives every saved test all four", () => {
  const found = allTests(example, []);
  expect(found.length).toBeGreaterThan(0);
  for (const t of found) expect(t.command && t.version && t.time && t.log).toBeTruthy();
});
