import type { Material, Quantity } from "@openform/contracts";
import { positive } from "./value";

// The user's own figures. None of these fills in who made it: the core does that
// from who asked, so an agent cannot pass its own figure off as the user's.

/**
 * What one piece weighs by the scales. `step_g` is the smallest step they show.
 * Weighing several alike pieces together gives a small part a better figure.
 */
export function onTheScales(grams: number, step_g: number, date: string, pieces = 1): Quantity {
  if (!(Number.isInteger(pieces) && pieces > 0)) throw new RangeError("Say how many pieces were on the scales.");
  if (!(grams > 0)) throw new RangeError("Type what the scales show, in grams. It must be more than zero.");
  if (!(step_g > 0)) throw new RangeError("Say the smallest step the scales show, such as 0.1 g.");
  if (step_g >= grams) throw new RangeError("These scales are too coarse for this part. Weigh several together.");
  return {
    state: "known",
    number: grams / 1000 / pieces,
    unit: "kg",
    // The last digit is rounded, and kitchen scales are often one step out.
    range: { low: (grams - step_g) / 1000 / pieces, high: (grams + step_g) / 1000 / pieces },
    evidence: {
      supplied_by: "user",
      obtained: "measured",
      date,
      conditions: `${pieces > 1 ? `${pieces} pieces weighed together, on scales` : "Scales"} with ${step_g} g steps.`,
    },
  };
}

/** What the slicer says, without supports. */
export function fromTheSlicer(grams: number, program: string, date: string): Quantity {
  if (!(grams > 0)) throw new RangeError("Type what the slicer shows, in grams. It must be more than zero.");
  if (!program.trim()) throw new Error("Say which slicer gave the figure.");
  return {
    state: "known",
    number: grams / 1000,
    unit: "kg",
    evidence: { supplied_by: "user", obtained: "sliced", source: program, date },
  };
}

/**
 * The user's own copy of a material, from weighing a solid piece of it. The
 * general material stays as it was, and figures not measured are not copied.
 */
export function measuredCopy(
  from: Material,
  copy: { id: string; name: string; maker?: string },
  mass: Quantity,
  volume: Quantity,
  moisture?: number,
): Material {
  const [m, v] = [positive(mass, "kg"), positive(volume, "mm3")];
  if (m.state === "unknown") throw new Error(`The mass cannot be used. ${m.reason}`);
  if (v.state === "unknown") throw new Error(`The volume cannot be used. ${v.reason}`);
  if (m.evidence.obtained !== "measured") throw new Error("Only a mass from the scales can correct a material.");
  if (from.family === "wood" && moisture === undefined) {
    throw new Error(
      "Wood weighs more when it is damp. Say how much moisture it holds, such as 0.12 for wood kept indoors.",
    );
  }
  if (moisture !== undefined && !(moisture >= 0))
    throw new RangeError("Moisture is a share of the dry weight, such as 0.12.");
  const [a, b] = [m.range ?? { low: m.number, high: m.number }, v.range ?? { low: v.number, high: v.number }];
  if (b.low <= 0) throw new Error("The volume is not known well enough to work out a density.");
  return {
    ...copy,
    family: from.family,
    based_on: from.id,
    properties: {
      density: [
        {
          value: {
            state: "known",
            number: m.number / v.number,
            unit: "kg/mm3",
            range: { low: a.low / b.high, high: a.high / b.low },
            evidence: {
              ...m.evidence,
              conditions: [`${grams(m.number)} on the scales, for ${cm3(v.number)}.`, m.evidence.conditions]
                .filter(Boolean)
                .join(" "),
            },
          },
          ...(moisture !== undefined && { moisture }),
        },
      ],
    },
  };
}

const grams = (kg: number) => `${Number((kg * 1000).toPrecision(6))} g`;
const cm3 = (mm3: number) => `${Number((mm3 / 1000).toPrecision(6))} cm³`;
