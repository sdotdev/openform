// What the screen says about changes that openform did not take over. Nobody knows who
// made them: the agent that was working, or the user in an editor or with git.
import type { NotTaken, OpenedProject, ProjectRecord, RecordRef } from "@openform/contracts";

export const whyText: Record<NotTaken, string> = {
  goals: "openform kept what you asked for as it was.",
  figures:
    "Figures in it said that they came from you, a maker, a published source or openform. openform took the rest and marked those figures as from outside.",
  result: "openform kept the result as it was, because earlier versions stay as they were made.",
  does_not_fit: "It did not fit together with the rest without something that was not taken over.",
};

const kinds: Record<RecordRef["record"], string> = {
  name: "The project's name",
  brief: "The brief",
  dossier: "The write-up in the brief",
  up: "The way up",
  software: "Software only",
  part: "Part",
  material: "Material",
  requirement: "Requirement",
  task: "Task",
  instance: "Piece",
  joint: "Joint",
  wire: "Wire",
  friction: "Friction",
  simulation: "Simulation",
  artifact: "Result",
};

const field = (value: unknown, name: string) =>
  typeof value === "object" && value !== null && name in value ? (value as Record<string, unknown>)[name] : undefined;

/** What it is about, by its name when it has one. */
export function nameOf(target: RecordRef, records: (ProjectRecord | undefined)[]) {
  const kind = kinds[target.record];
  if (!("id" in target)) return kind;
  for (const record of records) {
    const name = ["name", "title", "text"].map((n) => field(record?.value, n)).find((n) => typeof n === "string" && n);
    if (name) return `${kind} “${name}”`;
  }
  return `${kind} “${target.id}”`;
}

export const agentsWere = (names: string[]) =>
  names.length
    ? `while ${names.join(" and ")} ${names.length > 1 ? "were" : "was"} working`
    : "while an agent was working";

export interface Difference {
  field: string;
  now: string;
  written: string;
}

const MISSING = "nothing";

/** Every field that the two say differently, in the words of the file. */
export function differences(now: ProjectRecord | undefined, written: ProjectRecord | undefined): Difference[] {
  const all: Difference[] = [];
  const say = (value: unknown) =>
    value === undefined || value === null || value === ""
      ? MISSING
      : typeof value === "object"
        ? Array.isArray(value) && value.length === 0
          ? MISSING
          : JSON.stringify(value)
        : String(value);
  const walk = (path: string[], a: unknown, b: unknown) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (typeof a === "object" && typeof b === "object" && a && b && Array.isArray(a) === Array.isArray(b)) {
      for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
        walk(
          [...path, Array.isArray(a) ? String(Number(name) + 1) : name.replaceAll("_", " ")],
          field(a, name),
          field(b, name),
        );
      }
      return;
    }
    // A part's value is often named as the part's field is: "mass › mass" says it once.
    const name = path.filter((step, at) => step !== path[at - 1]).join(" › ");
    all.push({ field: name.charAt(0).toUpperCase() + name.slice(1), now: say(a), written: say(b) });
  };
  walk([], now?.value, written?.value);
  return all;
}

/** The project's record of that name, as the screen has it. */
export const isSame = (a: RecordRef, b: RecordRef) =>
  a.record === b.record && ("id" in a ? a.id : "") === ("id" in b ? b.id : "");

export const mayDecide = (opened: OpenedProject | undefined) => opened?.access.mode === "read_write";
