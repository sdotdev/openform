import type { ConflictAt, OpenWork, RunNow, Side } from "@openform/contracts";
import { expect, it } from "vitest";
import { commandText, isPin, openText, placeText, sideText, usedText } from "./words";

const run = (used: Partial<RunNow["used"]>, budget: RunNow["budget"] = {}): RunNow => ({
  run_id: "r",
  state: "going",
  budget,
  used: { money: [], tokens: 0, prompts: 0, cost_unknown: 0, ...used },
});

it("shows a command so that it cannot pass for another one", () => {
  const shown = (...[program = "", ...rest]: string[]) => commandText({ program, arguments: rest });
  expect(shown("make", "check", "--jobs=2", "src/a.c")).toBe("make check --jobs=2 src/a.c");
  expect(shown("sh", "-c", "echo ok #\nrm -rf x")).toBe('sh -c "echo ok #\\nrm -rf x"');
  expect(shown("echo", "a b", "")).toBe('echo "a b" ""');
  expect(shown("echo", "a\tb", 'c"d', "\u202Ex")).toBe('echo "a\\tb" "c\\"d" "[U+202E]x"');
});

it("says what a run used, and never takes an unknown cost for nothing", () => {
  expect(usedText(run({}))).toBe("0 prompts sent");
  const usd = (millionths: number) => ({ millionths, currency: "USD" });
  expect(
    usedText(
      run(
        { prompts: 3, tokens: 1200, money: [usd(250_000)], cost_unknown: 1 },
        { prompts: 9, minutes: 1, money: usd(5e6) },
      ),
    ),
  ).toBe(
    "3 of 9 prompts sent · 1,200 tokens · 0.25 USD spent, at most 5.00 USD · 1 prompt at a cost nobody reported · ends after 1 minute",
  );
  expect(usedText(run({}, { money: usd(5e6) }))).toContain("nothing spent, at most 5.00 USD");
});

const open = (more: Partial<OpenWork>): OpenWork => ({
  conflicts: [],
  conditions: [],
  obeyed: [],
  steers: [],
  left_out: [],
  proposed: [],
  changed_nothing: false,
  ...more,
});
const condition = (by: "user" | "reviewer" | "command", met = false) =>
  ({
    condition: { text: by, checked_by: by === "command" ? { by, program: "x", arguments: [] } : { by } },
    met,
  }) as OpenWork["conditions"][number];

it("tells what is for the user from what the checks do", () => {
  expect(
    openText(
      open({ conditions: [condition("user"), condition("reviewer"), condition("command"), condition("user", true)] }),
    ),
  ).toEqual({ forUser: ["2 conditions to judge"], forChecks: 1 });
  expect(openText(open({ changed_nothing: true })).forUser).toEqual(["it changed nothing"]);
  // A condition can still show that nothing had to change.
  expect(openText(open({ changed_nothing: true, conditions: [condition("command")] })).forUser).toEqual([]);
});

it("counts the tasks that an agent proposes, and does not call that nothing", () => {
  const proposed = [{}, {}] as OpenWork["proposed"];
  expect(openText(open({ proposed, changed_nothing: true })).forUser).toEqual(["2 proposed tasks to decide about"]);
});

it("asks about changed conditions before anything is judged by them", () => {
  const all = { conditions: [condition("user"), condition("command")], conditions_before: [], changed_nothing: true };
  expect(openText(open(all))).toEqual({ forUser: ["what it has to meet was changed"], forChecks: 0 });
});

it("names two clashes first, because nothing else is known yet", () => {
  const conflict = {} as OpenWork["conflicts"][number];
  expect(openText(open({ conflicts: [conflict, conflict], conditions: [condition("user")] }))).toEqual({
    forUser: ["2 clashes"],
    forChecks: 0,
  });
});

const wire = { side: "record", now: { record: { record: "wire", value: {} }, revision: "1" } } as unknown as Side;
const gone: Side = { side: "gone" };
const pin = { at: "record", target: { record: "instance", id: "i1" }, field: "D9" } as ConflictAt;

it("offers both wires only where two meet on a pin", () => {
  expect(isPin(pin, [gone, wire])).toBe(true);
  expect(isPin(pin, [gone, gone])).toBe(false);
  expect(placeText(pin, [wire, gone], () => "Uno")).toBe("Wires on pin D9 of Uno");
});

it("shows characters that hide or turn text around", () => {
  expect(sideText({ side: "text", text: "a\u202Eb" })).toBe("a[U+202E]b");
  expect(placeText({ at: "text", path: "a.txt", first_line: 2, last_line: 4 }, [], () => undefined)).toBe(
    "a.txt, lines 2 to 4",
  );
});
