import type { AnyShape, Solid } from "replicad";
import type { Engine } from "./engine.ts";
import { Refused } from "./refused.ts";
import { type BodyNote, readNotes } from "./step-notes.ts";
import type { Body, Opened, Point } from "./wire.ts";

/** Reads the solid bodies of a STEP file. Loose surfaces and lines are named, but not measured, because they make a part look larger. */
export function openStep(engine: Engine, bytes: Uint8Array, unit_mm: number | undefined): Opened {
  const { oc, cad, keep } = engine;
  const name = "/in.step";
  oc.FS.writeFile(name, bytes);
  const reader = keep.it(new oc.STEPControl_Reader());
  try {
    if (String(reader.ReadFile(name)) !== "IFSelect_RetDone") {
      throw new Refused("This is not a STEP file that can be read, or part of it is missing.");
    }
  } finally {
    oc.FS.unlink(name);
  }
  reader.TransferRoots(keep.it(new oc.Message_ProgressRange()));
  const all = keep.it(reader.OneShape());
  const notes = readNotes(bytes);
  if (all.IsNull()) throw new Refused("This STEP file has no shapes in it.");
  const { solids } = cad.cast(all) as InstanceType<typeof cad.Compound>;
  if (!solids.length) throw new Refused("This STEP file has no solid body in it, only loose surfaces or lines.");

  const unit = notes.units[0] ?? (unit_mm ? { name: `${unit_mm} mm`, mm: unit_mm } : null);
  // Without a unit in the file, the engine takes its numbers for mm.
  const factor = notes.units.length ? 1 : (unit_mm ?? null);
  const [note, missing] = match(engine, reader, solids, notes.bodies);
  const bodies = solids.map((solid): Body => {
    const { part = null, name = null, colours = [] } = note.get(solid) ?? {};
    const { closed, faults } = inspect(engine, solid);
    const lost = notes.units.length > 0 && note.get(solid)?.unit === null;
    if (lost) faults.push("The file does not say which unit this body is in, so it has no size.");
    const scale = lost ? null : factor;
    const volume = cad.measureVolume(solid);
    if (closed && !(volume > 0))
      faults.push("It is inside out, so it has no volume. Repair it in the CAD program it came from.");
    return {
      part,
      name,
      colours,
      size_mm: scale === null ? null : (sizeOf([solid]).map((x) => x * scale) as Point),
      volume_mm3: scale !== null && closed && volume > 0 ? volume * scale ** 3 : null,
      closed,
      faults,
    };
  });
  const not_read = [...notes.not_read];
  const loose = count(engine, all, "TopAbs_FACE", "TopAbs_SOLID");
  if (loose) not_read.unshift(`${loose} loose ${loose === 1 ? "surface" : "surfaces"} that no body holds.`);
  if (missing.length) {
    const names = [...new Set(missing.map((n) => n.name ?? n.part ?? "a body without a name"))].slice(0, 5).join(", ");
    not_read.unshift(
      `${missing.length} ${missing.length === 1 ? "body" : "bodies"} that could not be made solid, often because the surface has gaps: ${names}.`,
    );
  }
  const unclear = errorsIn(engine, reader);
  if (unclear) {
    not_read.unshift(
      `${unclear} ${unclear === 1 ? "entry" : "entries"} in the file that the CAD engine did not understand. If the file is damaged, the part may be wrong.`,
    );
  }
  if (notes.units.length > 1) {
    not_read.push(`That it mixes units: ${notes.units.map((u) => u.name).join(" and ")}. All sizes are in mm.`);
  }
  const size = sizeOf(solids).map((x) => x / (notes.units[0]?.mm ?? 1)) as Point;
  return { format: "STEP", unit, size, bodies, not_read };
}

function sizeOf(solids: Solid[]): Point {
  const boxes = solids.map((s) => s.boundingBox.bounds);
  return [0, 1, 2].map(
    (k) =>
      Math.max(...boxes.map(([, high]) => high[k] as number)) - Math.min(...boxes.map(([low]) => low[k] as number)),
  ) as Point;
}

type Reader = InstanceType<Engine["oc"]["STEPControl_Reader"]>;

/** Which body in the file each solid was made from, and the bodies that gave none. */
function match(
  { oc, keep }: Engine,
  reader: Reader,
  solids: Solid[],
  notes: BodyNote[],
): [Map<Solid, BodyNote>, BodyNote[]] {
  const model = keep.it(reader.StepModel());
  const nowhere = keep.it(new oc.TopLoc_Location());
  // Copies of a body share its surfaces, and only stand elsewhere.
  const key = (shape: AnyShape["wrapped"]) =>
    oc.ReplicadShapeHasher.HashCode(keep.it(shape.Located(nowhere, false)), 2 ** 31 - 1);
  const waiting = new Map<number, Solid[]>();
  for (const solid of solids) {
    const at = key(solid.wrapped);
    waiting.set(at, [...(waiting.get(at) ?? []), solid]);
  }
  const found = new Map<Solid, BodyNote>();
  const missing: BodyNote[] = [];
  // Most often an entry has the same place in the engine as in the file, but the engine may move some.
  let places: Map<number, number> | undefined;
  const entryAt = (place: number) => (place > model.NbEntities() ? undefined : keep.it(model.Value(place)));
  const find = ({ id, place }: BodyNote) => {
    const entry = entryAt(place);
    if (entry && model.IdentLabel(entry) === id) return entry;
    places ??= new Map(
      Array.from({ length: model.NbEntities() }, (_, at) => {
        const one = model.Value(at + 1);
        const label = model.IdentLabel(one);
        one.delete();
        return [label, at + 1];
      }),
    );
    const moved = places.get(id);
    return moved === undefined ? undefined : entryAt(moved);
  };
  for (const note of notes) {
    const entity = find(note);
    if (!entity) {
      missing.push(note);
      continue;
    }
    // It was made already, so this only hands it out again.
    reader.ClearShapes();
    if (!reader.TransferEntity(entity, keep.it(new oc.Message_ProgressRange()))) {
      missing.push(note);
      continue;
    }
    const made = keep.it(reader.Shape(1));
    const same = (waiting.get(key(made)) ?? []).filter((solid) => solid.wrapped.IsPartner(made));
    for (const solid of same) found.set(solid, note);
    if (!same.length) missing.push(note);
  }
  // A solid without a note may be one of these after a repair, so then nobody can say.
  return [found, found.size < solids.length ? [] : missing];
}

function errorsIn({ keep }: Engine, reader: Reader): number {
  const model = keep.it(reader.StepModel());
  let found = 0;
  for (let at = model.NbEntities(); at > 0; at--) if (model.IsErrorEntity(at)) found++;
  return found;
}

function inspect({ oc, keep }: Engine, solid: Solid): { closed: boolean; faults: string[] } {
  const shells = keep.it(new oc.TopExp_Explorer(solid.wrapped, "TopAbs_SHELL", "TopAbs_SHAPE"));
  let closed = shells.More();
  for (; shells.More(); shells.Next()) closed &&= oc.BRep_Tool.IsClosed(keep.it(shells.Current()));
  const faults: string[] = [];
  if (!closed) faults.push("Its surface has gaps, so it has no volume. Repair it in the CAD program it came from.");
  else if (!keep.it(new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false)).IsValid()) {
    faults.push("Some of its surfaces do not fit together exactly, so figures may be a little off.");
  }
  return { closed, faults };
}

function count({ oc, keep }: Engine, all: AnyShape["wrapped"], what: "TopAbs_FACE", outside: "TopAbs_SOLID"): number {
  const each = keep.it(new oc.TopExp_Explorer(all, what, outside));
  let found = 0;
  for (; each.More(); each.Next()) found++;
  return found;
}
