import type { Direction, Material, MaterialFamily, Property, Quantity, Reading } from "@openform/contracts";
import entries from "../library/entries.json" with { type: "json" };
import list from "../library/sources.json" with { type: "json" };
import { toStored, unitOf } from "./units";
import { figureOf } from "./value";

/** Where figures come from, and on what terms they may be used. */
export interface Source {
  id: string;
  title: string;
  by: string;
  year: number;
  url: string;
  licence: string;
  licence_url?: string;
  /** To show in the app. */
  credit: string;
  /** Words the licence says must travel with the figures. */
  notice?: string;
  /** Set to true to take every figure from this source out of the library. */
  withdrawn?: boolean;
}

/** A figure exactly as its source prints it, so that a person can compare the two. */
interface Entry {
  source: string;
  /** "7,850", "2.1–2.3" or "1.200 ± 0.002". */
  number: string;
  unit: string;
  /** The table and page. */
  at: string;
  conditions: string;
  range?: string;
  /** The range as a share either side, where the source gives a spread instead. */
  spread?: number;
  direction?: Direction;
  moisture?: number;
  measured?: boolean;
}

interface EntryFor {
  id: string;
  name: string;
  family: MaterialFamily;
  /** Other names people look for. */
  also?: string[];
  based_on?: string;
  maker?: string;
  /** Text says why nothing is known. */
  properties: { [K in Property]?: Entry[] | string };
}

/** The day the sources were read. */
const READ_ON = "2026-12-27";

/** Units as the sources print them: what to multiply by, and openform's name. */
const PRINTED: Record<string, [number, string]> = {
  "10³ ksi": [1e3, "ksi"],
  "kips/in²": [1, "ksi"],
  "μm/(m·K)": [1, "um/m*K"],
  // Dry weight over the volume at 12 % moisture, against water at 1000 kg/m³.
  "specific gravity": [1000 * 1.12, "kg/m³"],
  "specific gravity, dry": [1000, "kg/m³"],
  "specific gravity, green": [1000, "kg/m³"],
};

const ROUNDING = "The range covers only rounding in the source, so a real piece can differ by more.";
const MIDDLE = "The figure is the middle of the range that the source gives.";

function plain(text: string): number {
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(text)) throw new Error(`"${text}" is not a number.`);
  return Number(text.replaceAll(",", ""));
}

/** Half a step in the last digit that means something: 50 for 2,800, and 0.0005 for 0.098. */
function rounding(text: string): number {
  const decimals = text.split(".")[1]?.length;
  if (decimals !== undefined) return 0.5 / 10 ** decimals;
  return 0.5 * 10 ** (/0*$/.exec(text)?.[0].length ?? 0);
}

/** Reads a printed figure as a number, its two ends, and what they mean. */
export function readFigure(text: string): { number: number; low: number; high: number; says: string } {
  const [from, to] = text.split("–").map((n) => n.trim());
  if (from && to) {
    const [low, high] = [plain(from), plain(to)];
    return { number: (low + high) / 2, low, high, says: MIDDLE };
  }
  const [printed = "", give] = text.split("±").map((n) => n.trim());
  const number = plain(printed);
  const step = give ? plain(give) : rounding(printed);
  return { number, low: number - step, high: number + step, says: give ? "" : ROUNDING };
}

function reading(entry: Entry, property: Property, sources: Source[]): Reading {
  const source = sources.find((s) => s.id === entry.source);
  if (!source) throw new Error(`There is no source "${entry.source}".`);
  const figure = readFigure(entry.number);
  if (entry.range) Object.assign(figure, { ...readFigure(entry.range), number: figure.number, says: "" });
  if (entry.spread) {
    const { number } = figure;
    Object.assign(figure, { low: number * (1 - entry.spread), high: number * (1 + entry.spread), says: "" });
  }
  const [times, unit] = PRINTED[entry.unit] ?? [1, entry.unit];
  const wanted = unitOf[property];
  // Seven digits is more than any source has, and hides the dust from converting.
  const stored = (n: number) => Number(toStored(n * times, unit, wanted).toPrecision(7));
  const range = entry.range ? ` (${entry.range})` : "";
  return {
    value: {
      state: "known",
      number: stored(figure.number),
      unit: wanted,
      range: { low: stored(figure.low), high: stored(figure.high) },
      evidence: {
        supplied_by: "published_reference",
        obtained: entry.measured ? "measured" : "reference",
        source: `${source.title}. ${source.url}`,
        source_id: source.id,
        as_printed: `${`${entry.number}${range} ${entry.unit}`.trim()}, ${entry.at}`,
        date: READ_ON,
        licence: source.licence,
        conditions: `${entry.conditions} ${figure.says}`.trim(),
      },
    },
    ...(entry.direction && { direction: entry.direction }),
    ...(entry.moisture !== undefined && { moisture: entry.moisture }),
  };
}

/** Builds the library. Units and ranges are worked out here, never typed in. */
export function build(all: EntryFor[], sources: Source[]): Material[] {
  const withdrawn = sources.filter((s) => s.withdrawn);
  return all.map(({ also: _, properties, ...rest }) => {
    const made = Object.entries(properties).map(([name, value]) => {
      const property = name as Property;
      try {
        if (!(property in unitOf)) throw new Error("There is no such property.");
        if (typeof value === "string") return [property, [{ value: { state: "unknown", reason: value } }]];
        return [property, value.map((entry) => reading(entry, property, sources))];
      } catch (error) {
        throw new Error(`${rest.id}, ${property}: ${(error as Error).message}`);
      }
    });
    const material: Material = { ...rest, properties: Object.fromEntries(made) };
    return withdrawn.reduce((m, s) => withoutSource(m, s.id), material);
  });
}

export const sources: readonly Source[] = list;
export const materials: readonly Material[] = build(entries as EntryFor[], list);

const words = new Map(
  (entries as EntryFor[]).map((e) => [e.id, [e.name, e.id, e.family, ...(e.also ?? [])].join(" ")]),
);
const simple = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Finds materials by any name people use, such as "Perspex" or "aluminum 6061". */
export function find(text: string, among: readonly Material[] = materials): Material[] {
  const wanted = simple(text).split(" ");
  const matches = (m: Material) => {
    const name = simple(m.name);
    const has = simple([m.name, m.maker, words.get(m.id)].join(" "));
    if (!wanted.every((w) => ` ${has}`.includes(` ${w}`))) return -1;
    return name === simple(text) ? 2 : name.startsWith(simple(text)) ? 1 : 0;
  };
  return among
    .map((material) => ({ material, score: matches(material) }))
    .filter((m) => m.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.material);
}

/** Every source to credit for these materials. Show `credit`, the licence and any `notice`. */
export function credits(used: readonly Material[] = materials): Source[] {
  const ids = new Set(
    used
      .flatMap((m) => Object.values(m.properties).flat())
      .map((r) => (r.value.state === "known" ? r.value.evidence.source_id : undefined)),
  );
  return sources.filter((s) => ids.has(s.id));
}

/** Takes out every figure from one source, for when its licence turns out to be wrong. */
export function withoutSource(material: Material, id: string): Material {
  const properties = Object.entries(material.properties).map(([property, readings]) => [
    property,
    readings.map((r): Reading => {
      if (r.value.state !== "known" || r.value.evidence.source_id !== id) return r;
      return { value: { state: "unknown", reason: "Its source was withdrawn. Weigh a part, or import a datasheet." } };
    }),
  ]);
  return { ...material, properties: Object.fromEntries(properties) };
}

export interface Compared {
  material: Material;
  value: Quantity;
}

/** The figure to use in each material, from the least to the most. Unknown ones come last. */
export function compare(all: readonly Material[], property: Property, direction?: Direction): Compared[] {
  const size = (q: Quantity) => (q.state === "known" ? q.number : Number.POSITIVE_INFINITY);
  return all
    .map((material) => ({ material, value: figureOf(material, property, direction) }))
    .sort((a, b) => (size(a.value) === size(b.value) ? 0 : size(a.value) - size(b.value)));
}
