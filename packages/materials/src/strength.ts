import type { Direction, Material, Quantity } from "@openform/contracts";
import { figureOf, positive, trustOf, unknown } from "./value";

/** What would come to harm if the part broke. */
export type Holds = "building" | "vehicle" | "person" | "none_of_these";

export interface StrengthCheck {
  /** Always shown with the figure. */
  label: string;
  /** How many times the stress it could take before it breaks or stays bent. */
  times: Quantity;
  /** Set when openform will not judge the result. Show it instead of a pass or a fail. */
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
  if (load.holds !== "none_of_these") {
    const why =
      "openform does not judge parts that hold up a building, a vehicle or a person. Ask a qualified engineer.";
    return { label, times: unknown(why), refused: why };
  }
  const stress = positive(load.stress, "N/mm2");
  if (stress.state === "unknown") return { label, times: unknown(`The stress is not known. ${stress.reason}`) };
  // Whichever gives way first. One of the two is enough, because many sources give one.
  const limits = (["yield_strength", "tensile_strength"] as const).map((p) => ({
    p,
    value: positive(figureOf(material, p, load.direction), "N/mm2"),
  }));
  const known = limits.flatMap(({ value }) => (value.state === "known" ? [value] : []));
  const [first, ...rest] = known;
  if (!first) {
    const reason = limits.map((l) => (l.value.state === "unknown" ? l.value.reason : "")).at(-1);
    return { label, times: unknown(`The strength of ${material.name} is not known. ${reason}`) };
  }
  const limit = rest.reduce((a, b) => (b.number < a.number ? b : a), first);
  const s = stress.range ?? { low: stress.number, high: stress.number };
  const l = limit.range ?? { low: limit.number, high: limit.number };
  if (s.low <= 0) return { label, times: unknown("The stress could be zero, so there is nothing to compare.") };
  return {
    label,
    times: {
      state: "known",
      number: limit.number / stress.number,
      unit: "1",
      range: { low: l.low / s.high, high: l.high / s.low },
      evidence: {
        supplied_by: "openform",
        obtained: "estimate",
        source: `The strength of ${material.name}: ${limit.evidence.source ?? "the user's own figure"}`,
        date: load.date,
        conditions: `${limit.evidence.conditions ?? "Test conditions not given."} The strength figure is ${trustOf(limit.evidence).replaceAll("_", " ")}.`,
      },
    },
  };
}
