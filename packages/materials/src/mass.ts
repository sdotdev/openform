import { sha256 } from "@noble/hashes/sha2.js";
import type {
  Evidence,
  Inertia,
  Instance,
  Location,
  MassOnRecord,
  MassReport,
  Part,
  Project,
  Quantity,
  Range,
  Trust,
} from "@openform/contracts";
import type { Point } from "./mesh";
import { best, figureOf, leastTrusted, positive, trustOf } from "./value";

/** The mass of one piece, or why it is not known. */
export type PartMass =
  { state: "known"; kg: number; range?: Range; trust: Trust } | { state: "unknown"; reason: string };

export interface Weighed extends MassReport {
  /** What to show beside the figures, in plain words. */
  notes: string[];
}

type Calculated = Extract<Part["mass"], { from: "calculated" }>;
type Known<T> = Extract<T, { state: "known" }>;

const unknown = (reason: string) => ({ state: "unknown", reason }) as const;

/** The mass of one piece of a part, by the same rules as crates/core/src/mass.rs. */
export function massOf(project: Project, part: Part): PartMass {
  const q = massFigure(project, part);
  if (q.state === "unknown") return q;
  return { state: "known", kg: q.number, ...(q.range && { range: q.range }), trust: trustOf(q.evidence) };
}

/** The same mass with where it came from. */
export function massFigure(project: Project, part: Part): Quantity {
  const { mass } = part;
  if (mass.from === "supplied") return positive(mass.mass, "kg");
  const weighed = mass.masses.filter((m) => m.made_for === madeFor(project, mass, usesDensity(m)));
  const recorded = best(weighed.map((m) => m.mass));
  if (recorded?.state === "known") return positive(recorded, "kg");
  if (mass.process.process === "printed") {
    return unknown(
      mass.masses.some((m) => m.mass.state === "known")
        ? "It was weighed or worked out before the part changed."
        : "It is printed, and how full it is inside is not known.",
    );
  }
  const material = project.materials.find((m) => m.id === mass.material_id);
  if (!material) return unknown("Its material is not in the project.");
  const volume = positive(mass.geometry.volume, "mm3");
  if (volume.state === "unknown") return unknown(`Its volume is not known. ${volume.reason}`);
  const density = positive(figureOf(material, "density"), "kg/mm3");
  if (density.state === "unknown") return unknown(`The density of ${material.name} is not known. ${density.reason}`);
  const [v, d] = [ends(volume), ends(density)];
  return {
    state: "known",
    number: volume.number * density.number,
    unit: "kg",
    ...((volume.range || density.range) && { range: { low: v.low * d.low, high: v.high * d.high } }),
    evidence: from(
      [volume.evidence, density.evidence],
      `Its volume times the density of ${material.name}: ${density.evidence.source ?? "the user's own figure"}`,
      density.evidence.conditions,
    ),
  };
}

/** Evidence for a figure worked out from others. It is trusted no more than the least trusted of them. */
function from(inputs: Evidence[], source: string, conditions?: string): Evidence {
  const least = leastTrusted(inputs.map(trustOf));
  const weakest = inputs.find((e) => trustOf(e) === least) as Evidence;
  const { supplied_by, obtained, date, licence, source_id, confirmed_by_user } = weakest;
  return {
    supplied_by,
    obtained,
    source,
    date,
    ...(source_id && { source_id }),
    ...(licence && { licence }),
    ...(conditions && { conditions }),
    ...(confirmed_by_user && { confirmed_by_user }),
  };
}

export const ends = (q: Known<Quantity>): Range => q.range ?? { low: q.number, high: q.number };

/** Whether a mass came from the density, and so is wrong when that changes. */
function usesDensity({ mass }: MassOnRecord): boolean {
  return mass.state === "known" && ["sliced", "estimate", "calculated"].includes(mass.evidence.obtained);
}

/** The core's own fingerprint of what a mass was made for. Only the core writes one down. */
export function madeFor(project: Project, part: Calculated, withDensity: boolean): string {
  const { geometry: g, process } = part;
  const known = <T extends { state: string }>(value: T) => (value.state === "known" ? (value as Known<T>) : null);
  const material = withDensity ? project.materials.find((m) => m.id === part.material_id) : undefined;
  const density = material && known(figureOf(material, "density"));
  const inertia = known(g.volume_inertia);
  const s = process.process === "printed" ? process.settings : undefined;
  const real = (x: number | undefined) => (x === undefined ? "null" : rustFloat(x));
  const reals = (p: Point | undefined) => (p ? `[${p.map(rustFloat).join()}]` : "null");
  // As the core writes JSON: names in order, and every real number with a point.
  const settings = s
    ? `"settings":{"bottom_layers":${s.bottom_layers},"infill":${real(s.infill)},"layer_mm":${real(s.layer_mm)},` +
      `"line_mm":${real(s.line_mm)},"supports":${s.supports},"top_layers":${s.top_layers},"walls":${s.walls}}`
    : undefined;
  const text =
    `{"centre":${reals(known(g.centre)?.at_mm)},"density":${real(density?.number)},` +
    `"inertia":${inertia ? `[${reals(inertia.moments)},${reals(inertia.products)}]` : "null"},` +
    `"material_id":${JSON.stringify(part.material_id)},` +
    `"process":{"process":"${process.process}"${settings ? `,${settings}` : ""}},"volume":${real(known(g.volume)?.number)}}`;
  const hash = sha256(new TextEncoder().encode(text)).slice(0, 16);
  return [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Writes a number as Rust's serde_json does: 5760.0, 0.00012, 1.25e-6 and 1e+16. */
export function rustFloat(x: number): string {
  if (Object.is(x, -0)) return "-0.0";
  if (x < 0) return `-${rustFloat(-x)}`;
  if (x === 0) return "0.0";
  const [digits = "", power] = x.toExponential().split("e");
  const all = digits.replace(".", "");
  const point = Number(power) + 1;
  if (point > 16 || point <= -5) return `${digits}e${power}`;
  if (point <= 0) return `0.${"0".repeat(-point)}${all}`;
  return all.length > point ? `${all.slice(0, point)}.${all.slice(point)}` : `${all.padEnd(point, "0")}.0`;
}

/** A symmetric tensor: xx, yy, zz, then the positive integrals of xy, xz and yz. */
interface Tensor {
  moments: Point;
  products: Point;
}

/** One thing with a mass, where it is in the product. The tensor is about its own centre. */
export interface Piece {
  kg: number;
  centre: Point;
  inertia: Tensor;
}

/** Where a part balances and how it resists turning, about that point, along its own axes. */
interface Balance {
  centre: { at: Point; trust: Trust } | string;
  inertia: { about: Tensor; trust: Trust } | string;
}

function balanceOf(part: Part, mass: Known<PartMass>): Balance {
  const m = part.mass;
  if (m.from === "calculated") {
    const { centre: c, volume, volume_inertia: i } = m.geometry;
    // A print is not filled evenly, so its outer shape is only a guide.
    const worst: Trust[] = m.process.process === "printed" ? [mass.trust, "estimate"] : [mass.trust];
    const centre =
      c.state === "known" ? { at: c.at_mm, trust: leastTrusted([...worst, trustOf(c.evidence)]) } : c.reason;
    if (i.state === "unknown") return { centre, inertia: i.reason };
    const size = positive(volume, "mm3");
    if (size.state === "unknown") return { centre, inertia: `Its volume is not known. ${size.reason}` };
    const scale = (p: Point) => p.map((x) => (x * mass.kg) / size.number) as Point;
    const about = { moments: scale(i.moments), products: scale(i.products) };
    return { centre, inertia: { about, trust: leastTrusted([...worst, trustOf(i.evidence), trustOf(size.evidence)]) } };
  }
  const { centre_of_gravity: c, inertia: i } = m;
  if (c.state === "unknown") return { centre: c.reason, inertia: "Its centre of gravity is not known." };
  const centre = { at: c.at_mm, trust: leastTrusted([mass.trust, trustOf(c.evidence)]) };
  if (i.state === "unknown") return { centre, inertia: i.reason };
  // It may be given about another point and other axes, so it is brought to the centre.
  const [x, y, z] = i.axes;
  const columns: Matrix = [
    [x[0], y[0], z[0]],
    [x[1], y[1], z[1]],
    [x[2], y[2], z[2]],
  ];
  const turned = turn(columns, i);
  const about = shift(turned, -mass.kg, minus(i.about_mm, c.at_mm));
  if (!possible(about)) {
    return { centre, inertia: "Its moment of inertia does not fit its mass and centre of gravity." };
  }
  return { centre, inertia: { about, trust: leastTrusted([centre.trust, trustOf(i.evidence)]) } };
}

type Matrix = [Point, Point, Point];
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (m: Matrix, p: Point) => m.map((row) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2]) as Point;
const flip = (m: Matrix) => [0, 1, 2].map((c) => m.map((row) => row[c as 0])) as Matrix;

/** The same tensor seen from other axes. `r` turns the old axes into the new. */
function turn(r: Matrix, { moments: [a, b, c], products: [xy, xz, yz] }: Tensor): Tensor {
  // Products are kept as positive integrals, which a matrix holds with a minus.
  const whole: Matrix = [
    [a, -xy, -xz],
    [-xy, b, -yz],
    [-xz, -yz, c],
  ];
  const half = flip(whole.map((row) => times(r, row)) as Matrix);
  const done = half.map((row) => times(r, row)) as Matrix;
  return { moments: [done[0][0], done[1][1], done[2][2]], products: [-done[0][1], -done[0][2], -done[1][2]] };
}

/** Moves a tensor from the centre of a mass to a point `d` away. A negative mass moves it back. */
function shift({ moments: m, products: p }: Tensor, kg: number, [x, y, z]: Point): Tensor {
  return {
    moments: [m[0] + kg * (y * y + z * z), m[1] + kg * (x * x + z * z), m[2] + kg * (x * x + y * y)],
    products: [p[0] + kg * x * y, p[1] + kg * x * z, p[2] + kg * y * z],
  };
}

/**
 * Whether anything real can have this tensor, as `possible` in crates/contracts
 * tests it: the matrix of its second moments must not be negative in any direction.
 */
function possible({ moments, products }: Tensor): boolean {
  const size = moments[0] + moments[1] + moments[2];
  if (!(size > 0)) return false;
  const [xy, xz, yz] = products.map((p) => p / size) as Point;
  const [xx, yy, zz] = moments.map((m) => 0.5 - m / size) as Point;
  const whole = xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * xz) + xz * (xy * yz - yy * xz);
  const minors = [xx, yy, zz, xx * yy - xy * xy, xx * zz - xz * xz, yy * zz - yz * yz, whole];
  return minors.every((m) => m >= -1e-6);
}

function matrixOf([x, y, z, w]: [number, number, number, number]): Matrix {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

/** Adds pieces up into one: its mass, its centre, and its tensor about that centre. */
export function together(pieces: Piece[]): Piece {
  const kg = pieces.reduce((sum, p) => sum + p.kg, 0);
  if (!(kg > 0)) throw new Error("There is nothing to weigh.");
  const centre = [0, 1, 2].map((k) => pieces.reduce((sum, p) => sum + p.kg * p.centre[k as 0], 0) / kg) as Point;
  const inertia: Tensor = { moments: [0, 0, 0], products: [0, 0, 0] };
  for (const piece of pieces) {
    const moved = shift(piece.inertia, piece.kg, minus(piece.centre, centre));
    for (const k of [0, 1, 2] as const) {
      inertia.moments[k] += moved.moments[k];
      inertia.products[k] += moved.products[k];
    }
  }
  return { kg, centre, inertia };
}

/** A piece after it is turned and moved to its place in the product. */
export function placed(piece: Piece, place: Known<Instance["place"]>): Piece {
  const r = matrixOf(place.turn);
  const at = times(r, piece.centre);
  const centre = at.map((x, k) => x + place.at_mm[k as 0]) as Point;
  return { kg: piece.kg, centre, inertia: turn(r, piece.inertia) };
}

/** One piece of a part, as the motion model takes it. Every point and direction is in the part's own space. */
export interface PartWeight {
  mass: Quantity;
  centre_of_gravity: Location;
  /**
   * About the centre of gravity, along the part's own axes. It has no range. For
   * a solid part it grows and shrinks with the mass.
   */
  inertia: Inertia;
}

/** Every part's mass, balance point and inertia, by part id. An unknown stays unknown, with its reason. */
export function weighParts(project: Project): Record<string, PartWeight> {
  return Object.fromEntries(project.parts.map((part) => [part.id, weighPart(project, part)]));
}

function weighPart(project: Project, part: Part): PartWeight {
  const mass = massFigure(project, part);
  const weighed = massOf(project, part);
  if (mass.state === "unknown" || weighed.state === "unknown") {
    const lost = unknown(`Its mass is not known. ${mass.state === "unknown" ? mass.reason : ""}`.trim());
    return { mass, centre_of_gravity: lost, inertia: lost };
  }
  const { centre, inertia } = balanceOf(part, weighed);
  const m = part.mass;
  const [where, turning] =
    m.from === "supplied" ? [m.centre_of_gravity, m.inertia] : [m.geometry.centre, m.geometry.volume_inertia];
  const volume = m.from === "calculated" ? m.geometry.volume : undefined;
  if (typeof centre === "string" || where.state === "unknown") {
    const lost = unknown(typeof centre === "string" ? centre : "It is not known.");
    return { mass, centre_of_gravity: lost, inertia: unknown("Its centre of gravity is not known.") };
  }
  const printed = m.from === "calculated" && m.process.process === "printed";
  const evidence = (figures: { state: string; evidence?: Evidence }[], what: string): Evidence => {
    const made = from(
      figures.flatMap((f) => (f.evidence ? [f.evidence] : [])),
      what,
      printed ? "Taken as evenly filled. A print has more plastic near its surface." : undefined,
    );
    return printed ? { ...made, supplied_by: "openform", obtained: "estimate" } : made;
  };
  const about = where.evidence.source ?? "the user's own figure";
  return {
    mass,
    centre_of_gravity: {
      state: "known",
      at_mm: centre.at,
      evidence: evidence([mass, where], `Its balance point: ${about}`),
    },
    inertia:
      typeof inertia === "string" || turning.state === "unknown"
        ? unknown(typeof inertia === "string" ? inertia : turning.state === "unknown" ? turning.reason : "")
        : {
            state: "known",
            ...inertia.about,
            about_mm: centre.at,
            axes: [
              [1, 0, 0],
              [0, 1, 0],
              [0, 0, 1],
            ],
            evidence: evidence(
              [mass, where, turning, ...(volume ? [volume] : [])],
              `Its moment of inertia, brought to its centre of gravity and its own axes: ${turning.evidence.source ?? "the user's own figure"}`,
            ),
          },
  };
}

/**
 * Weighs a whole product, and finds where it balances and how it resists turning.
 *
 * One unknown part makes the total unknown, and what is known is still given.
 */
export function weigh(project: Project): Weighed {
  const { parts, instances } = project;
  const parted = parts.map((part) => ({
    part,
    mass: massOf(project, part),
    here: instances.filter((i) => i.part_id === part.id && i.place.state === "known"),
  }));
  const known = parted.flatMap(({ part, mass, here }) => (mass.state === "known" ? [{ part, mass, here }] : []));
  const unknown_parts = parted.flatMap(({ part, mass }) =>
    mass.state === "unknown" ? [{ part_id: part.id, count: part.count, reason: mass.reason }] : [],
  );
  const unplaced_parts = parted
    .map(({ part, here }) => ({
      part_id: part.id,
      count: Math.max(0, part.count - here.length),
      reason: "Not placed in the product yet.",
    }))
    .filter((p) => p.count > 0);

  const add = (pick: (m: Known<PartMass>) => number) => known.reduce((sum, k) => sum + k.part.count * pick(k.mass), 0);
  const low = add((m) => m.range?.low ?? m.kg);
  const trust = leastTrusted(known.map((k) => k.mass.trust));
  const report = {
    known_kg: low,
    unknown_parts,
    unplaced_parts,
    notes: notes(
      project,
      known.map((k) => k.part),
    ),
  };
  const lost = (total: string, whole = total): Weighed => ({
    ...report,
    total: unknown(total),
    centre: unknown(whole),
    inertia: unknown(whole),
  });
  if (!parts.length) return lost("The project has no parts yet.");
  if (unknown_parts.length) {
    const n = unknown_parts.length;
    return lost(n === 1 ? "The mass of 1 part is not known." : `The masses of ${n} parts are not known.`);
  }
  const total: Weighed["total"] = {
    state: "known",
    kg: add((m) => m.kg),
    ...(known.some((k) => k.mass.range) && { range: { low, high: add((m) => m.range?.high ?? m.kg) } }),
    trust,
  };
  const away = unplaced_parts.reduce((sum, p) => sum + p.count, 0);
  if (away) {
    const why = away === 1 ? "1 piece is not placed yet." : `${away} pieces are not placed yet.`;
    return { ...lost("", why), total };
  }

  const parts_ = known.map((k) => ({ ...k, balance: balanceOf(k.part, k.mass) }));
  const why = (what: "centre" | "inertia") => {
    const bad = parts_.find((p) => typeof p.balance[what] === "string");
    if (!bad) return undefined;
    const name = what === "centre" ? "The centre of gravity" : "The moment of inertia";
    return `${name} of ${bad.part.name} is not known. ${bad.balance[what]}`;
  };
  const none: Tensor = { moments: [0, 0, 0], products: [0, 0, 0] };
  const pieces = () =>
    parts_.flatMap(({ balance: { centre, inertia }, mass, here }) => {
      if (typeof centre === "string") return [];
      const piece = { kg: mass.kg, centre: centre.at, inertia: typeof inertia === "string" ? none : inertia.about };
      return here.map((i) => placed(piece, i.place as Known<Instance["place"]>));
    });
  const trusts = (what: "centre" | "inertia") =>
    leastTrusted(parts_.map(({ balance }) => (balance[what] as { trust: Trust }).trust));
  const noCentre = why("centre");
  if (noCentre) return { ...lost("", noCentre), total };
  const whole = together(pieces());
  const noInertia = why("inertia");
  return {
    ...report,
    total,
    centre: { state: "known", at_mm: whole.centre, trust: trusts("centre") },
    inertia: noInertia ? unknown(noInertia) : { state: "known", ...whole.inertia, trust: trusts("inertia") },
  };
}

function notes(project: Project, parts: Part[]): string[] {
  const list = (some: Part[]) => some.map((p) => p.name).join(", ");
  const printed = parts.filter((p) => p.mass.from === "calculated" && p.mass.process.process === "printed");
  const dry = parts.filter((p) => weighedDry(project, p));
  return [
    ...(printed.length
      ? [
          `The balance point and the moment of inertia treat ${list(printed)} as evenly filled. A print has more plastic near its surface, so it resists turning a little more than this.`,
        ]
      : []),
    ...(dry.length
      ? [
          `The figure for ${list(dry)} is for wood with no moisture in it. A real board holds some, so it weighs a few percent more than this. Weigh a piece for a better figure.`,
        ]
      : []),
  ];
}

/** Whether a part's mass comes from the density of bone-dry wood. */
function weighedDry(project: Project, { mass }: Part): boolean {
  if (mass.from !== "calculated" || mass.process.process !== "solid") return false;
  const counts = mass.masses.some(
    (m) => m.mass.state === "known" && m.made_for === madeFor(project, mass, usesDensity(m)),
  );
  const material = project.materials.find((m) => m.id === mass.material_id);
  if (counts || material?.family !== "wood") return false;
  const used = figureOf(material, "density");
  return (material.properties.density ?? []).some((r) => r.value === used && r.moisture === 0);
}
