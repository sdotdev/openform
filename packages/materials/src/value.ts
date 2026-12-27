import type { Direction, Evidence, Material, Property, Quantity, Reading, Trust, Unit } from "@openform/contracts";

// These follow `Evidence::trust` and `Material::value` in crates/contracts. The
// screens need them, and the core has no command for them.

/** The best first. */
const ORDER: Trust[] = ["user_measured", "calculated", "maker_datasheet", "published_reference", "sliced", "estimate"];

export function trustOf({ supplied_by: by, obtained: how, confirmed_by_user }: Evidence): Trust {
  if ((by === "agent" || by === "outside") && !confirmed_by_user) return "estimate";
  if (how === "measured" && by === "user") return "user_measured";
  if ((how === "measured" && by === "manufacturer") || how === "datasheet") return "maker_datasheet";
  if ((how === "measured" && by === "published_reference") || how === "reference") return "published_reference";
  if (how === "calculated" && by === "openform") return "calculated";
  return how === "sliced" ? "sliced" : "estimate";
}

/** The least trusted of several. */
export function leastTrusted(all: Trust[]): Trust {
  return ORDER[Math.max(...all.map((t) => ORDER.indexOf(t)))] ?? "estimate";
}

export const unknown = (reason: string): Quantity => ({ state: "unknown", reason });

/** The most trusted figure, and among equals the newest. The first one wins a tie. */
export function best(all: Quantity[]): Quantity | undefined {
  const rank = (q: Quantity) => (q.state === "known" ? ORDER.indexOf(trustOf(q.evidence)) : ORDER.length);
  const day = (q: Quantity) => (q.state === "known" ? q.evidence.date : "");
  return all.reduce<Quantity | undefined>((a, b) => {
    if (!a || rank(b) < rank(a)) return b;
    return rank(b) === rank(a) && day(b) > day(a) ? b : a;
  }, undefined);
}

/** Refuses a figure in the wrong unit, one with no source, or one that nothing real can have. */
export function positive(value: Quantity, unit: Unit): Quantity {
  if (value.state === "unknown") return value;
  if (value.unit !== unit) return unknown(`Expected ${unit}, but the value is in ${value.unit}.`);
  const { low, high } = value.range ?? { low: value.number, high: value.number };
  if (value.evidence.supplied_by !== "user" && !value.evidence.source?.trim()) {
    return unknown("It does not name its source.");
  }
  if (![low, value.number, high].every(Number.isFinite)) return unknown("It is not a usable number.");
  if (value.number <= 0 || low < 0) return unknown("It must be more than zero.");
  if (!(low <= value.number && value.number <= high)) return unknown("It is outside its own range.");
  return value;
}

const WAYS: Record<Direction, string> = {
  along_grain: "along the grain",
  across_grain: "across the grain",
  along_layers: "along the printed layers",
  across_layers: "across the printed layers",
};

/** The moisture that figures for wood are compared at. */
const USUAL_MOISTURE = 0.12;

/**
 * The figure to use for a pull in this direction, or in any direction when it is
 * left out. A figure for one direction never stands in for another.
 */
export function figureOf(material: Material, property: Property, direction?: Direction): Quantity {
  const readings: Reading[] = material.properties[property] ?? [];
  const known = (r: Reading) => r.value.state === "known";
  const pick = (wanted?: Direction): Quantity | string | undefined => {
    let all = readings.filter((r) => r.direction === wanted);
    if (new Set(all.filter(known).map((r) => r.moisture)).size > 1) {
      all = all.filter((r) => r.moisture !== undefined && Math.abs(r.moisture - USUAL_MOISTURE) < 1e-9);
      if (!all.length) return "It is known at several moistures, and none of them is 12 %.";
    }
    return best(all.map((r) => r.value));
  };
  const exact = direction && pick(direction);
  const anyway = pick();
  for (const why of [exact, anyway]) if (typeof why === "string") return unknown(why);
  const found = [exact, anyway] as (Quantity | undefined)[];
  const answer = found.find((q) => q?.state === "known");
  if (answer) return answer;
  const other = readings.find(known)?.direction;
  if (other && direction) return unknown(`It is known only ${WAYS[other]}, not ${WAYS[direction]}.`);
  if (other) return unknown(`It depends on the direction. It is known ${WAYS[other]}.`);
  return found.find((q) => q) ?? unknown("There is no figure on record.");
}
