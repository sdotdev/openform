// A first request for a product with electronics is big enough to share between
// openform's own agents (0054). openform decides that itself, from the words, so
// that no prompt is spent on asking, and it writes the tasks itself.

import type { ConnectionSetup, Discipline, NewRun, Project, Task, TaskId } from "@openform/contracts";
import { AUTO, plan, toRun } from "./start";

/** How the ids of these tasks begin. */
export const SPLIT = "split-";

const MAKE = /\b(design|build|make|create)\b/i;
/** Something that needs a circuit and a program, and is more than one light or button. */
const ELECTRIC =
  /\b(arduino|esp32|servo|motor|lamp|sensor|speaker|screen|display|relay|pump|fan|robot|electronics?|waves?|moves?|spins?)\b/i;

/** Said to be small, so one agent does it. */
const SIMPLE = /\b(simple|basic|quick|tiny)\b/i;

/** Asked, not ordered: answered in the chat. "Can you make me a robot?" is still an order. */
const ASKING =
  /^(how|what|why|which|when|where|who|is|are|does|do (i|you|we)|should|would it|will it|can i|could i|explain|tell me)\b/i;
const ORDER = /^(please\s+)?(can|could|would|will) you\b/i;

/**
 * Whether it is worth sharing. Only for a project with nothing in it yet: a change
 * to a design is one agent's work. Without a circuit and a program there is
 * nothing to make side by side.
 */
export const isBig = (words: string, project: Project) =>
  project.parts.length === 0 &&
  project.tasks.length === 0 &&
  !ASKING.test(words.trim()) &&
  (ORDER.test(words.trim()) || !words.trim().endsWith("?")) &&
  MAKE.test(words) &&
  !SIMPLE.test(words) &&
  ELECTRIC.test(words);

/** What each agent does. Only the program waits for the circuit, because it needs its pins. */
const JOBS: readonly { key: string; title: string; discipline: Discipline; after?: string; does: string }[] = [
  {
    key: "brief",
    title: "Brief and parts",
    discipline: "lead",
    does: "Write the brief and the requirements, and add every part with its sizes. Make no shapes, wires or program: other agents do, and they know only what you wrote into the project.",
  },
  {
    key: "circuit",
    title: "Circuit",
    discipline: "electronics",
    after: "brief",
    does: "Wire the parts that are there. Read the brief and the electronic parts. Make no shapes or program.",
  },
  {
    key: "shapes",
    title: "3D model",
    discipline: "mechanical",
    after: "brief",
    does: "Give every part its shape and its place, so that the product fits together. Read the brief and the parts. Change no wires and no program.",
  },
  {
    key: "program",
    title: "Program",
    discipline: "firmware",
    after: "circuit",
    does: "Write the program for the circuit as it is wired. Read the brief, the wires and the parts on them. Change no parts, shapes or wires.",
  },
];

/** Stands before the user's own words, so that the chat can show them again. */
export const ASKED = "The user asked for this product:";

/** Said to each, because every file an agent reads and every word it writes uses the plan. */
const SPARING =
  "Keep your context small. Open only the files that your job needs, do not check or redo another agent's job, and look something up only when your job depends on it. When you are done, say what you did in at most three sentences.";

export function splitTasks(words: string, id: string = crypto.randomUUID().slice(0, 8)): Task[] {
  const named = (key: string) => `${SPLIT}${id}-${key}` as TaskId;
  return JOBS.map((job) => ({
    id: named(job.key),
    title: job.title,
    detail: `${job.does}\n\n${SPARING}\n\n${ASKED}\n\n${words.trim()}`,
    state: "queued",
    discipline: job.discipline,
    waits_for: job.after ? [named(job.after)] : [],
    requirements: [],
    done_when: [],
  }));
}

/** Four tasks, and as many again for what has to be done over. Then the run stops and says so. */
const PROMPTS = "8";

/**
 * The run for them, with what "Auto" may use, or only the program that the user
 * picked. None when a crew may not use it, or when it would cost money for each
 * prompt: that needs limits, which are set in Team.
 */
export function splitRun(setups: readonly ConnectionSetup[], picked: string | undefined): NewRun | undefined {
  const made = toRun(
    { ...plan("Build the first design", AUTO), atOnce: "2", prompts: PROMPTS },
    setups.filter((s) => picked === undefined || s.provider === picked),
  );
  return "run" in made ? made.run : undefined;
}
