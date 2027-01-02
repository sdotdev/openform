// From a design that an agent handed over to the records of the project, written
// in one change.

import type {
  Instance,
  Joint,
  Part,
  Pin,
  Project,
  ProjectRecord,
  Quantity,
  RecordChange,
  RecordRef,
} from "@openform/contracts";
import { known, recordOf } from "@openform/library";
import { materials } from "@openform/materials";
import { DEFAULT_PRINT } from "@openform/materials/print";
import { shift } from "@openform/twin";
import type { Language } from "../cad/build";
import { changeOf, draftOf, OUTSIDE, withChoice } from "../cad/holding";
import type { Design, DesignJoint, DesignPart, Which } from "./blocks";

/** The setting that says what a camera sees around the product, if the design says. */
const sceneOf = (part: DesignPart): Part["settings"] =>
  part.scene ? { scene: { kind: "word", value: part.scene } } : {};

export interface Shape {
  partId: string;
  name: string;
  code: string;
  /** Without it, part code. */
  language?: Language;
}

export interface Planned {
  records: ProjectRecord[];
  /** Records that are there already and are written again, as they are now. */
  before: ProjectRecord[];
  shapes: Shape[];
}

const same = (words: string) => words.trim().toLowerCase();

/** Those of the requirements that the project does not have in the same words. */
export function newRequirements<R extends { text: string }>(asked: R[], project: Pick<Project, "requirements">): R[] {
  const there = new Set(project.requirements.map((r) => same(r.text)));
  return asked.filter((r) => !there.has(same(r.text)));
}

/** The mass of a printed part. Its shape's figures come when the shape is made. */
function printedAs(print: DesignPart["print"] = {}, project: Project, old?: Part) {
  const was = old?.mass.from === "calculated" ? old.mass : undefined;
  const id = print.material ?? was?.material_id ?? "pla";
  const material = (project.materials ?? []).find((m) => m.id === id) ?? materials.find((m) => m.id === id);
  if (material?.family !== "filament")
    throw new Error(`There is no filament "${id}". Use one such as "pla" or "petg".`);
  const { material: _, ...chosen } = print;
  const none = { state: "unknown" as const, reason: "The shape has not been made yet." };
  const settings = { ...((was?.process.process === "printed" && was.process.settings) || DEFAULT_PRINT), ...chosen };
  return {
    material,
    mass: {
      from: "calculated" as const,
      material_id: material.id,
      process: { process: "printed" as const, settings },
      geometry: was?.geometry ?? { volume: none, centre: none, volume_inertia: none },
      masses: was?.masses ?? [],
    },
  };
}

export const hasShape = (project: Project, partId: string) =>
  project.artifacts.some((a) => a.kind === "shape" && a.about?.record === "part" && a.about.id === partId);

/**
 * The parts of the design that the project has already, by the design's ids: the
 * same name, unless one is another known part than the other. A known board is the
 * same under another name too, so that nobody gets a second one.
 */
export function partsThere(design: Design, project: Project): Map<string, Part> {
  return new Map(
    design.parts.flatMap((part) => {
      const entry = part.known === undefined ? undefined : known(part.known);
      const fits = (p: Part) => !entry || !p.twin_model || p.twin_model === entry.figures.twin_model;
      const named = project.parts.find((p) => same(p.name) === same(part.name) && fits(p));
      const boards =
        entry?.kind === "board" ? project.parts.filter((p) => p.twin_model === entry.figures.twin_model) : [];
      const found = named ?? (boards.length === 1 ? boards[0] : undefined);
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
 * A part that says `move` puts its pieces where `at` says, turned as they are.
 * Nothing else that is there is taken away or changed.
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
    // What is followed counts too: the drive that is there is only named, and must be found.
    design.joints.flatMap(({ piece, on, follows }) => [
      piece.part,
      ...(on === "outside" ? [] : [on.part]),
      ...(follows ? [follows.part] : []),
    ]),
  );
  const there = partsThere(design, project);
  const before: ProjectRecord[] = [];
  const inOrder = new Intl.Collator(undefined, { numeric: true });
  /** The design's pin ids that are another id on the part that is there. */
  const renamed = new Map<string, string>();
  /** Pieces that were moved, with how far. */
  const moved = new Map<string, [number, number, number]>();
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
    const language: Language = entry ? "part code" : (part.language ?? "part code");
    const mark = language === "build123d" ? "#" : "//";
    const code = entry ? entry.shape : part.shape && `${mark} First sketch by ${by}. Not checked.\n${part.shape}\n`;
    // One that has a shape keeps it. One whose shape could not be made last time gets it now.
    const shaped = old && hasShape(project, old.id);
    if (code && !shaped) shapes.push({ partId: id, name, code, ...(language !== "part code" && { language }) });
    // A part that is drawn to be printed is PLA with the ordinary settings, unless the design says otherwise.
    const printed = !entry && !part.bought && (part.print || (code && !old));
    const mass = printed ? printedAs(part.print, project, old) : undefined;
    if (mass && !(project.materials ?? []).some((m) => m.id === mass.material.id))
      if (!records.some((r) => r.record === "material" && r.value.id === mass.material.id))
        records.push({ record: "material", value: mass.material });
    if (old) {
      // A pin with another id but the same label is the same pin.
      for (const pin of pins) {
        const has = old.pins.find((p) => p.id === pin.id) ?? old.pins.find((p) => same(p.label) === same(pin.label));
        if (has) renamed.set(`${part.id} ${pin.id}`, has.id);
      }
      const wired = (pin: Pin) =>
        design.wires.some((w) => [w.from, w.to].some((e) => e.part === part.id && e.pin === pin.id));
      // A known part has all its pins, except one that was drawn by hand before.
      const lacks = pins.filter((pin) => !renamed.has(`${part.id} ${pin.id}`) && (!entry || wired(pin)));
      const count = Math.max(old.count, part.count);
      // Only with the stand-in shape that it gets now: a shape that is there may be one to print.
      const bought = part.bought && code && !shaped && !old.settings.bought;
      const scene = part.scene && !(old.settings.scene?.kind === "word" && old.settings.scene.value === part.scene);
      const source = !old.settings.source && part.source;
      if (lacks.length || count > old.count || bought || mass || scene || source) {
        before.push({ record: "part", value: old });
        const settings = {
          ...old.settings,
          ...(bought && { bought: { kind: "yes" as const, value: true } }),
          ...(scene && sceneOf(part)),
          ...(source && { source: { kind: "word" as const, value: source } }),
        };
        records.push({
          record: "part",
          value: { ...old, count, pins: [...old.pins, ...lacks], settings, ...(mass && { mass: mass.mass }) },
        });
      }
    } else {
      const value: Part = {
        id,
        name,
        count: part.count,
        mass: mass?.mass ?? { from: "supplied", mass: none, centre_of_gravity: none, inertia: none },
        pins,
        joined_pins: [],
        shared_limits: [],
        settings: {
          ...(part.bought && { bought: { kind: "yes" as const, value: true } }),
          ...(part.source && { source: { kind: "word" as const, value: part.source } }),
        },
      };
      const made = entry ? recordOf(entry, id, name, part.count, part.chosen) : value;
      records.push({ record: "part", value: { ...made, settings: { ...made.settings, ...sceneOf(part) } } });
    }
    // A piece is what a wire, a joint or a shape on screen needs. A part that is only on the list needs none.
    if (!entry && !part.shape && !pins.length && !joined.has(part.id) && !(old && part.move)) continue;
    const all = (project.instances ?? [])
      .filter((i) => i.part_id === id)
      .sort((a, b) => inOrder.compare(a.name, b.name))
      .map((i) => i.id);
    // A piece that stands nowhere gets the place that the design gives it now.
    for (const [n, piece] of all.entries()) {
      const at = part.at[n];
      const there = project.instances.find((i) => i.id === piece);
      if (!at || !there || (there.place.state === "known" && !part.move)) continue;
      const to = placed(at);
      const place = there.place.state === "known" ? { ...there.place, at_mm: to.at_mm } : to;
      if (there.place.state === "known") {
        const from = there.place.at_mm;
        const by = to.at_mm.map((v, i) => v - (from[i] as number)) as [number, number, number];
        // Also when it is nothing: a piece that is told to stay is not taken along by what holds it.
        moved.set(piece, by);
        if (by.every((v) => !v)) continue;
      }
      before.push({ record: "instance", value: there });
      records.push({ record: "instance", value: { ...there, place } });
    }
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
    pin_id: renamed.get(`${end.part} ${end.pin}`) ?? end.pin,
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
  // What hangs on a moved piece comes along, and so do the lines that these turn or slide on.
  const along = shift({ ...project, joints: project.joints ?? [] }, moved);
  for (const value of along.instances) {
    // What the design places itself stays where it says.
    if (records.some((r) => r.record === "instance" && r.value.id === value.id)) continue;
    before.push({ record: "instance", value: project.instances.find((i) => i.id === value.id) as Instance });
    records.push({ record: "instance", value });
  }
  for (const value of along.joints) {
    before.push({ record: "joint", value: project.joints.find((j) => j.id === value.id) as Joint });
    records.push({ record: "joint", value });
  }
  for (const joint of inTurn(design.joints)) {
    const redo = design.parts.some((part) => part.id === joint.piece.part && part.move);
    hold(records, before, joint, project, by, newId, (w) => pieces.get(w.part)?.[w.piece - 1], redo);
  }
  return { records, before, shapes };
}

/** What follows another joint comes after it, so that the other is there to be named. */
export function inTurn(joints: DesignJoint[]): DesignJoint[] {
  const key = ({ part, piece }: Which) => `${part} ${piece}`;
  const waiting = new Map(joints.map((j) => [key(j.piece), j]));
  const done: DesignJoint[] = [];
  const add = (joint: DesignJoint) => {
    // Taken out first, so that two that follow each other do not go round.
    if (!waiting.delete(key(joint.piece))) return;
    const first = joint.follows && waiting.get(key(joint.follows));
    if (first) add(first);
    done.push(joint);
  };
  for (const joint of joints) add(joint);
  return done;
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
  redo: boolean,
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
  const old = now.joints.find((j) => j.child === piece?.id);
  // What holds a piece already stays as it is, unless the design says that it moves the part.
  if (!piece || piece.held || (old && !redo)) return;
  const { how, on } = joint;
  // A project with y up has the z of the design as its y, and the y as its z the other way round.
  const yUp = project.manifest.up[1] === 1;
  const at = joint.at && (yUp ? [joint.at[0], joint.at[2], 0 - joint.at[1]] : joint.at);
  const along = joint.along && yUp ? ({ x: "x", y: "z", z: "y" } as const)[joint.along] : joint.along;
  let draft = withChoice(now, draftOf(now, piece, undefined), { by: on === "outside" ? OUTSIDE : (idOf(on) ?? "") });
  const axis = joint.axis && (yUp ? [joint.axis[0], joint.axis[2], 0 - joint.axis[1]] : joint.axis);
  const followed = joint.follows && now.joints.find((j) => j.child === idOf(joint.follows as Which));
  if (joint.follows && (!followed || followed.moves.motion === "fixed")) {
    throw new Error(`${joint.follows.part}: ${piece.name} cannot follow it, because no joint moves it.`);
  }
  if (how === "fixed") draft = { ...draft, how, motor: "" };
  else {
    draft = {
      ...draft,
      how,
      ...(along && { along, other: yUp && joint.along === "y" }),
      ...(axis && { along: "x" as const }),
      ...(at && { at: at.map(String) }),
      ...(joint.lowest !== undefined && { lowest: String(joint.lowest) }),
      ...(joint.highest !== undefined && { highest: String(joint.highest) }),
    };
  }
  const change = changeOf(now, piece, draft);
  if ("wrong" in change) throw new Error(change.wrong);
  // A design only writes. Said aloud, so that whoever asked can take the file out.
  if (old && change.gone.length) {
    throw new Error(
      `${piece.name} is held by a joint. To set it free, delete joints/${old.id}.json, then run "check".`,
    );
  }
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
    record.value.id = old?.id ?? newId();
    if (record.value.moves.motion !== "fixed") {
      if (axis) {
        const long = Math.hypot(...axis);
        record.value.moves.axis = axis.map((v) => v / long) as [number, number, number];
      }
      if (joint.follows && followed) record.value.follows = { joint: followed.id, ratio: joint.follows.ratio };
      for (const end of [record.value.moves.lowest, record.value.moves.highest]) {
        if (end.state === "known") {
          end.evidence = { ...end.evidence, supplied_by: "agent", source: `A first sketch by ${by}` };
        }
      }
    }
    // Said again as it was, it is not written again.
    if (old && JSON.stringify(record.value) === JSON.stringify(old)) continue;
    // A piece that moved has its joint here already, shifted along: one record for each.
    const written = records.findIndex((r) => r.record === "joint" && r.value.id === record.value.id);
    if (written >= 0) records[written] = record;
    else {
      if (old) before.push({ record: "joint", value: old });
      records.push(record);
    }
  }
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
