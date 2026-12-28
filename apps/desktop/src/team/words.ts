import type { ConflictAt, Money, OpenWork, RunNow, Side, TaskState } from "@openform/contracts";
import { visible } from "../sessions/visible";

const amount = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
export const moneyText = ({ millionths, currency }: Money) => `${amount.format(millionths / 1e6)} ${currency}`;
const count = (n: number, thing: string) => `${n.toLocaleString("en")} ${thing}${n === 1 ? "" : "s"}`;

export const runStateText: Record<RunNow["state"], string> = {
  going: "Going",
  paused: "Paused",
  stopping: "Stopping",
  ended: "Ended",
};

/** What a run has used and may use. A cost that nobody knows is said, and never taken for nothing. */
export function usedText({ used, budget }: RunNow): string {
  const of = (limit: number | undefined) => (limit === undefined ? "" : ` of ${limit.toLocaleString("en")}`);
  const parts = [`${used.prompts.toLocaleString("en")}${of(budget.prompts)} prompts sent`];
  if (used.tokens) parts.push(`${used.tokens.toLocaleString("en")} tokens`);
  const spent = used.money.map(moneyText).join(" and ");
  if (spent || budget.money)
    parts.push(`${spent || "nothing"} spent${budget.money ? `, at most ${moneyText(budget.money)}` : ""}`);
  if (used.cost_unknown) parts.push(`${count(used.cost_unknown, "prompt")} at a cost nobody reported`);
  if (budget.minutes !== undefined) parts.push(`ends after ${count(budget.minutes, "minute")}`);
  return parts.join(" · ");
}

const records: Record<string, string> = {
  name: "The project's name",
  brief: "The brief",
  up: "Which way is up",
  part: "A part",
  material: "A material",
  requirement: "A requirement",
  task: "A task",
  instance: "A piece",
  joint: "A joint",
  wire: "A wire",
  friction: "A friction value",
  simulation: "A simulation",
  artifact: "A result",
};

const isWire = (side: Side) => side.side === "record" && side.now.record.record === "wire";
/** Two wires on one pin. Only then can both stay. */
export const isPin = (at: ConflictAt, sides: readonly Side[]) =>
  at.at === "record" && at.target.record === "instance" && at.field !== undefined && sides.some(isWire);

export function placeText(at: ConflictAt, sides: readonly Side[], instance: (id: string) => string | undefined) {
  switch (at.at) {
    case "text":
      return `${visible(at.path)}, ${at.first_line === at.last_line ? `line ${at.first_line}` : `lines ${at.first_line} to ${at.last_line}`}`;
    case "file":
      return visible(at.path);
    case "record": {
      const name = "id" in at.target ? instance(at.target.id) : undefined;
      if (isPin(at, sides)) return `Wires on pin ${at.field}${name ? ` of ${name}` : ""}`;
      return `${records[at.target.record] ?? "Something"}${name ? ` (${name})` : ""}${at.field ? `: ${at.field}` : ""}`;
    }
    default:
      return "Something this version of openform does not know";
  }
}

export function sideText(side: Side): string {
  switch (side.side) {
    case "gone":
      return "It is not there.";
    case "text":
      return side.text === "" ? "(no lines)" : visible(side.text);
    case "record":
      return visible(JSON.stringify(side.now.record.value, null, 2));
    case "file":
      return "A file that is not text.";
    default:
      return "This version of openform cannot show it.";
  }
}

/**
 * A command so that it cannot pass for another one: anything but plain words stands in quotes,
 * with a line break written out as `\\n`. Otherwise what follows it could look like a comment.
 */
export const commandText = ({ program, arguments: rest }: { program: string; arguments: readonly string[] }) =>
  [program, ...rest].map((word) => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : visible(JSON.stringify(word)))).join(" ");

/** What still has to come before the work is a part of the project, in a few words. */
export function openText(open: OpenWork): { forUser: string[]; forChecks: number } {
  const unmet = open.conditions.filter((c) => !c.met);
  const judged = unmet.filter((c) => c.condition.checked_by.by !== "command").length;
  const forUser: string[] = [];
  if (open.conflicts.length)
    forUser.push(count(open.conflicts.filter((c) => !c.resolved).length, "clash").replace("clashs", "clashes"));
  // Until the clashes are settled, nothing else is known.
  if (open.conflicts.length) return { forUser, forChecks: 0 };
  const changed = open.conditions_before !== undefined;
  // Nothing is judged or checked by conditions that the user has not agreed to.
  if (changed) forUser.push("what it has to meet was changed");
  if (judged && !changed) forUser.push(`${count(judged, "condition")} to judge`);
  if (open.obeyed.length) forUser.push(`${count(open.obeyed.length, "change")} to agree to`);
  if (open.left_out.length) forUser.push(`${count(open.left_out.length, "file")} not taken`);
  if (open.proposed.length) forUser.push(`${count(open.proposed.length, "proposed task")} to decide about`);
  if (open.changed_nothing && !open.proposed.length && !unmet.length && !changed) forUser.push("it changed nothing");
  return { forUser, forChecks: changed ? 0 : unmet.length - judged };
}

/** What the user can do with a task that nobody works on. */
export const canChoose = (state: TaskState) => ["interrupted", "failed", "cancelled"].includes(state);
export const canDrop = (state: TaskState) => ["queued", "blocked"].includes(state);
