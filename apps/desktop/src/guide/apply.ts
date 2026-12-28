// From a design that an agent handed over to the records of the project. Only the
// user's press writes them, in one change, and one more takes them out again.

import type { Part, Pin, Project, ProjectRecord, Quantity, RecordChange, RecordRef } from "@openform/contracts";
import { known, recordOf } from "@openform/library";
import { changeOf, draftOf, OUTSIDE, withChoice } from "../cad/holding";
import type { Design, DesignJoint } from "./blocks";

export interface Shape {
  partId: string;
  name: string;
  code: string;
}

export interface Planned {
  records: ProjectRecord[];
  shapes: Shape[];
  /** What goes at the end of the brief. */
  note: string;
}

const free = (taken: Set<string>, name: string) => {
  for (let n = 1; ; n++) {
    const made = n === 1 ? name : `${name} ${n}`;
    if (!taken.has(made.toLowerCase())) {
      taken.add(made.toLowerCase());
      return made;
    }
  }
};

/** Those that the project does not have in the same words already. */
export function newRequirements<T extends { text: string }>(asked: T[], project: Project): T[] {
  const there = new Set(project.requirements.map((r) => r.text.trim().toLowerCase()));
  return asked.filter((r) => !there.has(r.text.trim().toLowerCase()));
}

/** A quarter turn about x. Shapes are drawn with z up, and most projects have y up. */
const UPRIGHT: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

export function planned(design: Design, by: string, project: Project, newId: () => string): Planned {
  const unknown = (reason: string) => ({ state: "unknown", reason }) as const;
  const none: Quantity = unknown(`In a first sketch by ${by}. Nobody has checked or measured it.`);
  const nowhere = unknown(`In a first sketch by ${by}. Nobody has said yet where it is.`);
  const records: ProjectRecord[] = newRequirements(design.requirements, project).map((r) => ({
    record: "requirement",
    value: { id: newId(), text: r.text, priority: r.priority },
  }));
  const shapes: Shape[] = [];
  const partNames = new Set(project.parts.map((p) => p.name.toLowerCase()));
  const pieceNames = new Set((project.instances ?? []).map((i) => i.name.toLowerCase()));
  const yUp = project.manifest.up[1] === 1;
  const placed = ([x, y, z]: [number, number, number]) =>
    ({
      state: "known",
      at_mm: (yUp ? [x, z, 0 - y] : [x, y, z]) as [number, number, number],
      turn: yUp ? UPRIGHT : ([0, 0, 0, 1] as [number, number, number, number]),
    }) as const;
  /** By the part's id in the design, one for each piece. */
  const pieces = new Map<string, string[]>();
  const joined = new Set(
    design.joints.flatMap(({ piece, on }) => (on === "outside" ? [piece.part] : [piece.part, on.part])),
  );
  for (const part of design.parts) {
    const id = newId();
    const name = free(partNames, part.name);
    const pins: Pin[] = part.pins.map((pin) => ({
      id: pin.id,
      label: pin.label,
      role: pin.role,
      can: [],
      volts: none,
      max_amps: none,
      place: nowhere,
    }));
    const value: Part = {
      id,
      name,
      count: part.count,
      mass: { from: "supplied", mass: none, centre_of_gravity: none, inertia: none },
      pins,
      joined_pins: [],
      shared_limits: [],
      settings: {},
    };
    const entry = part.known === undefined ? undefined : known(part.known);
    records.push({ record: "part", value: entry ? recordOf(entry, id, name, part.count, part.chosen) : value });
    // The library's own code, letter for letter, so that openform still sees which part it is.
    if (entry) shapes.push({ partId: id, name, code: entry.shape });
    else if (part.shape)
      shapes.push({ partId: id, name, code: `// First sketch by ${by}. Not checked.\n${part.shape}\n` });
    // A piece is what a wire, a joint or a shape on screen needs. A part that is only on the list needs none.
    if (!entry && !part.shape && !pins.length && !joined.has(part.id)) continue;
    const all: string[] = [];
    for (let n = 0; n < part.count; n++) {
      const piece = newId();
      const at = part.at[n];
      all.push(piece);
      records.push({
        record: "instance",
        value: {
          id: piece,
          part_id: id,
          name: free(pieceNames, part.count === 1 ? name : `${name} ${n + 1}`),
          place: at ? placed(at) : nowhere,
          held: false,
        },
      });
    }
    pieces.set(part.id, all);
  }
  const pinAt = (end: { part: string; piece: number; pin: string }) => ({
    instance_id: pieces.get(end.part)?.[end.piece - 1] as string,
    pin_id: end.pin,
  });
  for (const wire of design.wires) {
    records.push({ record: "wire", value: { id: newId(), from: pinAt(wire.from), to: pinAt(wire.to) } });
  }
  for (const joint of design.joints) hold(records, joint, project, by, newId, (w) => pieces.get(w.part)?.[w.piece - 1]);
  const note = `${design.summary}\n\n(First sketch by ${by}, added by you. Its sizes, parts and wiring are not checked.)`;
  return { records, shapes, note };
}

/** Says what holds a piece in the same way as the form in the Model tab does, so that both give the same records. */
function hold(
  records: ProjectRecord[],
  joint: DesignJoint,
  project: Project,
  by: string,
  newId: () => string,
  idOf: (which: { part: string; piece: number }) => string | undefined,
) {
  const now: Project = {
    ...project,
    parts: records.flatMap((r) => (r.record === "part" ? [r.value] : [])),
    instances: records.flatMap((r) => (r.record === "instance" ? [r.value] : [])),
    joints: records.flatMap((r) => (r.record === "joint" ? [r.value] : [])),
  };
  const piece = now.instances.find((i) => i.id === idOf(joint.piece));
  if (!piece) return;
  const { how, on } = joint;
  // A project with y up has the z of the design as its y, and the y as its z the other way round.
  const yUp = project.manifest.up[1] === 1;
  const at = joint.at && (yUp ? [joint.at[0], joint.at[2], 0 - joint.at[1]] : joint.at);
  const along = joint.along && yUp ? ({ x: "x", y: "z", z: "y" } as const)[joint.along] : joint.along;
  let draft = withChoice(now, draftOf(now, piece, undefined), { by: on === "outside" ? OUTSIDE : (idOf(on) ?? "") });
  if (how === "fixed") draft = { ...draft, how, motor: "" };
  else {
    draft = {
      ...draft,
      how,
      ...(along && { along, other: yUp && joint.along === "y" }),
      ...(at && { at: at.map(String) }),
      ...(joint.lowest !== undefined && { lowest: String(joint.lowest) }),
      ...(joint.highest !== undefined && { highest: String(joint.highest) }),
    };
  }
  const change = changeOf(now, piece, draft);
  if ("wrong" in change) throw new Error(change.wrong);
  for (const record of change.write) {
    if (record.record === "instance") {
      const held = records.findIndex((r) => r.record === "instance" && r.value.id === record.value.id);
      records[held] = record;
      continue;
    }
    if (record.record !== "joint") continue;
    record.value.id = newId();
    if (record.value.moves.motion !== "fixed") {
      for (const end of [record.value.moves.lowest, record.value.moves.highest]) {
        if (end.state === "known") {
          end.evidence = { ...end.evidence, supplied_by: "agent", source: `A first sketch by ${by}` };
        }
      }
    }
    records.push(record);
  }
}

/** The design without the parts that the user left out, and without their wires. */
export function without(design: Design, left: ReadonlySet<string>): Design {
  return {
    ...design,
    parts: design.parts.filter((p) => !left.has(p.id)),
    wires: design.wires.filter((w) => !left.has(w.from.part) && !left.has(w.to.part)),
    joints: design.joints.filter((j) => !left.has(j.piece.part) && (j.on === "outside" || !left.has(j.on.part))),
  };
}

/** A wire in words, such as "GP2 of Board to 1 of Key switch 3". */
export function wireWords(design: Design, { from, to }: Design["wires"][number]): string {
  const end = ({ part, piece, pin }: Design["wires"][number]["from"]) => {
    const found = design.parts.find((p) => p.id === part);
    const label = found?.pins.find((p) => p.id === pin)?.label ?? pin;
    return `${label} of ${found?.name ?? part}${(found?.count ?? 1) > 1 ? ` ${piece}` : ""}`;
  };
  return `${end(from)} to ${end(to)}`;
}

/** What holds a piece in words, such as "Arm turns on Small servo". */
export function jointWords(design: Design, { piece, on, how, lowest, highest }: DesignJoint): string {
  const name = ({ part, piece }: { part: string; piece: number }) => {
    const found = design.parts.find((p) => p.id === part);
    return `${found?.name ?? part}${(found?.count ?? 1) > 1 ? ` ${piece}` : ""}`;
  };
  const verb = { fixed: "is fixed to", turns: "turns on", slides: "slides on" }[how];
  const unit = how === "turns" ? "°" : " mm";
  const ends =
    lowest !== undefined && highest !== undefined
      ? `, from ${lowest}${unit} to ${highest}${unit}`
      : lowest !== undefined
        ? `, not below ${lowest}${unit}`
        : highest !== undefined
          ? `, not above ${highest}${unit}`
          : "";
  return `${name(piece)} ${verb} ${on === "outside" ? "something outside the product" : name(on)}${ends}`;
}

/** Each record as it is now, to tell later whether it was changed. */
export function revisionsOf(targets: RecordRef[], revisions: RecordChange[]): Record<string, string> {
  const wanted = new Set(targets.flatMap((t) => ("id" in t ? [`${t.record}/${t.id}`] : [])));
  return Object.fromEntries(
    revisions.flatMap(({ target, revision }) => {
      const key = "id" in target ? `${target.record}/${target.id}` : "";
      return wanted.has(key) && revision ? [[key, revision]] : [];
    }),
  );
}

/** What has been changed or added among them since `was` was noted, in words. */
export function changedSince(was: Record<string, string>, now: Record<string, string>, project: Project): string[] {
  const names = new Map<string, string>([
    ...project.requirements.map((r) => [`requirement/${r.id}`, `the requirement “${r.text}”`] as const),
    ...project.parts.map((p) => [`part/${p.id}`, `the part ${p.name}`] as const),
    ...project.instances.map((i) => [`instance/${i.id}`, `the piece ${i.name}`] as const),
    ...project.wires.map((w) => [`wire/${w.id}`, "a wire"] as const),
    ...project.joints.map((j) => [`joint/${j.id}`, `the joint ${j.name}`] as const),
    ...project.artifacts.map((a) => [`artifact/${a.id}`, a.name] as const),
  ]);
  return Object.keys(now).flatMap((key) => (was[key] === now[key] ? [] : [names.get(key) ?? "a record"]));
}

/** What takes the records out again, wires and joints first. Also the files that were made for its parts. */
export function takingBack(added: RecordRef[], project: Project): RecordRef[] {
  const ids = (record: RecordRef["record"]) =>
    new Set(added.flatMap((a) => (a.record === record && "id" in a ? [a.id] : [])));
  const parts = ids("part");
  const artifacts = project.artifacts.flatMap((a) =>
    a.about?.record === "part" && parts.has(a.about.id) ? [{ record: "artifact" as const, id: a.id }] : [],
  );
  const order = ["wire", "joint", "instance", "part", "requirement"];
  return [
    ...artifacts,
    ...added.filter((a) => order.includes(a.record)).sort((a, b) => order.indexOf(a.record) - order.indexOf(b.record)),
  ];
}
