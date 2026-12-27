import type { Direction, Material, Property, Quantity } from "@openform/contracts";
import { ends } from "./mass";
import { figureOf, positive, trustOf, unknown } from "./value";

/** What would come to harm if the part broke. */
export type Holds = "building" | "vehicle" | "person" | "none_of_these";

export interface StrengthCheck {
  /** Always shown with the figures. */
  label: string;
  /** How many times the stress it takes until it stays bent. */
  stays_bent: Quantity;
  /** How many times the stress it takes until it breaks. */
  breaks: Quantity;
  /** Whichever comes first. Unknown unless both are known, because the other might come sooner. */
  gives_way: Quantity;
  /** Set when openform will not judge the result. Show it instead of any figure. */
  refused?: string;
}

/**
 * Compares a stress with what the material can take. It never says that
 * something is safe, and for a building, a vehicle or a person it gives no figure.
 */
export function checkStrength(
  material: Material,
  load: { stress: Quantity; direction?: Direction; holds: Holds; date: string },
): StrengthCheck {
  const label = "An estimate, not a safety check. It leaves out wear, knocks, heat, sharp corners and weak spots.";
  const all = (q: Quantity) => ({ label, stays_bent: q, breaks: q, gives_way: q });
  if (load.holds !== "none_of_these") {
    const why =
      "openform does not judge parts that hold up a building, a vehicle or a person. Ask a qualified engineer.";
    return { ...all(unknown(why)), refused: why };
  }
  const stress = positive(load.stress, "N/mm2");
  if (stress.state === "unknown") return all(unknown(`The stress is not known. ${stress.reason}`));
  const s = ends(stress);
  if (s.low <= 0) return all(unknown("The stress could be zero, so there is nothing to compare."));

  const times = (property: Property, what: string): Quantity => {
    const limit = positive(figureOf(material, property, load.direction), "N/mm2");
    if (limit.state === "unknown")
      return unknown(`The stress at which ${material.name} ${what} is not known. ${limit.reason}`);
    const l = ends(limit);
    return {
      state: "known",
      number: limit.number / stress.number,
      unit: "1",
      range: { low: l.low / s.high, high: l.high / s.low },
      evidence: {
        supplied_by: "openform",
        obtained: "estimate",
        source: `The stress at which ${material.name} ${what}: ${limit.evidence.source ?? "the user's own figure"}`,
        date: load.date,
        conditions: `${limit.evidence.conditions ?? "Test conditions not given."} That figure is ${trustOf(limit.evidence).replaceAll("_", " ")}.`,
      },
    };
  };
  const stays_bent = times("yield_strength", "stays bent");
  const breaks = times("tensile_strength", "breaks");
  return { label, stays_bent, breaks, gives_way: sooner(stays_bent, breaks) };
}

function sooner(a: Quantity, b: Quantity): Quantity {
  const missing = [a, b].flatMap((q) => (q.state === "unknown" ? [q.reason] : []));
  if (a.state === "unknown" || b.state === "unknown") {
    return unknown(`It may give way sooner than the figure shown. ${missing.join(" ")}`);
  }
  const [first, second] = a.number <= b.number ? [a, b] : [b, a];
  const [x, y] = [ends(first), ends(second)];
  return { ...first, range: { low: Math.min(x.low, y.low), high: Math.min(x.high, y.high) } };
}
