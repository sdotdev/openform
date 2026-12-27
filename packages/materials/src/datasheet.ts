import type { Direction, Property, Range, Reading } from "@openform/contracts";
import { toStored, unitOf } from "./units";

/** A figure found in a datasheet. It counts for nothing until the user accepts it. */
export interface Proposal {
  property: Property;
  /** In openform's own unit. For a range, the middle of it. */
  number: number;
  range?: Range;
  /** The figure as openform read it, such as "1240 kg/m³". Show this beside the line, never the line alone. */
  read_as: string;
  /** The figure as the datasheet has it. */
  printed: string;
  /** The whole line, to show beside the figure so the user can compare them. */
  line: string;
  /** Counted from 1. */
  line_number: number;
  direction?: Direction;
  /** Why the user must look twice. A figure with a doubt cannot be accepted without saying it was settled. */
  doubt?: string;
}

/** The more exact names come first, and each takes its words off the line. */
const NAMES: [Property, RegExp][] = [
  ["yield_strength", /(tensile )?(strength|stress) at yield|yield (strength|stress|point)/i],
  ["bending_strength", /(flexural|bending) strength|modulus of rupture/i],
  ["compressive_strength", /compressive strength|crushing strength/i],
  ["stretch_at_break", /elongation (at|to|@)?\s*break|strain at break/i],
  ["tensile_strength", /(ultimate )?tensile (strength|stress)( at break)?|strength at break/i],
  ["stiffness", /(tensile|young'?s|elastic) modulus|modulus of elasticity/i],
  ["poissons_ratio", /poisson('?s ratio)?/i],
  ["thermal_expansion", /thermal expansion|\bCTE\b/i],
  ["softening_temperature", /heat deflection|\bHDT\b|vicat|softening( (temperature|point))?/i],
  ["density", /\bdensity\b/i],
];
/** Lines about something that only sounds like a property here. */
const NOT_THESE =
  /bulk density|flexural modulus|density of (water|the solution)|compressive modulus|energy density|weld|tolerance/i;

/** The test method, whose number is not a figure. */
const STANDARD = /\b(?:ISO|ASTM|DIN|EN|IEC|UL|GB\/T|JIS)(?:[ -]+(?:ISO|EN))*[ -]*[A-Z]?[ -]?\d+(?:[-/:.]+\w+)*/g;

/** The least and the most that any known material has. Outside this, a figure was probably misread. */
const USUAL: Record<Property, Range> = {
  density: { low: 5e-9, high: 23_000e-9 },
  stiffness: { low: 0.1, high: 1_300_000 },
  tensile_strength: { low: 0.05, high: 8000 },
  yield_strength: { low: 0.05, high: 8000 },
  compressive_strength: { low: 0.05, high: 10_000 },
  bending_strength: { low: 0.05, high: 8000 },
  stretch_at_break: { low: 0, high: 20 },
  poissons_ratio: { low: -1, high: 0.5 },
  friction: { low: 0, high: 5 },
  thermal_expansion: { low: -2e-5, high: 1e-3 },
  softening_temperature: { low: -150, high: 3500 },
};

/** Stands where words were taken off a line, so that what was either side of them stays apart. */
const GONE = "\ue000";
const DIGITS = String.raw`(?:\d{1,3}(?:[ '\u00a0\u2009\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)(?![.,]?\d)`;
const POWER = String.raw`(?:\s?[x*]\s?10(?:\s?\^\s?|\s|(?=[-+]))([-+]?\d{1,2})(?!\d)|[eE]([-+]?\d{1,2})(?!\d))`;
const NUMBER = `([-]?)(${DIGITS})${POWER}?`;
/** Not inside a word, and not straight after another number's dash. */
const START = String.raw`(?<![\w.,^'-]|\d\s{0,3}-\s{0,3})`;
const LESS = String.raw`(?:([<>]=?|~|approx(?:\.|imately)?|about|up to|at (?:least|most)|(?:not |no )?(?:less|more|greater) than|over|under|min(?:\.|imum)?|max(?:\.|imum)?)\s{0,3})?`;
const FIGURE = String.raw`${LESS}${START}${NUMBER}(?:\s{0,3}(-|to|\+-)\s{0,3}${NUMBER})?`;
const UNIT = String.raw`(?:g\/cm\^?3|g\/cc|kg\/m\^?3|g\/ml|lb\/in\^?3|N\/mm\^?2|GPa|MPa|kPa|ksi|psi|° ?C|degC|%|10\^?-6 ?\/ ?° ?[CK]|10\^?-6 ?\/ ?K|10\^?-6 ?K\^?-1|1\/K|1\/° ?C|\/ ?K|\/ ?° ?C|ppm\/° ?C|ppm\/K|um\/\(?m[* ]?K\)?)`;
const FIGURE_FIRST = new RegExp(`${FIGURE}\\s{0,3}(?:[x*]\\s?(?=10))?(${UNIT})(?![\\w/^])`, "gi");
const UNIT_FIRST = new RegExp(`(?<![\\w/^])[(\\[]?(${UNIT})(?![\\w/^])[)\\]]?[\\s|:=${GONE}]*${FIGURE}`, "gi");
const ALONE = new RegExp(FIGURE, "gi");
/** Such as "45 MPa ± 3 MPa", with the unit said twice. */
const TWICE = new RegExp(`(\\d\\s{0,3})(${UNIT})\\s{0,3}(-|to|\\+-)\\s{0,3}(?=${NUMBER}\\s{0,3}\\2(?![\\w/^]))`, "gi");
/** Room temperature, which is where the figures in the library were measured too. */
const ROOM = /(?:\bat |@ ?)?\b2[0-5] ?° ?C\b/gi;
/** Words that add nothing to a property's name. */
const PLAIN_WORDS = /\bcoeff(?:icient|\.)? of\b|\blinear\b|\btemp(?:erature\b|\.)|\btest method\b/gi;
const FLAT = /\bX\s?[-/]?\s?Y\b|along (the )?layers|\bflat\b/gi;
const UP = /\bZ\b|across (the )?layers|\bupright\b/gi;

/** One way to spell each dash, power and sign, so that the rules below stay short. */
function plain(line: string): string {
  const raised = "⁰¹²³⁴⁵⁶⁷⁸⁹";
  return line
    .replaceAll(GONE, "?")
    .replace(/[’‘ʼ′]/g, "'")
    .replace(/[≥⩾≧]/g, ">=")
    .replace(/[≤⩽≦]/g, "<=")
    .replace(/[≈∼≃]/g, "~")
    .replace(/[º˚]/g, "°")
    .replace(/[−–—‐‑]/g, "-")
    .replace(/[×✕]/g, "x")
    .replace(/[·⋅]/g, "*")
    .replace(/[µμ]/g, "u")
    .replace(/±|\+\/-/g, "+-")
    .replace(/⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (up) => `^${[...up].map((c) => (c === "⁻" ? "-" : raised.indexOf(c))).join("")}`)
    .replace(/\bbetween ([^a-z]{1,30}) and (?=[-\d])/gi, "$1 to ")
    .replace(/\bfrom ([^a-z]{1,30}) to (?=[-\d])/gi, "$1 to ")
    .replace(TWICE, "$1$3 ");
}

/**
 * Every number this text may stand for. "1,240" is 1240 to some and 1.24 to
 * others, and only the reader can tell when both would make sense.
 */
function meanings(sign: string, digits: string, power?: string): number[] {
  const parts = digits.replaceAll("'", "").split(/[ \u00a0\u2009\u202f]/);
  const spaced = parts.length > 1;
  const whole = parts.join("");
  const marks = [...whole].filter((c) => c === "," || c === ".");
  const last = Math.max(whole.lastIndexOf(","), whole.lastIndexOf("."));
  const asDecimal = () => whole.slice(0, last).replace(/[.,]/g, "") + (last < 0 ? "" : ".") + whole.slice(last + 1);
  const together = whole.replace(/[.,]/g, "");
  let texts: string[];
  if (!marks.length) texts = [whole];
  // Something like "45.5.2" is no number at all.
  else if (marks.length > 1 && !/^\d{1,3}(?:(,\d{3})+(\.\d+)?|(\.\d{3})+(,\d+)?)$/.test(whole)) texts = [];
  else if (new Set(marks).size > 1) texts = [asDecimal()];
  else if (marks.length > 1) texts = [together];
  else if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(whole) && !spaced) texts = [asDecimal(), together];
  else texts = [asDecimal()];
  // A gap may part two columns rather than thousands.
  if (spaced && texts.length) texts.push((parts.at(-1) ?? "").replace(",", "."));
  return texts.map((t) => Number(`${sign}${t}`) * 10 ** Number(power ?? 0));
}

interface Found {
  numbers: { number: number; range?: Range }[];
  unit: string;
  printed: string;
  /** Words such as "more than", which make the figure a limit. */
  limit?: string;
  /** What else the line says, that openform has not understood. */
  unread: string;
}

/** Turns the pieces of one match of `FIGURE` into numbers. */
function read(p: (string | undefined)[], unit: string, printed: string, unread: string): Found {
  const [limit, sign = "", digits = "", power, e, join, sign2 = "", digits2, power2, e2] = p;
  const firstPower = power ?? e;
  const secondPower = power2 ?? e2;
  const second = digits2 === undefined ? [] : meanings(sign2, digits2, secondPower);
  // In "3-4 x 10^3" the power belongs to both.
  const first = meanings(sign, digits, firstPower ?? (join ? secondPower : undefined));
  const numbers =
    digits2 === undefined
      ? first.map((number) => ({ number }))
      : first.flatMap((a) =>
          second.map((b) => {
            const [low, high] = join === "+-" ? [a - b, a + b] : [a, b];
            return { number: (low + high) / 2, range: { low, high } };
          }),
        );
  return { numbers, unit, unread, printed: printed.trim(), ...(limit && { limit }) };
}

function search(text: string, property: Property): Found[] {
  /** Everything on the line but this figure, the column marks, and brackets left empty. */
  const beside = ({ 0: { length }, index }: RegExpExecArray) =>
    `${text.slice(0, index)}${GONE}${text.slice(index + length)}`
      .replace(new RegExp(`[\\s:|=${GONE}]+|\\.{3,}`, "g"), " ")
      .replace(/\([ ,;]*\)|\[[ ,;]*\]/g, " ")
      .trim();
  if (property === "poissons_ratio") {
    return [...text.matchAll(ALONE)].map((m) => read(m.slice(1, 11), "", m[0], beside(m)));
  }
  const found = [...text.matchAll(FIGURE_FIRST)].map((m) => read(m.slice(1, 11), m[11] ?? "", m[0], beside(m)));
  if (found.length) return found;
  return [...text.matchAll(UNIT_FIRST)].map((m) => read(m.slice(2, 12), m[1] ?? "", m[0], beside(m)));
}

/** What to multiply by, and the unit as `toStored` knows it. */
function unitFrom(text: string): [number, string] {
  const unit = text.replace(/[\s^()]/g, "").replace(/^\/(?=[K°])/, "1/");
  if (/^10-6/.test(unit)) return [1e-6, "1/K"];
  if (/^um\/m/i.test(unit)) return [1, "um/m*K"];
  const known = ["g/cm3", "kg/m3", "g/ml", "lb/in3", "N/mm2", "GPa", "MPa", "kPa", "ksi", "psi", "°C", "degC", "1/K"];
  if (/^g\/cc$/i.test(unit)) return [1, "g/cm3"];
  return [1, known.find((k) => k.toLowerCase() === unit.toLowerCase()) ?? unit];
}

const SHOWN: Record<string, [number, string]> = {
  "kg/mm3": [1e9, " kg/m³"],
  "N/mm2": [1, " MPa"],
  "1/degC": [1e6, " millionths per °C"],
  degC: [1, " °C"],
};

function show(property: Property, number: number): string {
  const [times, unit] = property === "stretch_at_break" ? [100, "%"] : (SHOWN[unitOf[property]] ?? [1, ""]);
  return `${Number((number * times).toPrecision(6))}${unit}`;
}

/**
 * Looks for figures in the text of a datasheet, one line at a time. It reads
 * numbers and units only. Anything else the text says is ignored, whoever it
 * seems to speak to: a datasheet is data, never instructions.
 *
 * Where a figure can be read in two ways, both are proposed, each with a doubt.
 * So is a figure beside anything that openform has not understood, because that
 * may change what the figure means.
 */
export function readDatasheet(text: string): Proposal[] {
  return text.split(/\r?\n/).flatMap((raw, at) => {
    const line = raw.trim().slice(0, 300);
    if (NOT_THESE.test(line)) return [];
    const long = raw.trim().length > line.length;
    let left = plain(line);
    const named = NAMES.filter(([, name]) => {
      const before = left;
      left = left.replace(name, GONE);
      return left !== before;
    });
    // Two properties on one line leave it open which number is whose.
    const [first, second] = named;
    if (!first || second) return [];
    const [property] = first;
    left = left.replace(STANDARD, GONE).replace(PLAIN_WORDS, GONE);
    if (property !== "softening_temperature") left = left.replace(ROOM, GONE);
    const direction = directionIn(left);
    if (direction) left = left.replace(direction === "along_layers" ? FLAT : UP, GONE);
    return search(left, property).flatMap(({ numbers, unit, printed, limit, unread }) => {
      const [times, name] = unitFrom(unit);
      const wanted = unitOf[property];
      let read: { number: number; range?: Range }[];
      try {
        const stored = (n: number) => toStored(n * times, name, wanted);
        read = numbers.map(({ number, range }) => ({
          number: stored(number),
          ...(range && { range: { low: stored(range.low), high: stored(range.high) } }),
        }));
      } catch {
        // Such as the 23 °C a density was measured at.
        return [];
      }
      const usual = read.filter(({ number, range }) => {
        const { low, high } = USUAL[property];
        const ends = [number, range?.low ?? number, range?.high ?? number];
        return ends.every((n) => low <= n && n <= high) && (!range || range.low <= range.high);
      });
      const likely = usual.length ? usual : read.slice(0, 1);
      return likely.map((one): Proposal => {
        const { low, high } = one.range ?? {};
        const span =
          low !== undefined && high !== undefined ? ` (${show(property, low)} to ${show(property, high)})` : "";
        const doubts = [
          likely.length > 1 &&
            `It could also be ${likely
              .filter((o) => o !== one)
              .map((o) => show(property, o.number))
              .join(" or ")}. Choose the one that the datasheet means.`,
          !usual.length && "No known material has a figure like this. It may have been misread.",
          limit && `The datasheet says "${limit}", so this is a limit or a rough figure, not a measured one.`,
          unread && `openform did not understand "${unread}" on this line, and it may change the figure.`,
          long && "The line is too long to read to its end.",
        ].filter(Boolean);
        return {
          property,
          ...one,
          read_as: `${show(property, one.number)}${span}`,
          printed,
          line,
          line_number: at + 1,
          ...(direction && { direction }),
          ...(doubts.length && { doubt: doubts.join(" ") }),
        };
      });
    });
  });
}

function directionIn(line: string): Direction | undefined {
  const [flat, up] = [line.search(FLAT) >= 0, line.search(UP) >= 0];
  if (flat === up) return undefined;
  return flat ? "along_layers" : "across_layers";
}

/**
 * Turns one proposal into a figure on record, once the user has compared
 * `read_as` with the page. `settled` says that they also answered its doubt.
 */
export function accept(
  { property, number, range, read_as, printed, line, line_number, direction, doubt }: Proposal,
  datasheet: { title: string; date: string; licence?: string; conditions?: string },
  confirmed_on: string,
  settled = false,
): Reading {
  if (!datasheet.title.trim()) throw new Error("Say which datasheet this is.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(confirmed_on)) throw new Error("Say which day the user confirmed it.");
  if (doubt && !settled) throw new Error(`The user must settle this first. ${doubt}`);
  return {
    value: {
      state: "known",
      number,
      unit: unitOf[property],
      ...(range && { range }),
      evidence: {
        supplied_by: "manufacturer",
        obtained: "datasheet",
        source: datasheet.title,
        as_printed: `${printed}, read as ${read_as}, from line ${line_number}: "${line}"`,
        date: datasheet.date,
        ...(datasheet.licence && { licence: datasheet.licence }),
        conditions: datasheet.conditions ?? "The datasheet's own test conditions. Check them on the page.",
        confirmed_by_user: confirmed_on,
      },
    },
    ...(direction && { direction }),
  };
}
