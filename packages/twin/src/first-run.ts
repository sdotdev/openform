// From a design to its first run: the record that a run needs, or all that is still missing for it.
import type { Artifact, ArtifactVersion, Project, Simulation, TimedInput } from "@openform/contracts";
import { checkFigures } from "./figures.ts";
import { BOARD, MODELS, modelOf } from "./parts/index.ts";
import { type Piece, pieces } from "./values.ts";
import { list } from "./wiring.ts";

/** One thing without which nothing can run. */
export interface Missing {
  what: "pieces" | "board" | "firmware" | "figure";
  /** What is missing and why the run needs it. */
  text: string;
  /** What to do about it. */
  todo: string;
}

export type FirstRun =
  | {
      ready: true;
      simulation: Simulation;
      /** What the run does, in the order that it does it. */
      does: string[];
      /** What it cannot show, though it runs. */
      without: string[];
    }
  | { ready: false; missing: Missing[] };

/** When the first thing is pressed, so that the start of the program is seen as well. */
const BEFORE = 0.5;
/** How long a button is held, and the pause after it. */
const [HELD, PAUSE] = [1, 0.5];
/** The same with many buttons, such as those of a keyboard, so that the run stays short. */
const [HELD_OF_MANY, PAUSE_OF_MANY] = [0.2, 0.2];
const MANY = 4;
const DIAL_STEPS = 10;
/** Long enough for a light that goes on and off each second to do so a few times. */
const SHORTEST = 5;

const round = (seconds: number) => Number(seconds.toFixed(3));

/** The newest build, if the twin can run it: exactly one file, and a `.hex`. */
function built({ versions }: Artifact): ArtifactVersion | undefined {
  const last = versions.at(-1);
  return last?.files.length === 1 && last.files[0]?.path.endsWith(".hex") ? last : undefined;
}

/** Whether a build is for this board. One that does not say is for any. */
const isFor = ({ instance, part }: Piece, { about }: Artifact) =>
  !about ||
  (about.record === "instance" && about.id === instance.id) ||
  (about.record === "part" && about.id === part.id);

function firmwareFor(project: Project, board: Piece, alone: boolean) {
  const all = project.artifacts.filter((a) => a.kind === "firmware" && isFor(board, a));
  const own = all.filter((a) => a.about);
  // With two boards, a build that does not say for which could be the wrong one.
  const mine = own.length > 0 ? own : alone ? all : [];
  const found = mine.flatMap((artifact) => {
    const version = built(artifact);
    return version ? [{ artifact, version }] : [];
  });
  const at = ({ version }: (typeof found)[number]) => Date.parse(version.made_at);
  found.sort((a, b) => at(b) - at(a));
  return { all, mine, newest: found[0], others: found.length - 1 };
}

function noFirmware(project: Project, board: Piece, all: Artifact[], mine: Artifact[]): Missing {
  const { name } = board.instance;
  const todo = "Build the sketch for the Arduino Uno. openform runs the built file, which ends in .hex.";
  const [broken] = mine;
  if (broken) {
    return {
      what: "firmware",
      text: `The newest version of "${broken.name}" is not one single .hex file, so ${name} cannot run it.`,
      todo: "Build the sketch again.",
    };
  }
  if (all.length > 0) {
    return {
      what: "firmware",
      text: `The product has more than one Arduino Uno, and "${all[0]?.name}" does not say which of them it is for.`,
      todo: "Say in the record of the firmware which board it is about.",
    };
  }
  const sketch = project.artifacts.find((a) => a.kind === "sketch" && isFor(board, a));
  return sketch
    ? { what: "firmware", text: `"${sketch.name}" is not built yet, so ${name} has nothing to run.`, todo }
    : {
        what: "firmware",
        text: `There is no program for ${name} yet, so it would do nothing.`,
        todo: `Write a sketch for it. ${todo}`,
      };
}

/** A piece that looks like the board of the product, though the twin cannot run it. */
function otherBoard(project: Project, all: Piece[]): Piece | undefined {
  const programmed = project.artifacts.filter((a) => (a.kind === "firmware" || a.kind === "sketch") && a.about);
  return (
    all.find((piece) => programmed.some((a) => isFor(piece, a))) ??
    all.find(
      ({ part }) =>
        !MODELS.has(part.twin_model ?? "") && part.pins.filter((p) => p.role === "input_or_output").length > 2,
    )
  );
}

function inputsFor(all: Piece[]): { inputs: TimedInput[]; does: string[]; until: number } {
  const [buttons, dials] = ["push-button", "dial"].map((model) => all.filter((p) => p.part.twin_model === model));
  const inputs: TimedInput[] = [];
  const does: string[] = [];
  let at = BEFORE;
  const many = (buttons?.length ?? 0) >= MANY;
  const [held, pause] = many ? [HELD_OF_MANY, PAUSE_OF_MANY] : [HELD, PAUSE];
  for (const { instance } of buttons ?? []) {
    inputs.push({ at_seconds: round(at), input: { input: "press", instance_id: instance.id } });
    at += held;
    inputs.push({ at_seconds: round(at), input: { input: "let_go", instance_id: instance.id } });
    at += pause;
  }
  if (buttons?.length) {
    const each = buttons.length > 1 ? ", one after the other" : "";
    does.push(`It holds ${list(buttons.map((b) => b.instance.name))} for ${held} s${each}.`);
  }
  for (const { instance } of dials ?? []) {
    for (let step = 0; step <= DIAL_STEPS; step++) {
      inputs.push({
        at_seconds: round(at + (step * HELD) / DIAL_STEPS),
        input: { input: "dial", instance_id: instance.id, share: step / DIAL_STEPS },
      });
    }
    at += HELD + PAUSE;
  }
  if (dials?.length) does.push(`It turns ${list(dials.map((d) => d.instance.name))} from one end to the other.`);
  return { inputs, does, until: at };
}

function without(project: Project, all: Piece[], board: Piece): string[] {
  const out: string[] = [];
  const wired = new Set(project.wires.flatMap(({ from, to }) => [from.instance_id, to.instance_id]));
  if (!wired.has(board.instance.id))
    out.push(`Nothing is wired to ${board.instance.name}, so only its own program runs.`);
  const others = all.filter((p) => p !== board);
  const name = (list_: Piece[]) => list(list_.map((p) => p.instance.name));
  const is = (n: number) => (n === 1 ? "is" : "are");
  const loose = others.filter(({ instance, part }) => MODELS.has(part.twin_model ?? "") && !wired.has(instance.id));
  if (loose.length > 0) out.push(`${name(loose)} ${is(loose.length)} not wired to anything.`);
  const second = others.filter(({ part }) => part.twin_model === BOARD);
  if (second.length > 0)
    out.push(`${name(second)} ${is(second.length)} not run, because openform runs one board at a time.`);
  // A battery or a breadboard needs no model, because the wiring alone says what it does.
  const works = ["supply", "input", "output", "input_or_output"];
  const shown = others.filter(
    ({ part }) => part.twin_model !== BOARD && !modelOf(part) && part.pins.some((p) => works.includes(p.role)),
  );
  if (shown.length > 0) out.push(`openform cannot simulate ${name(shown)}, and only shows it.`);
  const stuck = project.joints.filter((j) => j.moves.motion !== "fixed" && !j.driven_by).map((j) => j.name);
  if (stuck.length > 0) out.push(`Nothing drives ${list(stuck)}, so it stays where it is.`);
  return out;
}

/** What `project` needs for its first run. It changes nothing, and gives the same answer for the same project. */
export function firstRun(project: Project): FirstRun {
  const all = [...pieces(project).values()];
  const missing: Missing[] = [];
  if (all.length === 0) {
    missing.push({
      what: "pieces",
      text: "Nothing is placed in the product yet.",
      todo: "Add the parts that it is made of, with an Arduino Uno among them.",
    });
    return { ready: false, missing };
  }
  const boards = all.filter((p) => p.part.twin_model === BOARD);
  const candidates = boards.map((board) => ({ board, ...firmwareFor(project, board, boards.length === 1) }));
  const chosen = candidates.find((c) => c.newest) ?? candidates[0];
  if (!chosen) {
    const other = otherBoard(project, all);
    missing.push({
      what: "board",
      text: other
        ? `openform can only simulate an Arduino Uno for now, and ${other.instance.name} is not one.`
        : "The product has no board that openform can simulate. That is only the Arduino Uno for now.",
      todo: other
        ? "To see it run, make a version of the design with an Arduino Uno. Its shape and wiring can be checked without a run."
        : "Add an Arduino Uno, and wire the parts to it.",
    });
  } else if (!chosen.newest) {
    missing.push(noFirmware(project, chosen.board, chosen.all, chosen.mine));
  }
  try {
    checkFigures(project);
  } catch (error) {
    // Its message ends with what to do.
    const said = error instanceof Error ? error.message : String(error);
    const [, text = said, todo = ""] = /^(.*?\.) ((?:Correct|Give) .*)$/s.exec(said) ?? [];
    missing.push({ what: "figure", text, todo });
  }
  if (missing.length > 0 || !chosen?.newest) return { ready: false, missing };

  const { board, newest, others } = chosen;
  const { artifact, version } = newest;
  const wired = new Set(project.wires.flatMap(({ from, to }) => [from.instance_id, to.instance_id]));
  const { inputs, does, until } = inputsFor(all.filter((p) => wired.has(p.instance.id) && modelOf(p.part)));
  const taken = new Set(project.simulations.map((s) => s.id));
  let id = "first-run";
  for (let n = 2; taken.has(id); n++) id = `first-run-${n}`;
  const more = others > 0 ? ", the newest of its programs" : "";
  return {
    ready: true,
    simulation: {
      id,
      name: inputs.length > 0 ? "Try each control once" : "Let it run",
      boards: [{ instance_id: board.instance.id, firmware: { artifact_id: artifact.id, version: version.version } }],
      start: [],
      // So that a clash is found and said, and does not only stop the piece.
      contact: "is_reported",
      inputs,
      seconds: round(Math.max(SHORTEST, until)),
    },
    does: [`${board.instance.name} runs "${artifact.name}", version ${version.version}${more}.`, ...does],
    without: without(project, all, board),
  };
}

/** The same run with the newest build of its firmware, when it still has an older one. */
export function withNewest(project: Project, simulation: Simulation): Simulation | undefined {
  let changed = false;
  const boards = simulation.boards.map((board) => {
    const artifact = project.artifacts.find((a) => a.id === board.firmware.artifact_id);
    const newest = artifact && built(artifact);
    if (!newest || newest.version <= board.firmware.version) return board;
    changed = true;
    return { ...board, firmware: { ...board.firmware, version: newest.version } };
  });
  return changed ? { ...simulation, boards } : undefined;
}
