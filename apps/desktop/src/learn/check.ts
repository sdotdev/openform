// Checks a step that the user did themselves, by a whole run and nothing less.
import type { InstanceId, Project, Simulation } from "@openform/contracts";
import { type Clash, clashes, type Frame, problemKey } from "@openform/twin";

/** The goal: these two stay apart. */
export interface Goal {
  pieces: readonly [InstanceId, InstanceId];
  /** The run that showed them touch: how it is set up, how it ended and what was wrong in it. */
  simulation: Simulation;
  /** The joint that brought them together. A piece that no longer moves hits nothing, and that says little. */
  joint?: string;
  clashes: readonly string[];
  problems: readonly string[];
}

export interface Ran {
  project: Project;
  simulation: Simulation;
  frame: Frame;
}

export type Verdict =
  /** No run has reached its end since the last change. */
  { is: "run_it" } | { is: "not_yet"; why: string } | { is: "cannot_tell"; why: string } | { is: "done" };

const key = (pieces: readonly InstanceId[]) => [...pieces].sort().join("\n");
const nameOf = ({ instances }: Project, id: InstanceId) => instances.find((i) => i.id === id)?.name ?? id;

/** What the run tests. Another program is a change to the product, and another name changes nothing. */
const tests = ({ start, up, contact, inputs, seconds }: Simulation) =>
  JSON.stringify([start, up, contact, inputs, seconds]);

export const goalOf = (
  { project, simulation, frame }: Ran,
  { pieces, joint }: Pick<Clash, "pieces" | "joint">,
): Goal => ({
  pieces,
  simulation,
  ...(joint && { joint: joint.joint_id }),
  clashes: clashes(project, frame).map((c) => key(c.pieces)),
  problems: frame.problems.map(problemKey),
});

/** `ended` is the run on screen once it has reached its end. */
export function check(goal: Goal, ended: Ran | undefined): Verdict {
  if (!ended || ended.simulation.id !== goal.simulation.id) return { is: "run_it" };
  const { project, frame } = ended;
  if (tests(ended.simulation) !== tests(goal.simulation))
    return {
      is: "cannot_tell",
      why: "The run itself was changed, such as how long it takes, so it no longer tests the same thing.",
    };
  const gone = goal.pieces.filter((id) => !project.instances.some((i) => i.id === id));
  if (gone.length) return { is: "cannot_tell", why: "One of the two pieces is no longer in the project." };
  if (goal.joint !== undefined && !project.joints.some((j) => j.id === goal.joint && j.moves.motion !== "fixed"))
    return {
      is: "cannot_tell",
      why: "The joint that brought them together no longer moves, so this run does not test it.",
    };
  const now = clashes(project, frame);
  const still = now.find((c) => key(c.pieces) === key(goal.pieces));
  const unsure = goal.pieces.filter((id) => frame.contact_unsure.includes(id)).map((id) => nameOf(project, id));
  if (unsure.length)
    return {
      is: "cannot_tell",
      why: `${unsure.join(" and ")} ${unsure.length > 1 ? "have" : "has"} no shape or place, or a shape that is too rough, so a run cannot say whether the two touch.`,
    };
  if (still) return { is: "not_yet", why: still.text };
  const other = now.find((c) => !goal.clashes.includes(key(c.pieces)));
  if (other) return { is: "not_yet", why: `They stay apart, but now ${other.text}` };
  const problem = frame.problems.find((p) => !goal.problems.includes(problemKey(p)));
  if (problem) return { is: "not_yet", why: `They stay apart, but the run has a new problem. ${problem.text}` };
  return { is: "done" };
}
