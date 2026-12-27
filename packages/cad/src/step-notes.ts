import { type Entity, type Part21, readPart21, type Value } from "./part21.ts";
import type { Unit } from "./wire.ts";

/** What the text of a STEP file says about one body. */
export interface BodyNote {
  id: number;
  /** Which entity it is in the file, counted from 1. */
  place: number;
  part: string | null;
  name: string | null;
  colours: string[];
  /** The faces that do not have the first of the colours. */
  other_faces: { id: number; place: number; colour: string | null }[];
  unit: Unit | null;
}

export interface StepNotes {
  schema: string;
  bodies: BodyNote[];
  /** Every unit of length that shapes in the file use. */
  units: Unit[];
  /** Whether it says a unit of length that is not known here. The engine may know it, so nobody can be asked. */
  odd_unit: boolean;
  /** What the file has and openform does not read, in plain words. */
  not_read: string[];
}

const BODIES = ["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP", "FACETED_BREP_AND_BREP_WITH_VOIDS"];
const SHAPES = [
  "SHAPE_REPRESENTATION",
  "ADVANCED_BREP_SHAPE_REPRESENTATION",
  "FACETED_BREP_SHAPE_REPRESENTATION",
  "MANIFOLD_SURFACE_SHAPE_REPRESENTATION",
  "GEOMETRICALLY_BOUNDED_WIREFRAME_SHAPE_REPRESENTATION",
];
const STYLES = [
  "PRESENTATION_STYLE_ASSIGNMENT",
  "SURFACE_STYLE_USAGE",
  "SURFACE_SIDE_STYLE",
  "SURFACE_STYLE_FILL_AREA",
  "SURFACE_STYLE_RENDERING",
  "SURFACE_STYLE_RENDERING_WITH_PROPERTIES",
  "FILL_AREA_STYLE",
  "FILL_AREA_STYLE_COLOUR",
];
const STYLED = ["STYLED_ITEM", "OVER_RIDING_STYLED_ITEM"];
const KEEP = new Set([
  ...BODIES,
  ...SHAPES,
  ...STYLES,
  ...STYLED,
  "CLOSED_SHELL",
  "ORIENTED_CLOSED_SHELL",
  "PRODUCT",
  "PRODUCT_DEFINITION_FORMATION",
  "PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE",
  "PRODUCT_DEFINITION",
  "PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS",
  "PRODUCT_DEFINITION_SHAPE",
  "SHAPE_DEFINITION_REPRESENTATION",
  "SHAPE_REPRESENTATION_RELATIONSHIP",
  "COLOUR_RGB",
  "DRAUGHTING_PRE_DEFINED_COLOUR",
  "GLOBAL_UNIT_ASSIGNED_CONTEXT",
  "LENGTH_UNIT",
  "SI_UNIT",
  "CONVERSION_BASED_UNIT",
  "LENGTH_MEASURE_WITH_UNIT",
  "MEASURE_WITH_UNIT",
]);

const LEFT_OUT: [string, string[]][] = [
  [
    "Sizes and tolerances that are written on the model.",
    [
      "DIMENSIONAL_SIZE",
      "DIMENSIONAL_LOCATION",
      "PLUS_MINUS_TOLERANCE",
      "TOLERANCE_VALUE",
      "DRAUGHTING_CALLOUT",
      "ANNOTATION_OCCURRENCE",
      "ANNOTATION_CURVE_OCCURRENCE",
      "TESSELLATED_ANNOTATION_OCCURRENCE",
    ],
  ],
  [
    "Shapes that are stored as triangles.",
    ["TESSELLATED_SOLID", "TESSELLATED_SHELL", "TRIANGULATED_FACE", "COMPLEX_TRIANGULATED_FACE"],
  ],
  ["Parts that are kept in other files.", ["DOCUMENT_FILE", "APPLIED_EXTERNAL_IDENTIFICATION_ASSIGNMENT"]],
  ["Colours that are given to one copy of a part only.", ["CONTEXT_DEPENDENT_OVER_RIDING_STYLED_ITEM"]],
  ["Loose lines and curves.", ["GEOMETRIC_CURVE_SET", "GEOMETRIC_SET"]],
  ["The names of materials.", ["MATERIAL_DESIGNATION"]],
];
const COUNT = new Set(LEFT_OUT.flatMap(([, kinds]) => kinds));

const PREFIXES: Record<string, [string, number]> = {
  ATTO: ["am", 1e-15],
  FEMTO: ["fm", 1e-12],
  PICO: ["pm", 1e-9],
  NANO: ["nm", 1e-6],
  MICRO: ["µm", 1e-3],
  MILLI: ["mm", 1],
  CENTI: ["cm", 10],
  DECI: ["dm", 100],
  DECA: ["dam", 1e4],
  HECTO: ["hm", 1e5],
  KILO: ["km", 1e6],
  MEGA: ["Mm", 1e9],
  GIGA: ["Gm", 1e12],
  TERA: ["Tm", 1e15],
  PETA: ["Pm", 1e18],
  EXA: ["Em", 1e21],
};
const COLOURS: Record<string, string> = {
  red: "#ff0000",
  green: "#00ff00",
  blue: "#0000ff",
  yellow: "#ffff00",
  magenta: "#ff00ff",
  cyan: "#00ffff",
  black: "#000000",
  white: "#ffffff",
};

/** The values of the first of these kinds that an entity is. */
const as = (entity: Entity | undefined, kinds: string[]) => {
  for (const kind of kinds) {
    const values = entity?.parts.get(kind);
    if (values) return values;
  }
  return undefined;
};
const refs = (value: Value | undefined): number[] =>
  typeof value === "number" ? [value] : Array.isArray(value) ? value.filter((v) => typeof v === "number") : [];
const said = (value: Value | undefined) => (typeof value === "string" && value ? value : null);
const isReal = (value: Value | undefined): value is { real: number } =>
  typeof value === "object" && value !== null && "real" in value;

export function readNotes(bytes: Uint8Array): StepNotes {
  const file = readPart21(bytes, KEEP, COUNT);
  const get = (id: number | undefined) => (id === undefined ? undefined : file.entities.get(id));
  const products = productsOf(file, get);
  const colours = coloursOf(file, get);

  const shapeOf = new Map<number, { id: number; context: Value | undefined }>();
  const bodies: Entity[] = [];
  for (const entity of file.entities.values()) {
    if (as(entity, BODIES)) bodies.push(entity);
    const [, items, context] = as(entity, SHAPES) ?? [];
    for (const item of refs(items)) shapeOf.set(item, { id: entity.id, context });
  }
  const contexts = [...file.entities.values()]
    .filter((entity) => entity.parts.has("GLOBAL_UNIT_ASSIGNED_CONTEXT"))
    .map(({ id }) => unitOf(get, id));
  const said_units = contexts.filter((unit) => unit !== null);
  const [only] = said_units.every((unit) => unit !== "odd" && unit.mm === (said_units[0] as Unit).mm) ? said_units : [];
  const units = new Map<string, Unit>();
  const notes = bodies.map((entity): BodyNote => {
    const [name, shell, voids] = as(entity, BODIES) as Value[];
    const shape = shapeOf.get(entity.id);
    // A body in a kind of list that is not known here still has the unit of the file, if there is only one.
    const found_unit = shape ? unitOf(get, refs(shape.context)[0]) : (only ?? null);
    const unit = found_unit === "odd" ? null : found_unit;
    if (unit) units.set(unit.name + unit.mm, unit);
    const faces = [...refs(shell), ...refs(voids)].flatMap((id) => {
      const outer = as(get(id), ["ORIENTED_CLOSED_SHELL"]);
      const found = outer ? get(refs(outer[2])[0]) : get(id);
      return refs(as(found, ["CLOSED_SHELL"])?.[1]);
    });
    const own = colours.get(entity.id) ?? (shape && colours.get(shape.id));
    const all = mostFirst(faces, colours, own);
    const other_faces = faces.flatMap((id) => {
      const [colour, place] = [colours.get(id) ?? own ?? null, file.faces.get(id)];
      return place === undefined || colour === (all[0] ?? null) ? [] : [{ id, place, colour }];
    });
    return {
      id: entity.id,
      place: entity.place,
      part: (shape && products.get(shape.id)) ?? null,
      name: said(name),
      colours: all,
      other_faces,
      unit,
    };
  });
  // The engine converts by these, so nobody may be asked for a unit, also when it is not clear which one counts.
  if (!units.size) for (const unit of said_units) if (unit !== "odd") units.set(unit.name + unit.mm, unit);
  const not_read = LEFT_OUT.filter(([, kinds]) => kinds.some((k) => file.counts.has(k))).map(([text]) => text);
  return {
    schema: file.schema,
    bodies: notes,
    units: [...units.values()],
    odd_unit: contexts.includes("odd"),
    not_read,
  };
}

type Get = (id: number | undefined) => Entity | undefined;

/** The product that each shape belongs to. Some programs put a second shape between the two. */
function productsOf({ entities }: Part21, get: Get): Map<number, string> {
  const names = new Map<number, string>();
  const beside: [number, number][] = [];
  for (const entity of entities.values()) {
    const owner = as(entity, ["SHAPE_DEFINITION_REPRESENTATION"]);
    if (owner) {
      const [about, shape] = [refs(owner[0])[0], refs(owner[1])[0]];
      const made = as(get(refs(as(get(about), ["PRODUCT_DEFINITION_SHAPE"])?.[2])[0]), [
        "PRODUCT_DEFINITION",
        "PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS",
      ]);
      const formation = as(get(refs(made?.[2])[0]), [
        "PRODUCT_DEFINITION_FORMATION",
        "PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE",
      ]);
      const product = as(get(refs(formation?.[2])[0]), ["PRODUCT"]);
      const name = said(product?.[1]) ?? said(product?.[0]);
      if (name && shape !== undefined) names.set(shape, name);
    }
    // With a move in it, this puts one part in another. Then it is several things at once.
    const same = entity.parts.size === 1 && as(entity, ["SHAPE_REPRESENTATION_RELATIONSHIP"]);
    if (same) beside.push([refs(same[2])[0] ?? 0, refs(same[3])[0] ?? 0]);
  }
  for (const [a, b] of beside) {
    const [first, second] = [names.get(a), names.get(b)];
    if (first && !second) names.set(b, first);
    if (second && !first) names.set(a, second);
  }
  return names;
}

/** The colour that was given to each face, body or shape. */
function coloursOf({ entities }: Part21, get: Get): Map<number, string> {
  const known = new Map<number, string | undefined>();
  /** Styles are nested a few levels deep. Colours of lines are of other kinds, and not kept. */
  const look = (id: number, depth = 0): string | undefined => {
    if (known.has(id) || depth > 12) return known.get(id);
    known.set(id, undefined);
    const entity = get(id);
    let found = colourOf(entity);
    for (const next of (as(entity, STYLES) ?? []).flatMap(refs)) found ??= look(next, depth + 1);
    known.set(id, found);
    return found;
  };
  const given = new Map<number, string>();
  for (const kind of STYLED) {
    for (const entity of entities.values()) {
      const values = entity.parts.get(kind);
      const colour = refs(values?.[1])
        .map((id) => look(id))
        .find(Boolean);
      const item = refs(values?.[2])[0];
      if (colour && item !== undefined) given.set(item, colour);
    }
  }
  return given;
}

function colourOf(entity: Entity | undefined): string | undefined {
  const rgb = as(entity, ["COLOUR_RGB"])?.slice(1, 4);
  if (rgb?.length === 3 && rgb.every(isReal)) {
    const part = ({ real }: { real: number }) => Math.round(255 * Math.min(1, Math.max(0, real)));
    return `#${rgb.map((v) => part(v).toString(16).padStart(2, "0")).join("")}`;
  }
  const name = as(entity, ["DRAUGHTING_PRE_DEFINED_COLOUR"])?.[0];
  return typeof name === "string" && Object.hasOwn(COLOURS, name.toLowerCase())
    ? COLOURS[name.toLowerCase()]
    : undefined;
}

/** The colours of a body, the one on most faces first. */
function mostFirst(faces: number[], colours: Map<number, string>, own: string | undefined): string[] {
  const seen = new Map<string, number>(own && !faces.length ? [[own, 1]] : []);
  for (const face of faces) {
    const colour = colours.get(face) ?? own;
    if (colour) seen.set(colour, (seen.get(colour) ?? 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1]).map(([colour]) => colour);
}

/** The unit of length in the context of a shape: null when it has none, and "odd" when it cannot be read. */
function unitOf(get: Get, context: number | undefined): Unit | "odd" | null {
  for (const id of refs(as(get(context), ["GLOBAL_UNIT_ASSIGNED_CONTEXT"])?.[0])) {
    const unit = get(id);
    if (unit?.parts.has("LENGTH_UNIT")) return lengthOf(get, unit, 0) ?? "odd";
  }
  return null;
}

function lengthOf(get: Get, unit: Entity | undefined, depth: number): Unit | null {
  const si = as(unit, ["SI_UNIT"]);
  if (si) {
    const [prefix, base] = si.map((v) => (typeof v === "object" && v && "word" in v ? v.word : undefined));
    if (base !== "METRE") return null;
    const [name, mm] = prefix ? (PREFIXES[prefix] ?? []) : ["m", 1000];
    return name && mm ? { name, mm } : null;
  }
  const [name, measure] = as(unit, ["CONVERSION_BASED_UNIT"]) ?? [];
  const values = as(get(refs(measure)[0]), ["LENGTH_MEASURE_WITH_UNIT", "MEASURE_WITH_UNIT"]);
  if (typeof name !== "string" || !values || depth > 3) return null;
  const amount = values.flat().find(isReal);
  const base = lengthOf(get, get(refs(values[1])[0]), depth + 1);
  if (!amount || !base || !(amount.real > 0)) return null;
  const mm = amount.real * base.mm;
  // Some programs call it "millimetre", and others give it as inches of 0.0393701.
  const known = [...Object.values(PREFIXES), ["inch", 25.4], ["foot", 304.8]] as [string, number][];
  const [usual] = known.find(([, size]) => Math.abs(size / mm - 1) < 1e-6) ?? [];
  return { name: usual ?? name.toLowerCase(), mm };
}
