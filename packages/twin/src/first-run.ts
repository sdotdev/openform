// From a design to its first run: the record that a run needs, or all that is still missing for it.
import type { Artifact, ArtifactVersion, Project, Simulation, TimedInput } from "@openform/contracts";
import { checkFigures } from "./figures.ts";
import { BOARDS, boardOf, modelOf, NOT_RUN } from "./parts/index.ts";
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

/** How long a button is held, and the pause after it. */
const [HELD, PAUSE] = [1, 0.5];
/** The same with many buttons, such as those of a keyboard, so that the run stays short. */
const [HELD_OF_MANY, PAUSE_OF_MANY] = [0.2, 0.2];
const MANY = 4;
const DIAL_STEPS = 10;
/** Long enough for a light that goes on and off each second to do so a few times. */
const SHORTEST = 5;

const EACH_BOARD = [...BOARDS.values()].map(
  (board) => `${board.name.startsWith("Raspberry") ? "a" : "an"} ${board.name}`,
);
const ANY_BOARD = `${EACH_BOARD.slice(0, -1).join(", ")} or ${EACH_BOARD.at(-1)}`;

const round = (seconds: number) => Number(seconds.toFixed(3));

/** The newest build, if this board can run it: exactly one file, of the kind that it takes. */
function built({ latest }: Artifact, { part }: Piece): ArtifactVersion | undefined {
  const kind = boardOf(part);
  return kind && latest.files.length === 1 && latest.files[0]?.path.endsWith(kind.file) ? latest : undefined;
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
    const version = built(artifact, board);
    return version ? [{ artifact, version }] : [];
  });
  const at = ({ version }: (typeof found)[number]) => Date.parse(version.made_at);
  found.sort((a, b) => at(b) - at(a));
  return { all, mine, newest: found[0], others: found.length - 1 };
}

function noFirmware(project: Project, board: Piece, all: Artifact[], mine: Artifact[]): Missing {
  const { name } = board.instance;
  const kind = boardOf(board.part);
  const todo = kind?.todo ?? "";
  const [broken] = mine;
  if (broken) {
    return {
      what: "firmware",
      text: `The newest version of "${broken.name}" is not one single ${kind?.file} file, so ${name} cannot run it.`,
      todo,
    };
  }
  if (all.length > 0) {
    return {
      what: "firmware",
      text: `The product has more than one board, and "${all[0]?.name}" does not say which of them it is for.`,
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

/** Without this, the program would drive pins that nothing is joined to, and nobody would see why. */
function strangePins(project: Project, { instance, part }: Piece): Missing | undefined {
  const kind = boardOf(part);
  const ends = project.wires.flatMap(({ from, to }) => [from, to]).filter((at) => at.instance_id === instance.id);
  const wired = new Set(ends.map((at) => at.pin_id));
  const signals = ["input", "output", "input_or_output"];
  const strange = part.pins.filter((p) => wired.has(p.id) && signals.includes(p.role) && !kind?.pins.includes(p.id));
  if (!kind || strange.length === 0) return undefined;
  return {
    what: "board",
    text: `The simulation of an ${kind.name} does not know ${list(strange.map((p) => `"${p.id}"`))} of ${instance.name}, so nothing would reach what is wired there.`,
    todo: `Give the pins in the part of ${instance.name} the ids ${kind.called}. The label can stay as it is.`,
  };
}

/** A piece that looks like the board of the product, though the twin cannot run it. */
function otherBoard(project: Project, all: Piece[]): Piece | undefined {
  const programmed = project.artifacts.filter((a) => (a.kind === "firmware" || a.kind === "sketch") && a.about);
  return (
    all.find((piece) => programmed.some((a) => isFor(piece, a))) ??
    all.find(({ part }) => !modelOf(part) && part.pins.filter((p) => p.role === "input_or_output").length > 2)
  );
}

function inputsFor(
  all: Piece[],
  before: number,
  wired: (piece: Piece, pin: string) => boolean,
): { inputs: TimedInput[]; does: string[]; until: number } {
  const like = (models: string[]) => all.filter((p) => models.includes(p.part.twin_model ?? ""));
  const endless = like(["rotary-encoder"]);
  const pushed = endless.filter((p) => wired(p, "press_1") && wired(p, "press_2"));
  const sticks = like(["joystick"]);
  const buttons = [
    ...like(["push-button", "key-switch", "tilt-switch", "slide-switch", "motion-sensor"]),
    ...sticks,
    ...pushed,
  ];
  // A part with its own code is turned when its tests turn it.
  const turned = ({ part }: Piece) => {
    const tests = part.behaviour?.tests as { steps?: { input?: unknown }[] }[] | undefined;
    // Anything at all can stand in a record.
    return (
      Array.isArray(tests) && tests.some((t) => Array.isArray(t?.steps) && t.steps.some((s) => s?.input !== undefined))
    );
  };
  const dials = [
    ...like(["dial", "analog-sensor", "sensor-resistor", "motion-chip", "dht11"]),
    ...sticks,
    ...all.filter(turned),
  ];
  // A part with many keys gets a few of them typed, and a card reader is shown its card.
  const typed = [
    ...like(["keypad"]).map((p) => ({ ...p, keys: ["1", "2", "3", "#"], does: "types 123# on" })),
    ...like(["ir-receiver"]).map((p) => ({ ...p, keys: ["1", "2"], does: "sends 1 and 2 from the remote to" })),
    ...like(["card-reader"]).map((p) => ({ ...p, keys: ["card"], does: "holds its card to" })),
  ];
  const inputs: TimedInput[] = [];
  const does: string[] = [];
  let at = before;
  const many = buttons.length >= MANY;
  const [held, pause] = many ? [HELD_OF_MANY, PAUSE_OF_MANY] : [HELD, PAUSE];
  for (const { instance } of buttons) {
    inputs.push({ at_seconds: round(at), input: { input: "press", instance_id: instance.id } });
    at += held;
    inputs.push({ at_seconds: round(at), input: { input: "let_go", instance_id: instance.id } });
    at += pause;
  }
  if (buttons.length) {
    const each = buttons.length > 1 ? ", one after the other" : "";
    does.push(`It holds ${list(buttons.map((b) => b.instance.name))} for ${held} s${each}.`);
  }
  for (const { instance, keys, does: what } of typed) {
    for (const key of keys) {
      inputs.push({ at_seconds: round(at), input: { input: "press", instance_id: instance.id, key } });
      at += HELD_OF_MANY;
      inputs.push({ at_seconds: round(at), input: { input: "let_go", instance_id: instance.id, key } });
      at += PAUSE_OF_MANY;
    }
    does.push(`It ${what} ${instance.name}.`);
  }
  for (const { instance } of dials) {
    for (let step = 0; step <= DIAL_STEPS; step++) {
      inputs.push({
        at_seconds: round(at + (step * HELD) / DIAL_STEPS),
        input: { input: "dial", instance_id: instance.id, share: step / DIAL_STEPS },
      });
    }
    at += HELD + PAUSE;
  }
  if (dials.length) does.push(`It turns ${list(dials.map((d) => d.instance.name))} from one end to the other.`);
  for (const { instance } of endless) {
    for (const share of [1, 0]) {
      inputs.push({ at_seconds: round(at), input: { input: "dial", instance_id: instance.id, share } });
      // It takes a second to turn once.
      at += 1 + PAUSE;
    }
  }
  if (endless.length) does.push(`It turns ${list(endless.map((d) => d.instance.name))} once around and back.`);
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
  const loose = others.filter(({ instance, part }) => modelOf(part) && !wired.has(instance.id));
  if (loose.length > 0) out.push(`${name(loose)} ${is(loose.length)} not wired to anything.`);
  const second = others.filter(({ part }) => boardOf(part));
  if (second.length > 0)
    out.push(`${name(second)} ${is(second.length)} not run, because openform runs one board at a time.`);
  // A battery or a breadboard needs no model, because the wiring alone says what it does.
  const works = ["supply", "input", "output", "input_or_output"];
  const shown = others.filter(
    ({ part }) => !boardOf(part) && !modelOf(part) && part.pins.some((p) => works.includes(p.role)),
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
      todo: `Add the parts that it is made of, with ${ANY_BOARD} among them.`,
    });
    return { ready: false, missing };
  }
  const boards = all.filter((p) => boardOf(p.part));
  const candidates = boards.map((board) => ({ board, ...firmwareFor(project, board, boards.length === 1) }));
  const chosen = candidates.find((c) => c.newest) ?? candidates[0];
  const unrun = all.find((p) => NOT_RUN.has(p.part.twin_model ?? ""));
  if (!chosen && unrun) {
    missing.push({
      what: "board",
      text: `openform can build the program for ${unrun.instance.name}, but cannot simulate that board yet.`,
      todo: `To see the product run, make a version of the design with ${ANY_BOARD}.`,
    });
  } else if (!chosen) {
    const other = otherBoard(project, all);
    missing.push({
      what: "board",
      text: other
        ? `openform can only simulate ${ANY_BOARD}, and ${other.instance.name} is not marked as one.`
        : `The product has no board that openform can simulate. It needs ${ANY_BOARD}.`,
      todo: other
        ? `If it is one, say so in its part: twin_model ${[...BOARDS.keys()].map((id) => `"${id}"`).join(" or ")}. If not, make a version of the design with ${ANY_BOARD} to see it run. Its shape and wiring can be checked without a run.`
        : `Add ${ANY_BOARD}, and wire the parts to it.`,
    });
  } else {
    const unknown = strangePins(project, chosen.board);
    if (unknown) missing.push(unknown);
  }
  if (chosen && !chosen.newest) {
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
  const { inputs, does, until } = inputsFor(
    all.filter((p) => wired.has(p.instance.id) && modelOf(p.part)),
    boardOf(board.part)?.before ?? 0,
    ({ instance }, pin) =>
      project.wires.some((w) => [w.from, w.to].some((at) => at.instance_id === instance.id && at.pin_id === pin)),
  );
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
    const piece = pieces(project).get(board.instance_id);
    const newest = artifact && piece && built(artifact, piece);
    if (!newest || newest.version <= board.firmware.version) return board;
    changed = true;
    return { ...board, firmware: { ...board.firmware, version: newest.version } };
  });
  return changed ? { ...simulation, boards } : undefined;
}
