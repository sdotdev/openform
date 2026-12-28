import type { Project, Task } from "@openform/contracts";
import { expect, it } from "vitest";
import { chosen, uncovered } from "./Proposed";

const task = (id: string, more: Partial<Task> = {}): Task => ({
  id,
  title: id,
  detail: "",
  state: "queued",
  waits_for: [],
  requirements: [],
  done_when: [],
  ...more,
});

it("takes what the user left, in their words, and drops what waits for a task that is left out", () => {
  const all = [task("a"), task("b", { waits_for: ["a", "old"] }), task("c", { waits_for: ["b"] })];
  const taken = chosen(all, { a: { out: true }, b: { title: " Print it ", detail: "In PETG" } }, [task("old")]);
  expect(taken.map((t) => [t.id, t.title, t.detail, t.waits_for])).toEqual([
    ["b", "Print it", "In PETG", ["old"]],
    ["c", "c", "", ["b"]],
  ]);
});

it("lets the user judge what a command was to check, and touches no other condition", () => {
  const command = (text: string) => ({ text, checked_by: { by: "command" as const, program: "make", arguments: [] } });
  const [taken] = chosen(
    [task("a", { done_when: [command("Builds"), command("Fits")] })],
    { a: { mine: ["Fits"] } },
    [],
  );
  expect(taken?.done_when).toEqual([command("Builds"), { text: "Fits", checked_by: { by: "user" } }]);
});

it("names the requirements that no task is for", () => {
  const wanted = ["r1", "r2", "r3"].map((id) => ({ id, text: id })) as Project["requirements"];
  const names = (taken: Task[], there: Task[]) =>
    uncovered(taken, { requirements: wanted, tasks: there }).map((r) => r.id);
  const dropped = task("old", { requirements: ["r2"], state: "cancelled" });
  expect(names([task("a", { requirements: ["r1"] })], [dropped])).toEqual(["r2", "r3"]);
  const done = task("old", { requirements: ["r2"], state: "accepted" });
  expect(names([task("a", { requirements: ["r1", "r3"] })], [done])).toEqual([]);
});
