// From a design that an agent handed over to the records of the project. Only the
// user's press writes them, in one change, and one more takes them out again.

import type { Part, Pin, Project, ProjectRecord, Quantity, RecordRef } from "@openform/contracts";
import type { Design } from "./blocks";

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

/** A quarter turn about x. Shapes are drawn with z up, and most projects have y up. */
const UPRIGHT: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

export function planned(design: Design, by: string, project: Project, newId: () => string): Planned {
  const unknown = (reason: string) => ({ state: "unknown", reason }) as const;
  const none: Quantity = unknown(`In a first sketch by ${by}. Nobody has checked or measured it.`);
  const nowhere = unknown(`In a first sketch by ${by}. Nobody has said yet where it is.`);
  const records: ProjectRecord[] = design.requirements.map((r) => ({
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
    records.push({ record: "part", value });
    if (part.shape) shapes.push({ partId: id, name, code: `// First sketch by ${by}. Not checked.\n${part.shape}\n` });
    // A piece is what a wire or a shape on screen needs. A part that is only on the list needs none.
    if (!part.shape && !pins.length) continue;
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
  const note = `${design.summary}\n\n(First sketch by ${by}, added by you. Its sizes, parts and wiring are not checked.)`;
  return { records, shapes, note };
}

/** What takes the records out again, wires first. Also the files that were made for its parts. */
export function takingBack(added: RecordRef[], project: Project): RecordRef[] {
  const ids = (record: RecordRef["record"]) =>
    new Set(added.flatMap((a) => (a.record === record && "id" in a ? [a.id] : [])));
  const parts = ids("part");
  const artifacts = project.artifacts.flatMap((a) =>
    a.about?.record === "part" && parts.has(a.about.id) ? [{ record: "artifact" as const, id: a.id }] : [],
  );
  const order = ["wire", "instance", "part", "requirement"];
  return [
    ...artifacts,
    ...added.filter((a) => order.includes(a.record)).sort((a, b) => order.indexOf(a.record) - order.indexOf(b.record)),
  ];
}
