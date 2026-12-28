// Checks the wiring of a product without running it, so that no firmware is needed.
import type { PinRole, Project } from "@openform/contracts";
import { checkFigures } from "./figures.ts";
import { boardOf } from "./parts/index.ts";
import { type Problem, Problems } from "./problems.ts";
import { checkWiring, readWiring } from "./wiring.ts";

export interface WireCheck {
  problems: Pick<Problem, "kind" | "text" | "pins">[];
  /** What could not be checked, and why. */
  limits: string[];
}

/** Finds the mistakes that a run would name at its start, by the same rules. */
export function checkWires(project: Project): WireCheck {
  try {
    checkFigures(project);
  } catch (error) {
    // With a figure in a wrong unit, every sum with it is wrong too.
    return {
      problems: [{ kind: "unknown_value", text: (error as Error).message, pins: [] }],
      limits: ["The rest of the wiring is not checked until that figure is corrected."],
    };
  }
  const kindOf = (partId: string) => {
    const part = project.parts.find((p) => p.id === partId);
    return part && boardOf(part);
  };
  const boards = project.instances.filter((i) => kindOf(i.part_id));
  const limits = new Set<string>();
  const found = new Map<string, WireCheck["problems"][number]>();
  // Each board counts from its own ground, so with several the wiring is looked at from each of them.
  for (const board of boards.length ? boards : [undefined]) {
    const problems = new Problems();
    const kind = board && kindOf(board.part_id);
    const chip = board && kind && { id: board.id, pins: kind.pins, mostVolts: kind.mostVolts };
    checkWiring(project, readWiring(project, board?.id), chip, problems, limits);
    for (const { kind, text, pins } of problems.list()) {
      // Of another board it says that it has no firmware, and here none has.
      if (kind === "no_model" && boards.some((b) => text.startsWith(`${b.name} has no firmware`))) continue;
      // Any of the boards may run on USB, and not only the one that this look counts from.
      if (kind === "not_powered" && pins.some((p) => boards.some((b) => b.id === p.instance_id))) continue;
      // That the twin does not know a part, or cannot work something out, is no mistake in the wiring.
      if (kind === "not_simulated" || kind === "no_model") {
        limits.add(text);
        continue;
      }
      const which = pins.map((p) => JSON.stringify([p.instance_id, p.pin_id])).sort();
      const key = `${kind} ${which.join()} ${which.length ? "" : text}`;
      if (!found.has(key)) found.set(key, { kind, text, pins });
    }
  }
  const wired = new Set(project.wires.flatMap((w) => [w.from.instance_id, w.to.instance_id]));
  for (const { id, part_id, name } of project.instances) {
    const part = project.parts.find((p) => p.id === part_id);
    const has = (role: PinRole) => part?.pins.some((p) => p.role === role);
    // What gives power and has pins that firmware sets is a board.
    if (kindOf(part_id) || !wired.has(id) || !has("source") || !has("input_or_output")) continue;
    limits.add(
      `openform does not know the board ${name} yet, so whether one of its pins is used twice is not checked.`,
    );
  }
  return { problems: [...found.values()], limits: [...limits] };
}
