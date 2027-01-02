// What changed in a project while an agent answered, and how to put it back.
// openform notes the project when a turn starts and compares when it ends, so it
// does not matter how the change was made: by a file the agent wrote, or a card.

import type { Artifact, ArtifactRef, OpenedProject, ProjectRecord, RecordChange, RecordRef } from "@openform/contracts";
import { DEFAULT_PRINT, ESTIMATE } from "@openform/materials/print";

export interface One {
  target: RecordRef;
  /** In words, such as "part Lid". */
  name: string;
}

export interface TurnChange {
  added: One[];
  /** `fields` says which values differ, such as "length: 180 → 240". */
  changed: (One & { was: ProjectRecord; fields?: string[] })[];
  removed: (One & { was: ProjectRecord })[];
  /** The revision of each of them when the turn ended, to see what was changed since. */
  now: Record<string, string>;
  /** Other turns that were at work at the same time. Their changes are listed here too. */
  together?: string[];
  undone?: true;
}

export const keyOf = (target: RecordRef) => ("id" in target ? `${target.record}/${target.id}` : target.record);

interface Held {
  target: RecordRef;
  name: string;
  value: ProjectRecord;
}

/** Every record by its key, but not the tasks: the crew changes those all the time. */
function held({ project }: OpenedProject): Map<string, Held> {
  const all = new Map<string, Held>();
  const put = (value: ProjectRecord, name: string) => {
    const target = (
      typeof value.value === "object" && "id" in value.value
        ? { record: value.record, id: value.value.id }
        : { record: value.record }
    ) as RecordRef;
    all.set(keyOf(target), { target, name, value });
  };
  put({ record: "name", value: project.manifest.name }, "the project's name");
  put({ record: "brief", value: project.brief }, "the Brief");
  put({ record: "up", value: project.manifest.up }, "which way is up");
  put({ record: "software", value: project.manifest.software === true }, "whether it is software alone");
  if (project.dossier) put({ record: "dossier", value: project.dossier }, "the dossier");
  for (const value of project.requirements) put({ record: "requirement", value }, `requirement “${value.text}”`);
  for (const value of project.parts) put({ record: "part", value }, `part ${value.name}`);
  for (const value of project.materials) put({ record: "material", value }, `material ${value.name}`);
  for (const value of project.instances) put({ record: "instance", value }, `piece ${value.name}`);
  for (const value of project.joints) put({ record: "joint", value }, `joint ${value.name}`);
  const pin = ({ instance_id, pin_id }: { instance_id: string; pin_id: string }) =>
    `${project.instances.find((i) => i.id === instance_id)?.name ?? "a piece"} ${pin_id}`;
  for (const value of project.wires) put({ record: "wire", value }, `wire ${pin(value.from)} to ${pin(value.to)}`);
  for (const value of project.friction) put({ record: "friction", value }, "a friction figure");
  for (const value of project.simulations) put({ record: "simulation", value }, `run ${value.name}`);
  for (const value of project.artifacts) put({ record: "artifact", value }, value.name);
  return all;
}

const MANY: Partial<Record<RecordRef["record"], string>> = {
  requirement: "requirements",
  part: "parts",
  instance: "pieces",
  joint: "joints",
  wire: "wires",
  material: "materials",
  friction: "friction figures",
  simulation: "runs",
  artifact: "results",
};

/** One line of what changed: a thing by its name where it is the only one of its sort. */
export function inShort(all: One[]): string {
  // By record, not by name: two things can be called the same.
  const sorts = new Map<string, Map<string, string>>();
  for (const { target, name } of all) {
    // The dossier is what the Brief shows.
    const [sort, key, said] =
      target.record === "dossier" || target.record === "brief"
        ? ["brief", "brief", "the Brief"]
        : [target.record, keyOf(target), name];
    sorts.set(sort, (sorts.get(sort) ?? new Map()).set(key, said));
  }
  return [...sorts]
    .map(([sort, names]) =>
      names.size > 1 ? `${names.size} ${MANY[sort as RecordRef["record"]] ?? sort}` : [...names.values()][0],
    )
    .join(", ");
}

/** As many as are told of for one thing. */
const FIELDS = 4;

/** Which values differ, by their names, with both where they are short enough to read. */
export function fieldsChanged(was: unknown, now: unknown, at: string[] = [], out: string[] = []): string[] {
  if (out.length >= FIELDS || JSON.stringify(was) === JSON.stringify(now)) return out;
  const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  if (object(was) && object(now)) {
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      // Who set a value and when is not what changed about the thing.
      if (key !== "source") fieldsChanged(was[key], now[key], /^\d+$|^value$/.test(key) ? at : [...at, key], out);
    }
    return out;
  }
  const short = (v: unknown) => (typeof v === "number" ? String(Math.round(v * 1000) / 1000) : v);
  const plain = (v: unknown) => typeof v === "number" || (typeof v === "string" && v.length <= 24);
  const name = at.join(" ").replaceAll("_", " ") || "value";
  const said = plain(was) && plain(now) ? `${name}: ${short(was)} → ${short(now)}` : name;
  if (!out.includes(said)) out.push(said);
  return out;
}

const revisions = (all: RecordChange[]) => new Map(all.map((r) => [keyOf(r.target), r.revision ?? ""]));

/** What differs, or nothing when the turn left the project as it was. */
/**
 * What tells one state of each record from another: its revision. A print is told apart by what it
 * is, because openform writes its estimated weight by itself, and that is nobody's change.
 */
function stamps(opened: OpenedProject): Map<string, string> {
  const all = revisions(opened.revisions);
  for (const part of opened.project.parts) {
    const { mass } = part;
    if (mass.from !== "calculated" || mass.process.process !== "printed") continue;
    const process = { ...mass.process, settings: mass.process.settings ?? DEFAULT_PRINT };
    const masses = mass.masses.filter((m) => !(m.mass.state === "known" && m.mass.evidence.source === ESTIMATE));
    all.set(keyOf({ record: "part", id: part.id }), JSON.stringify({ ...part, mass: { ...mass, process, masses } }));
  }
  return all;
}

export function turnChange(before: OpenedProject, after: OpenedProject): TurnChange | undefined {
  const [was, is] = [held(before), held(after)];
  const [then, now] = [stamps(before), stamps(after)];
  const change: TurnChange = { added: [], changed: [], removed: [], now: {} };
  for (const [key, { target, name, value }] of is) {
    const old = was.get(key);
    if (old && then.get(key) === now.get(key)) continue;
    if (old) change.changed.push({ target, name, was: old.value, fields: fieldsChanged(old.value.value, value.value) });
    else change.added.push({ target, name });
    change.now[key] = now.get(key) ?? "";
  }
  for (const [key, { target, name, value }] of was) {
    if (!is.has(key)) change.removed.push({ target, name, was: value });
  }
  return change.added.length || change.changed.length || change.removed.length ? change : undefined;
}

export interface Undo {
  write: ProjectRecord[];
  gone: RecordRef[];
  /** Results that get their earlier version back, as the newest one. */
  restore: ArtifactRef[];
  /** The Brief as it was. It is written by way of its editor. */
  brief?: string;
  /** What was changed again since the turn, and would lose that. */
  since: string[];
  /** What openform cannot bring back. */
  cannot: string[];
}

export function undoOf(change: TurnChange, opened: OpenedProject): Undo {
  const is = held(opened);
  const now = stamps(opened);
  const undo: Undo = { write: [], gone: [], restore: [], since: [], cannot: [] };
  for (const { target, name } of change.added) {
    const key = keyOf(target);
    if (is.has(key) && now.get(key) !== change.now[key]) undo.since.push(name);
  }
  // One that was changed and is gone since would come back.
  for (const { target, name } of change.changed) {
    const key = keyOf(target);
    if (!is.has(key) || now.get(key) !== change.now[key]) undo.since.push(name);
  }
  for (const { target } of change.added) if (is.has(keyOf(target))) undo.gone.push(target);
  for (const { name, was } of change.removed) {
    const key = keyOf({
      record: was.record,
      ...(typeof was.value === "object" && "id" in was.value && { id: was.value.id }),
    } as RecordRef);
    if (is.has(key)) undo.since.push(name);
    if (was.record === "artifact") undo.cannot.push(name);
    else undo.write.push(was);
  }
  for (const { target, name, was } of change.changed) {
    // There is no older version to copy of a result that is gone.
    if (was.record === "artifact" && !is.has(keyOf(target))) undo.cannot.push(name);
    else if (was.record === "brief") undo.brief = was.value;
    else if (was.record !== "artifact") undo.write.push(was);
    else {
      const { id, latest } = was.value as Artifact;
      undo.restore.push({ artifact_id: id, version: latest.version });
    }
  }
  return undo;
}

/** The names of what this turn lists and one of the others lists too. */
export function listedToo(change: TurnChange, others: TurnChange[]): string[] {
  const all = (one: TurnChange) => [...one.added, ...one.changed, ...one.removed];
  const theirs = new Set(others.flatMap((other) => all(other).map((one) => keyOf(one.target))));
  return all(change).flatMap((one) => (theirs.has(keyOf(one.target)) ? [one.name] : []));
}

/** What an answer changed, with what was added from it by a press afterwards. */
export function joined(had: TurnChange | undefined, more: TurnChange): TurnChange {
  // What was undone is gone, so only the new press is there to undo.
  if (!had || had.undone) return more;
  const all = (change: TurnChange) => [...change.added, ...change.changed, ...change.removed];
  const known = new Set(all(had).map((one) => keyOf(one.target)));
  const fresh = <T extends One>(list: T[]) => list.filter((one) => !known.has(keyOf(one.target)));
  return {
    ...had,
    added: [...had.added, ...fresh(more.added)],
    changed: [...had.changed, ...fresh(more.changed)],
    removed: [...had.removed, ...fresh(more.removed)],
    now: { ...had.now, ...more.now },
  };
}
