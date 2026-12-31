import type { ReceivedEvent } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it } from "vitest";
import { allTests, checkRuns, requirementResults } from "./tests";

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

it("says a requirement passed only when every task for it was accepted", () => {
  const [requirement] = example.requirements;
  const [task] = example.tasks;
  if (!requirement || !task) throw new Error("The example lost its requirement or its task.");
  const history = [
    { kind: "task.state", sequence: 1, task_id: task.id, payload: { state: "accepted" } },
  ] as unknown as ReceivedEvent[];
  const with_ = (states: (typeof task.state)[], events = history) =>
    requirementResults(
      {
        ...example,
        requirements: [requirement],
        tasks: states.map((state) => ({ ...task, state, requirements: [requirement.id] })),
      },
      events,
    )[0]?.result;
  expect([
    with_([]),
    with_(["accepted"]),
    with_(["accepted", "queued"]),
    with_(["accepted", "failed"]),
    with_(["accepted"], []),
  ]).toEqual(["not_tested", "passed", "not_tested", "failed", "not_tested"]);

  const [part] = example.parts;
  const edit = {
    kind: "project.changed",
    sequence: 2,
    payload: { changes: [{ target: { record: "part", id: part?.id } }] },
  };
  expect(with_(["accepted"], [...history, edit as unknown as ReceivedEvent])).toBe("changed");
  // A team's merge of other work does not undo this one.
  const other = {
    kind: "merge.finished",
    sequence: 2,
    task_id: "other",
    payload: { changes: [], files: [{ path: "a" }] },
  };
  expect(with_(["accepted"], [...history, other as unknown as ReceivedEvent])).toBe("passed");
});

it("measures a requirement from its first accepted task, and a check against later merges", () => {
  const [requirement] = example.requirements;
  const [task] = example.tasks;
  const [part] = example.parts;
  if (!requirement || !task || !part) throw new Error("The example lost what this needs.");
  const changes = [{ target: { record: "part", id: part.id } }];
  const accepted = (task_id: string, sequence: number) =>
    ({ kind: "task.state", sequence, task_id, payload: { state: "accepted" } }) as never;
  const edit = { kind: "project.changed", sequence: 2, payload: { changes } } as never;
  const project = {
    ...example,
    requirements: [requirement],
    tasks: ["a", "b"].map((id) => ({ ...task, id, state: "accepted" as const, requirements: [requirement.id] })),
  };
  expect(requirementResults(project, [accepted("a", 1), edit, accepted("b", 3)])[0]?.result).toBe("changed");

  const ran = {
    kind: "test.recorded",
    sequence: 1,
    attempt_id: "one",
    timestamp: "2026-12-29T06:00:00Z",
    payload: { name: "Passes", passed: true, evidence: "", command: "npm test", version: "0" },
  } as never;
  const merge = (attempt_id: string) =>
    ({ kind: "project.changed", sequence: 2, attempt_id, payload: { changes } }) as never;
  const changed = (attempt: string) =>
    allTests(project, [ran, merge(attempt)]).find((run) => run.name === "Passes")?.changed;
  expect([changed("one"), changed("two")]).toEqual([false, true]);
});

it("a run's checks pass a requirement only when every one of them was seen and met", () => {
  const [requirement] = example.requirements;
  if (!requirement) throw new Error("no requirement");
  const id = requirement.id;
  const check = { requirement_id: id, at_seconds: 1, contains: "ok" };
  const asked = {
    ...example,
    tasks: [],
    simulations: example.simulations.map((s, i) => (i ? s : { ...s, checks: [check, { ...check, at_seconds: 2 }] })),
  };
  const seen = { ...check, met: true, found: "", run: "Lift", late: false };
  const result = (checks: (typeof seen)[]) => requirementResults(asked, [], checks)[0]?.result;
  expect(result([])).toBe("not_tested");
  expect(result([seen])).toBe("not_tested");
  expect(result([seen, seen])).toBe("passed");
  expect(result([seen, { ...seen, met: false }])).toBe("failed");
  expect(result([seen, { ...seen, late: true }])).toBe("changed");
  expect(result([seen, { ...seen, met: false, late: true }])).toBe("changed");
});
