// Refuses figures that cannot mean what they say, such as a resistance in millimetres.
import type { Evidence, Project, Quantity, Unit } from "@openform/contracts";
import type { Weights } from "./load.ts";
import { MODELS } from "./parts/index.ts";
import { inAmps, known, pieces } from "./values.ts";

/**
 * Throws with a plain message at the first wrong figure of a piece or joint. An
 * unknown one is fine. Returns which figures are only somebody's estimate.
 */
export function checkFigures(project: Project, weights: Weights = {}): string[] {
  const estimates: string[] = [];
  const note = (evidence: Evidence, what: string) => {
    if (evidence.obtained === "estimate") estimates.push(what);
  };
  const check = (figure: Quantity | undefined, unit: Unit, what: string, least = 0, zero = true) => {
    if (figure?.state !== "known") return;
    if (figure.unit !== unit) {
      throw new Error(`${what} is given in ${figure.unit}, and it must be in ${unit}. Correct it in the record.`);
    }
    const lowest = Math.min(figure.number, figure.range?.low ?? figure.number);
    if (!(lowest >= least && (zero || lowest > 0)))
      throw new Error(`${what} is ${lowest} ${unit}, which cannot be. Correct it in the record.`);
    note(figure.evidence, what);
  };
  const anything = Number.NEGATIVE_INFINITY;

  for (const { instance, part } of pieces(project).values()) {
    const of = (what: string) => `The ${what} of ${instance.name}`;
    for (const pin of part.pins) {
      check(pin.volts, "V", of(`voltage at ${pin.label}`), anything);
      check(pin.max_amps, "A", of(`most current at ${pin.label}`));
    }
    for (const limit of part.shared_limits) check(limit.max_amps, "A", of(`most current for "${limit.name}"`));
    for (const [name, unit] of Object.entries(MODELS.get(part.twin_model ?? "")?.units ?? {})) {
      const setting = part.settings[name];
      if (setting?.kind === "measured") check(setting.value, unit, of(name.replaceAll("_", " ")));
      else if (setting) throw new Error(`${of(name.replaceAll("_", " "))} has no unit. Give it in ${unit}.`);
    }
    const weight = weights[part.id] ?? (part.mass.from === "supplied" ? part.mass : undefined);
    check(weight?.mass, "kg", of("mass"));
    if (weight?.centre_of_gravity.state === "known") note(weight.centre_of_gravity.evidence, of("centre of gravity"));
    if (weight?.inertia.state === "known") note(weight.inertia.evidence, of("inertia"));
    const { actuator } = part;
    if (!actuator) continue;
    const way = actuator.moves === "turns" ? "deg" : "mm";
    const { control } = actuator;
    if (control.control === "pulse") {
      check(control.shortest, "s", of("shortest pulse"));
      check(control.longest, "s", of("longest pulse"));
      check(control.position_at_shortest, way, of("position at the shortest pulse"), anything);
      check(control.position_at_longest, way, of("position at the longest pulse"), anything);
      check(control.shortest_accepted, "s", of("shortest accepted pulse"));
      check(control.longest_accepted, "s", of("longest accepted pulse"));
      check(control.longest_gap, "s", of("longest gap between pulses"));
      check(control.dead_band, "s", of("dead band"));
    }
    for (const rating of actuator.ratings) {
      check(rating.volts, "V", of("rated voltage"));
      check(rating.free_speed, `${way}/s`, of("free speed"), 0, false);
      check(rating.stall_strength, actuator.moves === "turns" ? "N*mm" : "N", of("stall strength"), 0, false);
      check(rating.stall_amps, "A", of("stall current"));
      check(rating.free_amps, "A", of("free current"));
      check(rating.idle_amps, "A", of("idle current"));
      const [free, stall] = [known(rating.free_amps), known(rating.stall_amps)];
      if (free !== undefined && stall !== undefined && free >= stall) {
        throw new Error(
          `${of("free current")} is ${inAmps(free)}, and its stall current ${inAmps(stall)}. A motor takes more when it is stuck. Correct it in the record.`,
        );
      }
    }
    check(actuator.inertia, actuator.moves === "turns" ? "kg*mm2" : "kg", of("inertia of the moving parts"));
  }
  for (const { name, moves, driven_by } of project.joints) {
    if (moves.motion === "fixed") continue;
    const way = moves.motion === "turns" ? "deg" : "mm";
    check(moves.lowest, way, `The lowest position of ${name}`, anything);
    check(moves.highest, way, `The highest position of ${name}`, anything);
    const strength = moves.motion === "turns" ? "N*mm" : "N";
    check(moves.friction, strength, `The friction of ${name}`);
    check(moves.to_start, strength, `What it takes to start ${name}`);
    const efficiency = driven_by?.efficiency;
    check(efficiency, "1", `The efficiency at ${name}`);
    const share = efficiency?.state === "known" ? efficiency.number : 1;
    if (!(share > 0 && share <= 1)) {
      throw new Error(`The efficiency at ${name} is ${share}, and it must be more than 0 and at most 1.`);
    }
  }
  return estimates;
}
