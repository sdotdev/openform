import type { AnyShape, Solid } from "replicad";
import type { Engine } from "./engine.ts";
import { around, moved } from "./fit.ts";
import { draw, fromStl, meshOf, pick } from "./make.ts";
import {
  glbTriangles,
  light,
  type Mesh,
  measure,
  placer,
  type Standing,
  stlTriangles,
  type Triangles,
  threeMfTriangles,
  trianglesOf,
  upright,
  write3mf,
  writeGlb,
  writeStl,
} from "./mesh-files.ts";
import { readStep } from "./open-step.ts";
import { isPart21 } from "./part21.ts";
import { Refused } from "./refused.ts";
import { steady } from "./steady.ts";
import type { Exported, Format, Jobs, Point, View } from "./wire.ts";

/** Goes up when the same parts would give other files. */
const VERSION = "1";
/** How far the triangles may be from the true surface, in mm: for a printer, and for a picture. */
const FINE_MM = 0.02;
const FINE_TURN = 0.3;
const PICTURE = { mesh_mm: 0.1, turn: 0.3 };
/** An STL file with these is 50 MB, which is what the app takes in one file. */
const MOST = 1_000_000;
/** Coarser than this the triangles would be another shape. */
const COARSEST_MM = 0.5;
/** For a part without a material or a colour of its own. */
const GREY = "#b4bcc6";
/** A STEP file holds more digits than anyone can make, and a size can still come back different by the last of them. */
const STEP_MM = 1e-4;
/** The other files round their numbers, by a tenth of this at most in a part of 1 m. */
const ROUNDED_MM = 1e-3;

interface Part {
  name: string;
  colour: string | null;
  /** Missing for a part that is only triangles. */
  solids?: Solid[];
  volume?: number;
  /** For a printer, no further from the true surface than this. */
  mesh(mm: number): Mesh;
  /** For a picture, with the colours of the file. */
  view(): View;
}

/** Writes parts to a file for other programs, reads it again, and refuses to hand it out when it has other sizes. */
export async function exportTo(ready: () => Promise<Engine>, ask: Jobs["export"]["ask"]): Promise<Exported> {
  const { format, up = [0, 1, 0] } = ask;
  const parts: (Part | string)[] = [];
  for (const part of ask.parts) parts.push(await read(ready, part, format));
  const left_out: Exported["left_out"] = [];
  const used: Part[] = [];
  const pieces: Standing[] = [];
  for (const piece of ask.pieces) {
    const part = parts[piece.part];
    if (part === undefined) throw new Refused("A piece belongs to a part that was not given.");
    if (![...piece.at_mm, ...piece.turn].every(Number.isFinite) || !Math.hypot(...piece.turn))
      throw new Refused("A piece has a place that is not possible.");
    if (typeof part === "string") {
      left_out.push({ piece: piece.name, why: part });
      continue;
    }
    if (!used.includes(part)) used.push(part);
    pieces.push({ ...piece, part: used.indexOf(part) });
  }
  if (!pieces.length) throw new Refused(left_out[0]?.why ?? "There is nothing to write.");
  const made = format === "step" ? asStep(await ready(), used, pieces) : asTriangles(format, used, pieces, up);
  const { bytes, meant, back, mesh_mm } = made;
  same(meant, back, mesh_mm === null ? STEP_MM : ROUNDED_MM);
  return {
    tool: { name: "openform export", version: VERSION },
    bytes,
    size_mm: back.max.map((v, i) => v - (back.min[i] as number)) as Point,
    volume_mm3: back.volume,
    triangles: back.count ?? null,
    mesh_mm,
    left_out,
  };
}

/** A part as this format needs it, or why it cannot be in the file. */
async function read(ready: () => Promise<Engine>, part: Jobs["export"]["ask"]["parts"][number], format: Format) {
  const { name, colour = null, bytes } = part;
  try {
    if (!isPart21(bytes)) {
      if (format === "step") return "Only its triangles are known (STL), and STEP needs its true surfaces.";
      const { solid, view } = fromStl(part).shapes;
      return { name, colour, mesh: () => solid, view: () => view };
    }
    const engine = await ready();
    const { file, solids, scale } = pick(engine, part);
    const own = scale === 1 ? solids : solids.map((solid) => moved(engine, solid, { scale }));
    return {
      name,
      colour: file.note.get(solids[0] as Solid)?.colours[0] ?? colour,
      solids: own,
      volume: volumeOf(engine, own),
      mesh: (mm: number) => meshOf(solids, scale, mm, FINE_TURN),
      view: () => draw(engine, file, solids, scale, PICTURE),
    };
  } catch (error) {
    if (error instanceof Refused && !error.broken) return error.message;
    throw error;
  }
}

interface Box {
  min: Point;
  max: Point;
  volume: number;
  count?: number;
}

interface Written {
  bytes: Uint8Array;
  /** What the file should hold, worked out from the parts. */
  meant: Box;
  /** What it holds, worked out from the file. */
  back: Box;
  mesh_mm: number | null;
}

function asStep(engine: Engine, parts: Part[], pieces: Standing[]): Written {
  const { cad } = engine;
  const holding = (solids: Solid[]): Box => ({ ...around(solids), volume: volumeOf(engine, solids) });
  const placed = pieces.map(({ part, at_mm, turn }) =>
    ((parts[part] as Part).solids ?? []).map((solid) => moved(engine, solid, { at_mm, turn })),
  );
  // Measured before they are put together, because that uses them up.
  const meant = holding(placed.flat());
  const shapes = pieces.map(({ name, part }, at) => {
    const { colour } = parts[part] as Part;
    const own = placed[at] as Solid[];
    const [first] = own;
    const shape = own.length === 1 && first ? first : cad.makeCompound(own);
    return { shape, name, color: colour ?? GREY };
  });
  const bytes = stepBytes(engine, shapes);
  return { bytes, meant, back: holding(readStep(engine, bytes, undefined).solids), mesh_mm: null };
}

function volumeOf({ oc, keep }: Engine, solids: Solid[]): number {
  return solids.reduce((sum, solid) => {
    const one = keep.it(new oc.GProp_GProps());
    oc.BRepGProp.VolumeProperties(solid.wrapped, one, true, false, false);
    return sum + one.Mass();
  }, 0);
}

/** As `exportSTEP` of replicad does it, but that one makes every colour too bright. */
function stepBytes({ oc, keep }: Engine, shapes: { shape: AnyShape; name: string; color: string }[]): Uint8Array {
  const text = (said: string) => keep.it(new oc.TCollection_ExtendedString(said, true));
  const doc = keep.it(new oc.TDocStd_Document(text("XmlOcaf")));
  oc.XCAFDoc_ShapeTool.SetAutoNaming(false);
  const root = keep.it(doc.Main());
  const [tree, colours] = [
    keep.it(oc.XCAFDoc_DocumentTool.ShapeTool(root)),
    keep.it(oc.XCAFDoc_DocumentTool.ColorTool(root)),
  ];
  for (const { shape, name, color } of shapes) {
    const label = keep.it(tree.NewShape());
    tree.SetShape(label, shape.wrapped);
    oc.TDataStd_Name.Set(label, text(name));
    // The engine counts in light, and not as a screen does.
    const paint = keep.it(new oc.Quantity_ColorRGBA(...light(color), 1));
    colours.SetColor(label, paint, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
  }
  tree.UpdateAssemblies();
  const name = "/out.step";
  const session = keep.it(new oc.XSControl_WorkSession());
  const writer = keep.it(new oc.STEPCAFControl_Writer(session, false));
  writer.SetColorMode(true);
  writer.SetNameMode(true);
  oc.Interface_Static.SetCVal("xstep.cascade.unit", "MM");
  oc.Interface_Static.SetCVal("write.step.unit", "MM");
  oc.Interface_Static.SetIVal("write.step.assembly", 2);
  oc.Interface_Static.SetIVal("write.step.schema", 5);
  if (!writer.Perform(doc, name, keep.it(new oc.Message_ProgressRange())))
    throw new Refused("The STEP file could not be written.");
  try {
    const file = new TextDecoder().decode(oc.FS.readFile(name) as Uint8Array);
    return new TextEncoder().encode(steady(file));
  } finally {
    oc.FS.unlink(name);
  }
}

const READ = { stl: stlTriangles, "3mf": threeMfTriangles, glb: glbTriangles };

function asTriangles(format: "stl" | "3mf" | "glb", parts: Part[], pieces: Standing[], up: Point): Written {
  const views = format === "glb" ? parts.map((p) => p.view()) : [];
  const { meshes, mesh_mm } = format === "glb" ? { meshes: views, mesh_mm: PICTURE.mesh_mm } : fine(parts, pieces);
  for (const [at, part] of parts.entries()) faithful(part, meshes[at] as Mesh, mesh_mm);
  const all: Triangles = (see) => {
    for (const piece of pieces) trianglesOf(meshes[piece.part] as Mesh, placer(piece))(see);
  };
  const meant = measure(all);
  if (format === "glb") {
    const shown = parts.map(({ name, colour }, at) => ({ name, view: views[at] as View, colour: colour ?? GREY }));
    const bytes = writeGlb(shown, pieces, up);
    return { bytes, meant: measure(turn(all, up)), back: inMm(measure(READ.glb(bytes))), mesh_mm };
  }
  const bytes =
    format === "stl"
      ? writeStl(meant.count, all)
      : write3mf(
          parts.map(({ name, colour }, at) => ({ name, colour, mesh: meshes[at] as Mesh })),
          pieces,
        );
  return { bytes, meant, back: measure(READ[format](bytes)), mesh_mm };
}

/** As the parts stand in a file that has y up. */
const turn =
  (all: Triangles, up: Point): Triangles =>
  (see) => {
    const place = placer({ at_mm: [0, 0, 0], turn: upright(up) });
    all((a, b, c) => see(place(a), place(b), place(c)));
  };

/** From metres. */
const inMm = ({ min, max, volume, count }: Box): Box => ({
  min: min.map((v) => v * 1000) as Point,
  max: max.map((v) => v * 1000) as Point,
  volume: volume * 1e9,
  ...(count !== undefined && { count }),
});

/** The finest triangles that a file can hold. */
function fine(parts: Part[], pieces: Standing[]) {
  for (let mesh_mm = FINE_MM; mesh_mm <= COARSEST_MM; mesh_mm *= 2) {
    const meshes = parts.map((part) => part.mesh(mesh_mm));
    const count = pieces.reduce((sum, { part }) => sum + (meshes[part] as Mesh).triangles.length / 3, 0);
    if (count <= MOST) return { meshes, mesh_mm };
  }
  throw new Refused(
    `This takes more than ${MOST / 1e6} million triangles, which is too much for one file. Export its parts one by one, or as STEP.`,
  );
}

/** The triangles have to hold as much as the true shape, but for what lies between the two surfaces. */
export function faithful({ name, solids, volume: exact = 0 }: Part, mesh: Mesh, mesh_mm: number) {
  if (!solids) return;
  const { volume, area, min, max } = measure(trianglesOf(mesh));
  const box = around(solids);
  const off = Math.max(
    ...min.map((v, i) => Math.abs(v - (box.min[i] as number))),
    ...max.map((v, i) => Math.abs(v - (box.max[i] as number))),
  );
  if (off > mesh_mm + ROUNDED_MM || Math.abs(volume - exact) > area * mesh_mm)
    throw new Refused(`The triangles of ${name} do not follow its shape, so no file was made. Export it as STEP.`);
}

/** Refuses a file that does not hold what it should. */
export function same(meant: Box, back: Box, room: number) {
  const far = (a: Point, b: Point) => a.some((v, i) => !(Math.abs(v - (b[i] as number)) <= room + 1e-6 * Math.abs(v)));
  const sides = meant.max.map((v, i) => v - (meant.min[i] as number)) as Point;
  const skin = 2 * (sides[0] * sides[1] + sides[1] * sides[2] + sides[2] * sides[0]);
  if (
    far(meant.min, back.min) ||
    far(meant.max, back.max) ||
    !(Math.abs(meant.volume - back.volume) <= room * skin + 1e-6 * meant.volume)
  )
    throw new Refused(
      "The file was read again after writing, and has other sizes than the parts. So it was not saved.",
    );
}
