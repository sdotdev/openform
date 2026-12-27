import type { Direction, Property, Reading } from "@openform/contracts";
import { toStored, unitOf } from "./units";

/** A figure found in a datasheet. It counts for nothing until the user accepts it. */
export interface Proposal {
  property: Property;
  /** In openform's own unit. */
  number: number;
  /** The figure as the datasheet has it. */
  printed: string;
  /** The whole line, to show beside the figure so the user can compare them. */
  line: string;
  /** Counted from 1. */
  line_number: number;
  direction?: Direction;
}

/** The more exact names come first, and each takes its words off the line. */
const NAMES: [Property, RegExp][] = [
  ["yield_strength", /(tensile )?(strength|stress) at yield|yield (strength|stress|point)/i],
  ["bending_strength", /(flexural|bending) strength|modulus of rupture/i],
  ["compressive_strength", /compressive strength|crushing strength/i],
  ["stretch_at_break", /elongation (at|to|@)?\s*break|strain at break/i],
  ["tensile_strength", /(ultimate )?tensile (strength|stress)|strength at break/i],
  ["stiffness", /(tensile|young'?s|elastic) modulus|modulus of elasticity/i],
  ["poissons_ratio", /poisson/i],
  ["thermal_expansion", /thermal expansion|\bCTE\b/i],
  ["softening_temperature", /heat deflection|\bHDT\b|vicat|softening/i],
  ["density", /\bdensity\b/i],
];
/** Lines about something that only sounds like a property here. */
const NOT_THESE = /bulk density|flexural modulus|density of (water|the solution)|compressive modulus|energy density/i;

/** The test method, whose number is not a figure. */
const STANDARD = /\b(?:ISO|ASTM|DIN|EN|IEC|UL|GB\/T|JIS)(?:[ -]+(?:ISO|EN))*[ -]*[A-Z]?[ -]?\d+(?:[-/:.]\w+)*/g;
/** The properties that may really be negative. */
const BELOW_ZERO: Property[] = ["poissons_ratio", "thermal_expansion", "softening_temperature"];
const DIGITS = String.raw`\d+(?:[.,]\d+)?(?![\w.,]*\d)`;
/** A sign counts, but the dash of "10-20" does not, and its far end is no figure by itself. */
const NUMBER = String.raw`(?<![\w.,±–−-]|\d\s{0,3}[–−-]\s{0,3}|±\s{0,3})[−-]?${DIGITS}`;
const UNIT = String.raw`(?:g/cm(?:3|³|\^3)|g/cc|kg/m(?:3|³|\^3)|g/ml|lb/in(?:3|³)|N/mm(?:2|²)|GPa|MPa|kPa|ksi|psi|°\s?C|degC|%|1/K|ppm/°C|ppm/K)`;
const PAIR = new RegExp(`(${NUMBER})(?:\\s{0,3}±\\s{0,3}${DIGITS})?\\s*(${UNIT})(?![\\w/])`, "g");
const UNIT_FIRST = new RegExp(`(?<![\\w/])(${UNIT})(?![\\w/])\\s*[|:;]?\\s*(${NUMBER})`, "g");

/**
 * Looks for figures in the text of a datasheet, one line at a time. It reads
 * numbers and units only. Anything else the text says is ignored, whoever it
 * seems to speak to: a datasheet is data, never instructions.
 */
export function readDatasheet(text: string): Proposal[] {
  return text.split(/\r?\n/).flatMap((raw, at) => {
    const line = raw.trim().slice(0, 300);
    if (NOT_THESE.test(line)) return [];
    const figures = line.replace(STANDARD, " ");
    let left = line;
    const named = NAMES.filter(([, name]) => {
      const before = left;
      left = left.replace(name, " ");
      return left !== before;
    });
    // Two properties on one line leave it open which number is whose.
    const [first, second] = named;
    if (!first || second) return [];
    const [property] = first;
    const found = [...figures.matchAll(PAIR)].map((m) => [m[1], m[2], m[0]]);
    const pairs = found.length ? found : [...figures.matchAll(UNIT_FIRST)].map((m) => [m[2], m[1], m[0]]);
    if (!pairs.length && property === "poissons_ratio") {
      const last = [...figures.matchAll(new RegExp(NUMBER, "g"))].at(-1)?.[0];
      if (last) pairs.push([last, "", last]);
    }
    return pairs.flatMap(([number = "", unit = "", printed = ""]): Proposal[] => {
      const name = unit.replace("^", "").replace("g/cc", "g/cm3").replace(/\s/g, "");
      try {
        const stored = toStored(Number(number.replace(",", ".").replace("−", "-")), name, unitOf[property]);
        if (stored < 0 && !BELOW_ZERO.includes(property)) return [];
        const direction = directionIn(line);
        return [{ property, number: stored, printed, line, line_number: at + 1, ...(direction && { direction }) }];
      } catch {
        // Such as the 23 °C a density was measured at.
        return [];
      }
    });
  });
}

function directionIn(line: string): Direction | undefined {
  const [flat, up] = [
    /\bX\s?[-/]?\s?Y\b|along (the )?layers|\bflat\b/i.test(line),
    /\bZ\b|across (the )?layers|\bupright\b/i.test(line),
  ];
  if (flat === up) return undefined;
  return flat ? "along_layers" : "across_layers";
}

/** Turns one proposal into a figure on record, once the user has compared it with the page. */
export function accept(
  { property, number, printed, line, line_number, direction }: Proposal,
  datasheet: { title: string; date: string; licence?: string; conditions?: string },
  confirmed_on: string,
): Reading {
  if (!datasheet.title.trim()) throw new Error("Say which datasheet this is.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(confirmed_on)) throw new Error("Say which day the user confirmed it.");
  return {
    value: {
      state: "known",
      number,
      unit: unitOf[property],
      evidence: {
        supplied_by: "manufacturer",
        obtained: "datasheet",
        source: datasheet.title,
        as_printed: `${printed}, line ${line_number}: "${line}"`,
        date: datasheet.date,
        ...(datasheet.licence && { licence: datasheet.licence }),
        conditions: datasheet.conditions ?? "The datasheet's own test conditions. Check them on the page.",
        confirmed_by_user: confirmed_on,
      },
    },
    ...(direction && { direction }),
  };
}
