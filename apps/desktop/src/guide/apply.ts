// From a design that an agent handed over to the records of the project. Only the
// user's press writes them, in one change, and one more takes them out again.

import type { Part, Pin, Project, ProjectRecord, Quantity, RecordChange, RecordRef } from "@openform/contracts";
import { entryOf, known, recordOf } from "@openform/library";
import { changeOf, draftOf, OUTSIDE, withChoice } from "../cad/holding";
import type { Design, DesignJoint } from "./blocks";

export interface Shape {
  partId: string;
  name: string;
  code: string;
}

export interface Planned {
  records: ProjectRecord[];
  /** Records that are there already and are written again, as they are now. */
  before: ProjectRecord[];
  shapes: Shape[];
  /** What goes at the end of the brief. */
  note: string;
}

const same = (words: string) => words.trim().toLowerCase();

/** Those of the requirements that the project does not have in the same words. */
export function newRequirements<R extends { text: string }>(asked: R[], project: Project): R[] {
  const there = new Set(project.requirements.map((r) => same(r.text)));
  return asked.filter((r) => !there.has(same(r.text)));
}

export const hasShape = (project: Project, partId: string) =>
  project.artifacts.some((a) => a.kind === "shape" && a.about?.record === "part" && a.about.id === partId);

/**
 * The parts of the design that the project has already, by the design's ids: the
 * same name, and made from the same known part or from none.
 */
export function partsThere(design: Design, project: Project): Map<string, Part> {
  return new Map(
    design.parts.flatMap((part) => {
      const found = project.parts.find((p) => same(p.name) === same(part.name) && entryOf(p)?.id === part.known);
      return found ? [[part.id, found] as const] : [];
    }),
  );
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

/** A quarter turn about x. Shapes are drawn with z up, and most projects have y up. */
const UPRIGHT: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/**
 * What the design adds. A part that is there already is not added again, unless
 * it is in `again`: it only gets the pieces, pins and wires that it lacks.
 * Nothing that is there is taken away or changed otherwise.
 */
export function planned(
  design: Design,
  by: string,
  project: Project,
  newId: () => string,
  again: ReadonlySet<string> = new Set(),
): Planned {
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
  const there = partsThere(design, project);
  const before: ProjectRecord[] = [];
  const inOrder = new Intl.Collator(undefined, { numeric: true });
  for (const part of design.parts) {
    const old = again.has(part.id) ? undefined : there.get(part.id);
    const id = old?.id ?? newId();
    const name = old?.name ?? free(partNames, part.name);
    const pins: Pin[] = part.pins.map((pin) => ({
      id: pin.id,
      label: pin.label,
      role: pin.role,
      can: [],
      volts: none,
      max_amps: none,
      place: nowhere,
    }));
    const entry = part.known === undefined ? undefined : known(part.known);
    // The library's own code, letter for letter, so that openform still sees which part it is.
    const code = entry ? entry.shape : part.shape && `// First sketch by ${by}. Not checked.\n${part.shape}\n`;
    // One that has a shape keeps it. One whose shape could not be made last time gets it now.
    const shaped = old && hasShape(project, old.id);
    if (code && !shaped) shapes.push({ partId: id, name, code });
    if (old) {
      const lacks = entry ? [] : pins.filter((pin) => !old.pins.some((p) => p.id === pin.id));
      const count = Math.max(old.count, part.count);
      if (lacks.length || count > old.count) {
        before.push({ record: "part", value: old });
        records.push({ record: "part", value: { ...old, count, pins: [...old.pins, ...lacks] } });
      }
    } else {
      const value: Part = {
        id,
        name,
        count: part.count,
        mass: { from: "supplied", mass: none, centre_of_gravity: none, inertia: none },
        pins,
        joined_pins: [],
        shared_limits: [],
        settings: part.bought ? { bought: { kind: "yes", value: true } } : {},
      };
      records.push({ record: "part", value: entry ? recordOf(entry, id, name, part.count, part.chosen) : value });
    }
    // A piece is what a wire, a joint or a shape on screen needs. A part that is only on the list needs none.
    if (!entry && !part.shape && !pins.length && !joined.has(part.id)) continue;
    const all = (project.instances ?? [])
      .filter((i) => i.part_id === id)
      .sort((a, b) => inOrder.compare(a.name, b.name))
      .map((i) => i.id);
    for (let n = all.length; n < part.count; n++) {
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
  type At = { instance_id: string; pin_id: string };
  const ends = (a: At, b: At) => [`${a.instance_id}/${a.pin_id}`, `${b.instance_id}/${b.pin_id}`].sort().join(" ");
  const wired = new Set((project.wires ?? []).map((w) => ends(w.from, w.to)));
  for (const wire of design.wires) {
    const [from, to] = [pinAt(wire.from), pinAt(wire.to)];
    if (wired.has(ends(from, to))) continue;
    wired.add(ends(from, to));
    records.push({ record: "wire", value: { id: newId(), from, to } });
  }
  for (const joint of design.joints) {
    hold(records, before, joint, project, by, newId, (w) => pieces.get(w.part)?.[w.piece - 1]);
  }
  const note = `${design.summary}\n\n(First sketch by ${by}, added by you. Its sizes, parts and wiring are not checked.)`;
  return { records, before, shapes, note };
}

/** Says what holds a piece in the same way as the form in the Model tab does, so that both give the same records. */
function hold(
  records: ProjectRecord[],
  before: ProjectRecord[],
  joint: DesignJoint,
  project: Project,
  by: string,
  newId: () => string,
  idOf: (which: { part: string; piece: number }) => string | undefined,
) {
  // What is there, with what the design has added or written again in its place.
  const over = <T extends { id: string }>(old: T[] | undefined, made: T[]) => [
    ...(old ?? []).filter((o) => !made.some((m) => m.id === o.id)),
    ...made,
  ];
  const now: Project = {
    ...project,
    parts: over(
      project.parts,
      records.flatMap((r) => (r.record === "part" ? [r.value] : [])),
    ),
    instances: over(
      project.instances,
      records.flatMap((r) => (r.record === "instance" ? [r.value] : [])),
    ),
    joints: over(
      project.joints,
      records.flatMap((r) => (r.record === "joint" ? [r.value] : [])),
    ),
  };
  const piece = now.instances.find((i) => i.id === idOf(joint.piece));
  // What holds a piece already stays as it is.
  if (!piece || piece.held || now.joints.some((j) => j.child === piece.id)) return;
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
      if (held >= 0) records[held] = record;
      else {
        before.push({ record: "instance", value: piece });
        records.push(record);
      }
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
  const end = ({ instance_id, pin_id }: Project["wires"][number]["from"]) => {
    const piece = project.instances.find((i) => i.id === instance_id);
    const pin = project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
    return `${piece?.name ?? "a piece"} ${pin?.label ?? pin_id}`;
  };
  const names = new Map<string, string>([
    ...project.requirements.map((r) => [`requirement/${r.id}`, `the requirement “${r.text}”`] as const),
    ...project.parts.map((p) => [`part/${p.id}`, `the part ${p.name}`] as const),
    ...project.instances.map((i) => [`instance/${i.id}`, `the piece ${i.name}`] as const),
    ...project.wires.map((w) => [`wire/${w.id}`, `the wire from ${end(w.from)} to ${end(w.to)}`] as const),
    ...project.joints.map((j) => [`joint/${j.id}`, `the joint ${j.name}`] as const),
    ...project.artifacts.map((a) => [`artifact/${a.id}`, a.name] as const),
  ]);
  return Object.keys(now).flatMap((key) => (was[key] === now[key] ? [] : [names.get(key) ?? "a record"]));
}

/**
 * What takes the records out again, wires and joints first. Also the files that
 * were made for its parts, the shapes of those in `shaped`, which stay, and what
 * was joined since to a piece that goes, or wired to a pin that goes because a
 * part in `before` did not have it.
 */
export function takingBack(
  added: RecordRef[],
  project: Project,
  shaped: string[] = [],
  before: ProjectRecord[] = [],
): RecordRef[] {
  const ids = (record: RecordRef["record"]) =>
    new Set(added.flatMap((a) => (a.record === record && "id" in a ? [a.id] : [])));
  const parts = ids("part");
  const artifacts = project.artifacts.flatMap((a) =>
    a.about?.record === "part" && (parts.has(a.about.id) || (a.kind === "shape" && shaped.includes(a.about.id)))
      ? [{ record: "artifact" as const, id: a.id }]
      : [],
  );
  const pieces = new Set([
    ...ids("instance"),
    ...(project.instances ?? []).filter((i) => parts.has(i.part_id)).map((i) => i.id),
  ]);
  // Each end that will have no pin, as "instance/pin".
  const lost = new Set(
    before.flatMap((record) => {
      if (record.record !== "part") return [];
      const old = record.value;
      const now = project.parts.find((p) => p.id === old.id);
      const gone = (now?.pins ?? []).filter((pin) => !old.pins.some((p) => p.id === pin.id));
      return (project.instances ?? [])
        .filter((i) => i.part_id === old.id)
        .flatMap((i) => gone.map((pin) => `${i.id}/${pin.id}`));
    }),
  );
  const goes = (end: { instance_id: string; pin_id: string }) =>
    pieces.has(end.instance_id) || lost.has(`${end.instance_id}/${end.pin_id}`);
  const on: RecordRef[] = [
    ...(project.instances ?? [])
      .filter((i) => pieces.has(i.id))
      .map((i) => ({ record: "instance" as const, id: i.id })),
    ...(project.wires ?? [])
      .filter((w) => goes(w.from) || goes(w.to))
      .map((w) => ({ record: "wire" as const, id: w.id })),
    ...(project.joints ?? [])
      .filter((j) => pieces.has(j.parent) || pieces.has(j.child))
      .map((j) => ({ record: "joint" as const, id: j.id })),
  ];
  const all = [...added, ...on.filter((o) => !added.some((a) => JSON.stringify(a) === JSON.stringify(o)))];
  const order = ["wire", "joint", "instance", "part", "requirement"];
  return [
    ...artifacts,
    ...all.filter((a) => order.includes(a.record)).sort((a, b) => order.indexOf(a.record) - order.indexOf(b.record)),
  ];
}
