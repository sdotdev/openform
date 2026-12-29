// Answers an agent's question with openform's own checks, those that the tabs use. It writes nothing to the
// project, and says with every answer what it did not look at.

import { CadClient, CadProblem, type CadWorker, type Made } from "@openform/cad";
import type { ArtifactRef, PinAt, Project, Wire } from "@openform/contracts";
import { ScriptProblem } from "@openform/script";
import { checkWires, type WorkerLike } from "@openform/twin";
import { build, newScripts, type Scripts } from "../cad/build";
import { filesOf, type Point, readSource, refOf } from "../cad/files";
import { exactOf, inOrder, leftOpen, pairText, summary, toCompare } from "../cad/fit";
import { today } from "../cad/store";
import { contactDoubt } from "../cad/words";
import { netsOf, notWired } from "../wiring/nets";
import { NEVER_CHECKED } from "../wiring/never";
import { type Circuits, newCircuits, read as readScript, withIt } from "../wiring/script";
import type { picture } from "./picture-client";
import { BadQuestion, type PartCode, type Question, readQuestion } from "./question";
import { run, type VersionOf } from "./run";

export interface Context {
  /** The records as the one who asks has them, which need not be what is on screen. */
  project: Project;
  /** The bytes of one file of a saved result. */
  read(result: ArtifactRef, path: string): Promise<Uint8Array>;
  /** In the app this is `versionOf` in `results/versions.ts`. The project itself holds only the newest version. */
  versionOf: VersionOf;
  stop: AbortSignal;
}

/** Text from the project is in both as data. `not_checked` belongs to the answer, and is passed on with it. */
export type Reply = ({ answer: object } | { problem: string }) & {
  not_checked: string[];
  /** PNG files in base64, which the tool gives to the agent as pictures. */
  pictures?: string[];
};

/** For all the code of one question, as for one change in the app. */
const CODE_S = 180;
const SLOW = `This took longer than ${CODE_S / 60} minutes, so it was stopped. The code may never end, or its part may be too large or have too much detail.`;
const FIT_S = 180;
/** An answer is read by a model, so it stays short: this many letters, and never cut in the middle. */
const MOST = 50_000;

const NOT_CHECKED: Record<Exclude<Question["check"], "run">, readonly string[]> = {
  wiring: NEVER_CHECKED,
  shape: [
    "Whether it can be printed or cut, and whether it is strong enough.",
    "Whether it fits the other pieces. The check of the fit says that.",
    "Nothing was saved. To put it in the model, hand over an openform design block with the part's exact name and this code as its shape.",
  ],
  fit: ["Whether the pieces can be put together, and in which order."],
};

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const round = (n: number) => Number(n.toFixed(3)) + 0;

/** Leaves out the end of a list, so that the whole stays readable, and says so. */
function within<T>(list: T[], most: number): { kept: T[]; left: number } {
  let letters = 0;
  const end = list.findIndex((item) => {
    letters += JSON.stringify(item).length;
    return letters > most;
  });
  return end < 0 ? { kept: list, left: 0 } : { kept: list.slice(0, end), left: list.length - end };
}

/** Sentences on what was not looked at. One with many names is shortened between them and its reason, never dropped. */
function openPoints(list: string[]): string[] {
  const short = list.map((text) =>
    text.length > 1500
      ? `${text.slice(0, 1000)} … (${text.length - 1400} letters left out) … ${text.slice(-400)}`
      : text,
  );
  const { kept, left } = within(short, MOST / 10);
  return left ? [...kept, `${left} more points that were not checked were left out here.`] : kept;
}

export class Checks {
  readonly #client: CadClient;
  readonly #scripts: () => Scripts;
  readonly #circuits: () => Circuits;

  readonly #twin: () => WorkerLike;

  readonly #draw: typeof picture | undefined;

  /** They have workers of their own, so that a question never stands in the way of what the user does. */
  constructor(
    worker: () => CadWorker,
    twin: () => WorkerLike,
    own: () => Scripts = newScripts,
    draws?: typeof picture,
    wires: () => Circuits = newCircuits,
  ) {
    this.#draw = draws;
    this.#twin = twin;
    this.#scripts = own;
    this.#circuits = wires;
    this.#client = new CadClient(worker, { idle_s: 20 });
  }

  close() {
    this.#client.close();
  }

  async answer(asked: unknown, context: Context): Promise<Reply> {
    let question: Question;
    try {
      question = readQuestion(asked);
    } catch (error) {
      return { problem: said(error), not_checked: ["Nothing was checked."] };
    }
    try {
      switch (question.check) {
        case "wiring": {
          const { code } = question;
          if (code === undefined) return wiring(context.project);
          return await this.#boxed(this.#circuits, (box) => this.#circuit(code, box, context));
        }
        case "shape":
          return await this.#boxed(this.#scripts, (box) => this.#shape(question, box, context.stop));
        case "fit":
          return await this.#boxed(this.#scripts, (box) => this.#fit(question.shapes ?? [], box, context));
        case "run":
          return await run(context.project, question.simulation_id, { ...context, worker: this.#twin });
      }
    } catch (error) {
      const known = error instanceof CadProblem || error instanceof ScriptProblem || error instanceof BadQuestion;
      const problem = known ? said(error) : `openform could not finish this check: ${said(error)}`;
      return { problem, not_checked: ["Nothing was checked, because the check did not end."] };
    }
  }

  /**
   * A script can change the Python that runs it. So an agent's scripts get one of their
   * own, never the user's, and it ends with the question.
   */
  async #boxed<Box extends { end: () => void }>(make: () => Box, check: (box: Box) => Promise<Reply>): Promise<Reply> {
    const box = make();
    try {
      return await check(box);
    } finally {
      box.end();
    }
  }

  /** The wiring as it would be with what a script adds, and what that is. */
  async #circuit(code: string, box: Circuits, { project, stop }: Context): Promise<Reply> {
    const found = await readScript(code, project, today(), () => crypto.randomUUID(), stop, box);
    const [after, kept] = [true, false].map((takeAway) => withIt(project, found, takeAway)) as [Project, Project];
    const nameOf = ({ instance_id, pin_id }: PinAt) => {
      const piece = after.instances.find((i) => i.id === instance_id);
      const pin = after.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
      return `${piece?.name} ${pin?.label}`;
    };
    const names = (wires: Wire[]) => {
      const all = within(
        wires.map(({ from, to }) => `${nameOf(from)} to ${nameOf(to)}`),
        MOST / 10,
      );
      return all.left ? [...all.kept, `${all.left} more were left out here.`] : all.kept;
    };
    const reply = wiring(after);
    if ("problem" in reply) return reply;
    return {
      answer: {
        would_change: {
          new_pieces: within(
            found.instances.map((i) => ({ name: i.name, part: found.parts.find((p) => p.id === i.part_id)?.name })),
            MOST / 10,
          ).kept,
          new_wires: names(found.wires),
          // The user decides about these.
          wires_that_the_script_does_not_have: names(found.others),
          ...(found.others.length && {
            problems_if_those_stay: within(
              checkWires(kept).problems.map((p) => p.text),
              MOST / 10,
            ).kept,
          }),
          notes: found.notes,
        },
        with_the_script: reply.answer,
      },
      not_checked: [
        ...reply.not_checked,
        "Nothing was saved. The script was only tried, and the user decides in the Wiring tab whether to use it.",
      ],
    };
  }

  /** Builds parts from code that share one limit of time. Gives back how much of it is left, too. */
  #timed(scripts: Scripts, stop: AbortSignal) {
    const start = performance.now();
    const left = () => Math.max(1, CODE_S - (performance.now() - start) / 1000);
    const builders = { cad: this.#client, scripts };
    return { left, build: (code: PartCode) => build(builders, code, today(), left(), stop, SLOW) };
  }

  async #shape(code: PartCode, box: Scripts, stop: AbortSignal): Promise<Reply> {
    const run = this.#timed(box, stop);
    const built = await run.build(code);
    const made = await this.#client.run({ job: "make", bytes: built.step, date: today() }, run.left(), stop, SLOW);
    const { min, max } = boxOf(made);
    const { volume, centre } = made.geometry;
    const contact = contactDoubt(made.contact);
    // Without a picture the rest of the answer still holds.
    let drawn: { pictures?: string[]; why?: string } = {};
    if (this.#draw) {
      try {
        drawn = { pictures: [await this.#draw(made.view, stop)] };
      } catch (error) {
        stop.throwIfAborted();
        drawn = { why: `What it looks like, as no picture was made: ${said(error)}` };
      }
    }
    return {
      ...(drawn.pictures && { pictures: drawn.pictures }),
      answer: {
        makes_a_shape: true,
        size_mm: min.map((from, i) => round((max[i] as number) - from)),
        // Where it stands around its own zero point, which is what a piece's place moves.
        box_mm: { min: min.map(round), max: max.map(round) },
        volume_mm3: volume.state === "known" ? round(volume.number) : volume,
        centre_mm: centre.state === "known" ? centre.at_mm.map(round) : centre,
        bodies: built.opened.bodies.map(({ name, size_mm, faults }) => ({
          ...(name && { name }),
          size_mm: size_mm?.map(round) ?? null,
          ...(faults.length && { faults }),
        })),
        sizes: built.sizes,
        notes: [...made.notes, ...(contact ? [contact] : [])],
      },
      not_checked: [...(drawn.why ? [drawn.why] : []), ...NOT_CHECKED.shape],
    };
  }

  async #fit(
    shapes: ({ part_id: string } & PartCode)[],
    box: Scripts,
    { project, read, stop }: Context,
  ): Promise<Reply> {
    const partOf = (id: string) => project.parts.find((p) => p.id === id);
    for (const { part_id } of shapes) {
      if (!partOf(part_id)) throw new BadQuestion(`The project has no part with the id "${part_id}".`);
      if (!project.instances.some((i) => i.part_id === part_id))
        throw new BadQuestion(
          `No piece of the product is made from the part "${part_id}", so its fit cannot be checked.`,
        );
    }
    const tried = new Map(shapes.map((shape) => [shape.part_id, shape]));
    const { pieces, not_checked } = toCompare(
      project,
      (id) => tried.has(id) || exactOf(project, id) !== undefined,
      (id) => filesOf(project, id).made !== undefined,
    );
    const run = this.#timed(box, stop);
    const ids = [...new Set(pieces.map((p) => p.part_id))];
    const parts = [];
    for (const id of ids) {
      const shape = tried.get(id);
      if (shape) {
        try {
          parts.push({ bytes: (await run.build(shape)).step });
        } catch (error) {
          throw new CadProblem("refused", `The code for the part "${id}": ${said(error)}`);
        }
      } else parts.push(await saved(project, id, read));
    }
    stop.throwIfAborted();
    const placed = pieces.map(({ part_id, ...piece }) => ({ ...piece, part: ids.indexOf(part_id) }));
    const found = await this.#client.run({ job: "fit", parts, pieces: placed }, FIT_S, stop);
    const report = { format: 1 as const, ...found, not_checked: [...not_checked, ...found.not_checked] };
    const nameOf = (id: string) => project.instances.find((i) => i.id === id)?.name ?? id;
    const { kept, left } = within(
      inOrder(found.pairs).map((pair) => ({
        pieces: pair.pieces,
        names: pair.pieces.map(nameOf),
        fit: pair.fit,
        text: pairText(pair),
      })),
      MOST,
    );
    return {
      answer: { summary: summary(report), pairs: kept, ...(left && { pairs_left_out: left }) },
      not_checked: [
        ...openPoints(leftOpen(project, report)),
        ...NOT_CHECKED.fit,
        ...(tried.size
          ? [
              "The code that you gave was only tried. To put it in the model, hand over a design block with the part's exact name and this code as its shape.",
            ]
          : []),
        'Code of a part that was changed in its file, and that openform has not made into a shape yet. Give it in "shapes" to try it.',
      ],
    };
  }
}

function wiring(project: Project): Reply {
  const { problems: mistakes, limits } = checkWires(project);
  const problems = [...looseEnds(project), ...mistakes];
  const nets = within(
    netsOf(project).map((net) => ({
      name: net.name,
      pins: net.pins.filter((p) => !p.inside).map((p) => `${p.piece.name} ${p.pin.label}`),
    })),
    MOST / 2,
  );
  const found = within(problems, MOST / 2);
  return {
    answer: {
      // Never that it is right: only what was found.
      summary: problems.length
        ? `${problems.length} ${problems.length === 1 ? "problem" : "problems"} found.`
        : project.wires.length
          ? "No mistakes found in what was checked."
          : "There are no wires yet, so there is nothing to check.",
      problems: found.kept,
      ...(found.left && { problems_left_out: found.left }),
      joined: nets.kept,
      nothing_wired_to: notWired(project).map((i) => i.name),
      ...(nets.left && { joined_left_out: nets.left }),
    },
    not_checked: [...limits, ...NOT_CHECKED.wiring],
  };
}

/** openform never opens a project with such a wire, but an agent can ask before that. */
function looseEnds({ wires, instances, parts }: Project) {
  return wires.flatMap((wire) =>
    [wire.from, wire.to].flatMap(({ instance_id, pin_id }) => {
      const piece = instances.find((i) => i.id === instance_id);
      if (parts.find((p) => p.id === piece?.part_id)?.pins.some((p) => p.id === pin_id)) return [];
      const what = piece ? `the pin "${pin_id}" of "${instance_id}"` : `the piece "${instance_id}"`;
      return [{ kind: "no_such_pin", text: `The wire "${wire.id}" goes to ${what}, and there is none.`, pins: [] }];
    }),
  );
}

/** The exact shape of a part, as the project has it. */
async function saved(project: Project, partId: string, read: Context["read"]) {
  const exact = exactOf(project, partId);
  if (!exact) throw new Error(`the exact shape of the part "${partId}" is not in the project.`);
  const ref = refOf(exact.artifact);
  try {
    const { unit_mm, bodies } = exact.said
      ? readSource(new TextDecoder().decode(await read(ref, exact.said.path)))
      : {};
    return {
      bytes: await read(ref, exact.cad.path),
      ...(unit_mm !== undefined && { unit_mm }),
      ...(bodies && { bodies }),
    };
  } catch (error) {
    throw new Error(`the shape of the part "${partId}" could not be read. ${said(error)}`);
  }
}

function boxOf({ view }: Made): { min: Point; max: Point } {
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  for (const [i, value] of view.positions.entries()) {
    const axis = (i % 3) as 0 | 1 | 2;
    if (value < min[axis]) min[axis] = value;
    if (value > max[axis]) max[axis] = value;
  }
  return { min, max };
}
