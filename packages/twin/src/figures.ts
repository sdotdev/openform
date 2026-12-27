// Refuses figures that cannot mean what they say, such as a resistance in millimetres.
import type { Project, Quantity, Unit } from "@openform/contracts";
import { MODELS } from "./parts/index.ts";
import { pieces } from "./values.ts";

/** Throws with a plain message at the first wrong figure of a piece or joint. An unknown one is fine. */
export function checkFigures(project: Project) {
  const check = (figure: Quantity | undefined, unit: Unit, what: string, least = 0) => {
    if (figure?.state !== "known") return;
    if (figure.unit !== unit) {
      throw new Error(`${what} is given in ${figure.unit}, and it must be in ${unit}. Correct it in the record.`);
    }
    const lowest = Math.min(figure.number, figure.range?.low ?? figure.number);
    if (!(lowest >= least)) throw new Error(`${what} is ${lowest} ${unit}, which cannot be. Correct it in the record.`);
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
      check(rating.free_speed, `${way}/s`, of("free speed"));
      check(rating.stall_amps, "A", of("stall current"));
    }
  }
  for (const { name, moves } of project.joints) {
    if (moves.motion === "fixed") continue;
    const way = moves.motion === "turns" ? "deg" : "mm";
    check(moves.lowest, way, `The lowest position of ${name}`, anything);
    check(moves.highest, way, `The highest position of ${name}`, anything);
  }
}
