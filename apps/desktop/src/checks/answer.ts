// Answers an agent's question with openform's own checks, those that the tabs use. It writes nothing to the
// project, and says with every answer what it did not look at.

import { CadClient, CadProblem, type CadWorker, type Fit, type Made } from "@openform/cad";
import type { ArtifactRef, JointId, PinAt, Project, ProjectRecord, Wire } from "@openform/contracts";
import { ScriptProblem } from "@openform/script";
import { boxAt, checkWires, comeApart, posesAt, putAt, redrawn, type Vector, type WorkerLike } from "@openform/twin";
import { build, newScripts, type Scripts } from "../cad/build";
import { type FromCode, filesOf, type Mesh, type Point, readShape, readSource, refOf } from "../cad/files";
import { exactOf, inOrder, leftOpen, pairText, summary, toCompare } from "../cad/fit";
import { today } from "../cad/store";
import { ends, hitText, swing } from "../cad/swing";
import { contactDoubt } from "../cad/words";
import { planned } from "../guide/apply";
import { read } from "../guide/blocks";
import { againstSketch, formsOf } from "../guide/forms";
import { stillMissing } from "../guide/gaps";
import { briefRecords } from "../guide/take";
import { withThere } from "../guide/there";
import { netsOf, notWired } from "../wiring/nets";
import { NEVER_CHECKED } from "../wiring/never";
import { type Circuits, newCircuits, read as readScript, withIt } from "../wiring/script";
import { adrift, assembled, meshReader } from "./assembled";
import { balance, type Carried } from "./balance";
import type { Cut } from "./picture";
import type { picture } from "./picture-client";
import { LIMITS, printable } from "./printable";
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
  /** Saves a shape in the open project. Missing where nothing can be saved, with `why_not` as the reason. */
  keep?: (shape: Keeping) => Promise<Kept>;
  /** Writes records of the open project, as `keep` does for shapes. */
  write?: (records: ProjectRecord[]) => Promise<void>;
  why_not?: string;
  /** Compiles the sketch of the open project. Missing where it cannot be. */
  build?: () => Promise<Reply>;
  /** What the user's project holds that no longer says anything. Missing where it is not known. */
  late?: () => Promise<string[]>;
}

/** A shape that was built, to be saved as a part's. */
export interface Keeping {
  part_id?: string;
  name?: string;
  code: PartCode;
  made: Made;
  built: FromCode;
  /** Where the pieces stand, with z up, one for each. */
  at?: Point[];
  /** The agent's turn. Once it is stopped, nothing is written any more. */
  stop: AbortSignal;
}

export interface Kept {
  part_id: string;
  part: string;
  pieces: string[];
  /** Set when sizes that the user had changed are not in the new shape. */
  sizes_dropped?: string;
  /** Pieces that no longer reach what holds them. */
  joints_come_apart?: { piece: string; joined_to: string; gap_mm: number }[];
  /** The project as it is with the shape saved. It is for the check of the joints, and is not told. */
  after?: Project;
}

/** Text from the project is in both as data. `not_checked` belongs to the answer, and is passed on with it. */
export type Reply = ({ answer: object } | { problem: string }) & {
  not_checked: string[];
  /** PNG files in base64, which the tool gives to the agent as pictures. */
  pictures?: string[];
};

const sketchesOf = (project: Project) => (project.dossier?.concepts ?? []).map((c) => c.sketch);
const UNMARKED =
  "Whether the shapes are those of the concept sketch: no sketch names its forms, so openform could not check that.";

/** For all the code of one question, as for one change in the app. */
const CODE_S = 180;
const SLOW = `This took longer than ${CODE_S / 60} minutes, so it was stopped. The code may never end, or its part may be too large or have too much detail.`;
const FIT_S = 180;
/** An answer is read by a model, so it stays short: this many letters, and never cut in the middle. */
const MOST = 50_000;

const NOT_CHECKED: Record<"wiring" | "shape" | "fit" | "look" | "verify", readonly string[]> = {
  wiring: NEVER_CHECKED,
  shape: [
    "Whether it can be printed or cut, and whether it is strong enough.",
    "Whether it fits the other pieces. The check of the fit says that.",
    'Nothing was saved. To put it in the model, use the tool "save_shape".',
  ],
  look: [
    'Whether two pieces overlap or really touch. The tool "fit" says that. Here only the boxes around the pieces are compared.',
    "Whether it looks as the user imagines it. Compare the picture with what they asked for.",
  ],
  fit: ["Whether the pieces can be put together, and in which order."],
  verify: [
    'Whether it is strong enough. Tipping and joint loads are at rest, at a few poses, with only the weight given in "carries" and nothing that moves fast.',
    `Walls were measured at points on the surface, so a small thin spot can be missed. A part was taken as it is drawn, with z up, on a bed of ${LIMITS.bed_mm} mm each way.`,
  ],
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
          return await this.#boxed(this.#scripts, (box) => this.#shape(question, question.cut, box, context.stop));
        case "save_shape":
          return await this.#boxed(this.#scripts, (box) => this.#save(question, box, context));
        case "brief":
          return await writeBrief(question.brief, context);
        case "design":
          return await this.#boxed(this.#scripts, (box) => this.#design(question.design, box, context));
        case "move":
          return await move(question, context);
        case "look":
          return await this.#look(question.cut, question.joints, context);
        case "fit":
          return await this.#boxed(this.#scripts, (box) => this.#fit(question.shapes ?? [], box, context));
        case "build":
          return context.build
            ? await context.build()
            : { problem: context.why_not ?? "openform cannot build here.", not_checked: ["Nothing was built."] };
        case "verify": {
          const reply = await this.#boxed(this.#scripts, (box) => this.#verify(box, context, question.carries));
          const late = await context.late?.();
          if (late?.length && "answer" in reply) Object.assign(reply.answer as object, { out_of_date: late });
          return reply;
        }
        case "run":
          return await run(context.project, question.simulation_id, {
            ...context,
            worker: this.#twin,
            ...(question.talk && { talk: question.talk }),
          });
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

  /** A picture for the agent, or why there is none. Without one the rest of an answer still holds. */
  async #picture(view: Parameters<typeof picture>[0], stop: AbortSignal) {
    if (!this.#draw) return {};
    try {
      return { pictures: [await this.#draw(view, stop)] };
    } catch (error) {
      stop.throwIfAborted();
      return { why: `What it looks like, as no picture was made: ${said(error)}` };
    }
  }

  async #make(code: PartCode, box: Scripts, stop: AbortSignal) {
    const run = this.#timed(box, stop);
    const built = await run.build(code);
    const made = await this.#client.run({ job: "make", bytes: built.step, date: today() }, run.left(), stop, SLOW);
    return { built, made };
  }

  async #shape(
    code: PartCode,
    cut: Cut | undefined,
    box: Scripts,
    stop: AbortSignal,
    before = this.#make(code, box, stop),
  ): Promise<Reply> {
    const { built, made } = await before;
    const { min, max } = boxOf(made);
    const { volume, centre } = made.geometry;
    const contact = contactDoubt(made.contact);
    const drawn = await this.#picture({ ...made.view, cut }, stop);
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
        ...(built.opened.bodies.length > 1 && {
          // Most parts are one piece of material. Two is a neck that does not reach its shade.
          warning: `The code makes ${built.opened.bodies.length} separate bodies. A part that is one piece of material has to be one body: join them so that they overlap.`,
        }),
        sizes: built.sizes,
        notes: [...made.notes, ...(contact ? [contact] : [])],
      },
      not_checked: [...(drawn.why ? [drawn.why] : []), ...NOT_CHECKED.shape],
    };
  }

  async #save(
    { part_id, name, at, cut, code, language, sizes }: Extract<Question, { check: "save_shape" }>,
    box: Scripts,
    context: Context,
  ): Promise<Reply> {
    const { keep, why_not, stop } = context;
    if (!keep) return { problem: why_not ?? "openform cannot save here.", not_checked: ["Nothing was saved."] };
    const asked: PartCode = { code, language, ...(sizes && { sizes }) };
    const before = this.#make(asked, box, stop);
    const { built, made } = await before;
    const reply = await this.#shape(asked, cut, box, stop, before);
    // As `keep` does it: a part named by its id keeps its own name.
    const called = (context.project.parts.find((p) => p.id === part_id)?.name ?? name ?? "").toLowerCase();
    const others = new Set(context.project.parts.map((p) => p.name.toLowerCase()).filter((n) => n !== called));
    // Only this part is held to it now: forms of parts that are still to come are not missing yet.
    const sketches = sketchesOf(context.project).map((svg) =>
      formsOf(svg)
        .filter((f) => f.part.toLowerCase() === called)
        .map((f) => `<g data-form="${f.form}" data-part="${f.part}"/>`)
        .join(""),
    );
    const sketch = againstSketch(sketches, new Map([[called, built.step]]), others);
    if (sketch.wrong.length)
      return {
        problem: `Not saved, as it does not match the sketch: ${sketch.wrong.join("; ")}.`,
        not_checked: ["Nothing was saved."],
      };
    // A stopped turn saves nothing any more.
    stop.throwIfAborted();
    const { after, ...kept } = await keep({
      ...(part_id !== undefined && { part_id }),
      ...(name !== undefined && { name }),
      ...(at && { at }),
      code: asked,
      made,
      built,
      stop,
    });
    if ("problem" in reply) return reply;
    // Every joint is moved through its way with the new shape, so that a clash is heard of at once.
    let joints: object | undefined;
    if (after && ends(after).length) {
      const swept = await this.#fit([{ part_id: kept.part_id, ...asked }], box, { ...context, project: after });
      if ("answer" in swept) joints = (swept.answer as { joints?: object }).joints;
    }
    const blocked = Array.isArray(joints) && joints.some((j: { in_the_way?: unknown }) => j.in_the_way);
    return {
      ...reply,
      answer: {
        saved: kept,
        ...(blocked && {
          not_ready: 'A joint runs into something. Repair the shapes until "joints" has nothing in the way.',
        }),
        ...(joints && { joints }),
        ...(!built.sizes.length && {
          no_sizes:
            'The code names no sizes, so the user cannot change a dimension. Add them as the skill "shapes" says.',
        }),
        ...reply.answer,
      },
      not_checked: [
        ...reply.not_checked.filter((text) => !text.startsWith("Nothing was saved")),
        'It is saved. Look at the whole product with "look", and check that it stands clear with "fit". The user can take it out with "Undo these changes" under your answer.',
      ],
    };
  }

  /**
   * A design, checked and added in one call, so that what is wrong with it is heard
   * while the agent is still at work. Nothing is written unless all of it can be.
   */
  async #design(raw: Record<string, unknown>, box: Scripts, context: Context): Promise<Reply> {
    const { project, write, keep, why_not, stop } = context;
    const nothing = (problem: string) => ({ problem, not_checked: ["Nothing was added."] });
    if (!write || !keep) return nothing(why_not ?? "openform cannot save here.");
    const block = read(JSON.stringify({ kind: "design", ...withThere(raw, project) }));
    if ("wrong" in block) return nothing(`${block.wrong}. Repair it and call "design" again.`);
    if (block.kind !== "design") return nothing('"kind" has to be "design".');
    // A bought or wired part that openform does not know is looked up before it is made.
    const has = new Set(project.parts.map((p) => p.name.toLowerCase()));
    const unread = block.parts.filter(
      (p) => !p.known && !p.source && (p.bought || p.pins.length) && !has.has(p.name.toLowerCase()),
    );
    if (unread.length)
      return nothing(
        `Look these parts up first: ${unread.map((p) => p.name).join(", ")}. Read what each does, its pins, voltages and size from its datasheet or maker's page, and give the address as "source" on the part. If you cannot reach one, give "guess: " and why. Then call "design" again.`,
      );
    const plan = planned(block, "the agent", project, () => crypto.randomUUID());
    const made = [];
    const failed: string[] = [];
    for (const shape of plan.shapes) {
      const asked: PartCode = { code: shape.code, language: shape.language ?? "part code" };
      try {
        made.push({ shape, asked, ...(await this.#make(asked, box, stop)) });
      } catch (error) {
        failed.push(`${shape.name}: ${said(error)}`);
      }
    }
    if (failed.length) return nothing(`These shapes could not be made. ${failed.join("; ")}`);
    const solids = new Map(made.map((m) => [m.shape.name.toLowerCase(), m.built.step]));
    // A bought or wired part is drawn as the thing it is, and not as one block.
    const blocks = new Set(
      block.parts
        .filter((p) => !p.known && (p.bought || p.pins.length) && p.language !== "build123d")
        .map((p) => p.name.toLowerCase())
        .filter((name) => !has.has(name)),
    );
    const plain = made.filter((m) => blocks.has(m.shape.name.toLowerCase()) && m.built.opened.bodies.length < 2);
    if (plain.length)
      return nothing(
        `These are drawn as one plain block: ${plain.map((m) => m.shape.name).join(", ")}. Draw each so that a person knows it at a glance: its body and what it is recognised by, such as a board's chip, socket and pin header, a motor's shaft and ears or a sensor's window. Return [{ shape, name, colour }] with a solid for each. A few are enough. Then call "design" again.`,
      );
    const sketch = againstSketch(sketchesOf(project), solids, new Set(project.parts.map((p) => p.name.toLowerCase())));
    if (sketch.wrong.length)
      return nothing(
        `The shapes do not match the sketch: ${sketch.wrong.join("; ")}. Repair them and call "design" again.`,
      );
    stop.throwIfAborted();
    if (plan.records.length) await write(plan.records);
    for (const { shape, asked, built, made: shaped } of made) {
      await keep({ part_id: shape.partId, code: asked, made: shaped, built, stop });
    }
    // Not what is there already and drawn, such as a part that a joint only names.
    const gaps = stillMissing(block, project);
    const not_drawn = [...gaps.noShape, ...gaps.noPlace];
    const count = (record: string) =>
      plan.records.filter((r) => r.record === record).length - plan.before.filter((r) => r.record === record).length;
    return {
      answer: {
        added: { parts: count("part"), pieces: count("instance"), wires: count("wire"), joints: count("joint") },
        changed: plan.before.length,
        shapes_saved: made.length,
        ...(not_drawn.length && { not_drawn }),
      },
      not_checked: [
        'It is saved. Look at it with "look", and check that it holds and stands clear with "verify".',
        ...(sketch.marked ? [] : [UNMARKED]),
      ],
    };
  }

  async #look(
    cut: Cut | undefined,
    joints: Record<string, number> | undefined,
    { project: drawnAs, read, stop }: Context,
  ): Promise<Reply> {
    const project = joints ? posed(drawnAs, joints) : drawnAs;
    const all = await assembled(project, read, stop);
    if (!all.pieces.length) {
      return {
        answer: {
          summary: "No piece has both a shape and a place, so there is nothing to see.",
          not_drawn: all.not_drawn,
        },
        not_checked: NOT_CHECKED.look.slice(),
      };
    }
    const { positions, triangles, marks, legend } = all;
    const drawn = await this.#picture({ positions, triangles, marks, legend, cut }, stop);
    const pieces = within(
      all.pieces.map(({ name, box_mm }) => ({ name, box_mm })),
      MOST / 2,
    );
    const size = [0, 1, 2].map((n) =>
      round(
        Math.max(...all.pieces.map((p) => p.box_mm.max[n] as number)) -
          Math.min(...all.pieces.map((p) => p.box_mm.min[n] as number)),
      ),
    );
    const floating = adrift(all.pieces, new Set(project.instances.filter((i) => i.held).map((i) => i.id)));
    // Its boxes have z up, and comeApart only measures between them.
    const broken = comeApart(project, (piece) => all.pieces.find((p) => p.id === piece.id)?.box_mm);
    return {
      ...(drawn.pictures && { pictures: drawn.pictures }),
      answer: {
        size_mm: size,
        pieces: pieces.kept,
        ...(pieces.left && { pieces_left_out: pieces.left }),
        ...(floating.length && { float_in_the_air: within(floating, MOST / 10).kept }),
        ...(broken.length && { joints_come_apart: within(broken, MOST / 10).kept }),
        ...(all.not_drawn.length && { not_drawn: within(all.not_drawn, MOST / 10).kept }),
      },
      not_checked: [...(drawn.why ? [drawn.why] : []), ...NOT_CHECKED.look],
    };
  }

  /** How far each joint gets before pieces go into each other, with what was tried in the check. */
  async #moving(
    project: Project,
    read: Context["read"],
    tried: ReadonlyMap<string, unknown>,
    built: { bytes: Uint8Array }[],
    ids: string[],
    stop: AbortSignal,
  ) {
    if (!ends(project).length) return {};
    const meshOf = meshReader(project, read);
    const meshes: Record<string, Mesh> = {};
    for (const part of project.parts) {
      const at = ids.indexOf(part.id);
      // The shape of code that is only tried has no saved triangles yet.
      const mesh =
        tried.has(part.id) && at >= 0
          ? await this.#client
              .run({ job: "make", bytes: (built[at] as { bytes: Uint8Array }).bytes, date: today() }, FIT_S, stop, SLOW)
              .then((made): Mesh => made.view)
          : await meshOf(part.id);
      if (mesh) meshes[part.id] = mesh;
    }
    const { ranges, open } = await swing(this.#client, project, meshes, [], { corners: true, stop });
    return {
      ...(open.length && {
        not_checked_in_motion: open.map(
          (id) =>
            `${project.instances.find((i) => i.id === id)?.name}: its shape does not close, so "free" says nothing about it.`,
        ),
      }),
      joints: ranges.map((range) => ({
        name: range.joint.name,
        meant_to_go: [range.lowest, range.highest],
        free: range.free.map((n) => Math.round(n)),
        unit: range.turns ? "degrees" : "mm",
        ...(range.hits.length && {
          in_the_way: [
            ...new Set(
              range.hits.map((hit) => `${hitText(project, range, hit)}, with the other joints ${hit.others}.`),
            ),
          ],
        }),
      })),
    };
  }

  /** Everything that stands between the design and a print that goes together, each with its figure. */
  async #verify(box: Scripts, context: Context, carries?: Carried[]): Promise<Reply> {
    const { project, read, stop } = context;
    let found: Pick<Fit, "pairs" | "not_checked"> = { pairs: [], not_checked: [] };
    const fitted = await this.#fit([], box, context, (report) => {
      found = report;
    });
    if (!("answer" in fitted)) return fitted;
    const { pairs } = found;
    const { joints = [], not_checked_in_motion = [] } = fitted.answer as {
      joints?: { in_the_way?: string[] }[];
      not_checked_in_motion?: string[];
    };
    const named = (ids: string[]) => ids.map((id) => project.instances.find((i) => i.id === id)?.name ?? id);
    // What could not be checked keeps it from being ready too.
    const failures: string[] = [
      ...pairs
        .filter((p) => p.fit === "overlap" || p.fit === "not_checked")
        .map((p) => `${named(p.pieces).join(" and ")}: ${pairText(p)}`),
      ...found.not_checked.map((n) => `${named([n.piece])} could not be checked. ${n.why}`),
      ...not_checked_in_motion,
      ...joints.flatMap((j) => j.in_the_way ?? []),
    ];
    const warnings: string[] = [];
    const unknown: string[] = [];
    const nameOf = (id: string) => project.instances.find((i) => i.id === id)?.name ?? id;
    const printed = project.parts.filter((p) => isPrinted(p) && filesOf(project, p.id).made);
    const meshOf = meshReader(project, read);
    for (const part of printed) {
      stop.throwIfAborted();
      const mesh = await meshOf(part.id);
      if (!mesh) continue;
      const { size, wall_mm, overhang_mm2, tall_mm } = printable(mesh);
      const made = filesOf(project, part.id).made as NonNullable<ReturnType<typeof filesOf>["made"]>;
      const { sizes } = readShape(new TextDecoder().decode(await read(refOf(made.artifact), made.shape.path)));
      if (Math.max(...size) > LIMITS.bed_mm)
        failures.push(
          `${part.name} is ${size.map(Math.round).join(" × ")} mm, more than a bed of ${LIMITS.bed_mm} mm.`,
        );
      if (wall_mm < LIMITS.wall_mm - 0.01)
        failures.push(`${part.name} has a wall of ${round(wall_mm)} mm, thinner than ${LIMITS.wall_mm} mm.`);
      if (tall_mm)
        warnings.push(
          `${part.name} stands ${Math.round(tall_mm)} mm up from a wide base. Make the tall piece a part of its own, with a tab that fits a slot in the base (0.2 mm gap on each side).`,
        );
      if (overhang_mm2 > 100)
        warnings.push(
          `${part.name} has ${Math.round(overhang_mm2)} mm² that hang over, which needs supports as drawn.`,
        );
      if (sizes && !sizes.length)
        failures.push(`${part.name} has no sizes in its code, so nothing of it can be changed.`);
    }

    const reached = new Set(project.instances.filter((i) => i.held).map((i) => i.id));
    for (let grew = true; grew; ) {
      grew = false;
      for (const { parent, child } of project.joints)
        if (reached.has(parent) && !reached.has(child)) grew = !!reached.add(child);
    }
    failures.push(
      ...project.instances
        .filter((i) => !reached.has(i.id))
        .map((i) => `Nothing holds ${i.name}: no chain of joints ties it to a piece that stays put.`),
    );
    const partAt = (id: string) =>
      project.parts.find((p) => p.id === project.instances.find((i) => i.id === id)?.part_id);
    const isHardware = (id: string) => partAt(id)?.settings.hardware !== undefined;
    /** The box around a piece where it is drawn. */
    const around = async (id: string) => {
      const place = project.instances.find((i) => i.id === id)?.place;
      const mesh = partAt(id) && (await meshOf(partAt(id)?.id as string));
      if (place?.state !== "known" || !mesh) return undefined;
      const along = [0, 1, 2].map((a) => mesh.positions.filter((_, n) => n % 3 === a));
      const least = along.map((all) => all.reduce((m, n) => Math.min(m, n), Number.POSITIVE_INFINITY));
      const most = along.map((all) => all.reduce((m, n) => Math.max(m, n), Number.NEGATIVE_INFINITY));
      return boxAt({ min: least as Vector, max: most as Vector }, { at: place.at_mm, turn: place.turn });
    };
    // shortcut: by their boxes, so a screw beside both pieces passes; compare the solids if that misleads.
    const fastened = async (one: string, other: string) => {
      const boxes = await Promise.all([one, other].map(around));
      for (const { id } of project.instances.filter((i) => isHardware(i.id))) {
        const own = await around(id);
        const reaches = (box: (typeof boxes)[number]) =>
          own &&
          box &&
          [0, 1, 2].every(
            (a) =>
              (own.min[a] as number) <= (box.max[a] as number) + 0.1 &&
              (own.max[a] as number) >= (box.min[a] as number) - 0.1,
          );
        if (boxes.every(reaches)) return true;
      }
      return false;
    };
    const madeHere = new Set(project.instances.filter((i) => printed.some((p) => p.id === i.part_id)).map((i) => i.id));
    for (const joint of project.joints) {
      const pair = pairs.find((p) => p.pieces.includes(joint.parent) && p.pieces.includes(joint.child));
      // A pair that is not listed was too far apart to be compared.
      const gap = !pair ? "They are far apart." : pair.fit === "apart" ? pairText(pair) : undefined;
      const names = `${nameOf(joint.child)} and ${nameOf(joint.parent)}`;
      if (joint.moves.motion === "fixed") {
        if (gap) failures.push(`${names} are fixed to each other, but do not touch. ${gap}`);
        else if (![joint.parent, joint.child].some(isHardware) && !(await fastened(joint.parent, joint.child)))
          unknown.push(`What fastens ${names}: no screw, nut or insert reaches both, so a snap or glue has to.`);
      } else if (!joint.driven_by && madeHere.has(joint.parent) && madeHere.has(joint.child) && pair) {
        const mm = pair.fit === "touch" ? 0 : pair.fit === "apart" ? pair.gap_mm : undefined;
        if (mm !== undefined && mm < LIMITS.clearance_mm - 0.01)
          failures.push(
            `${joint.name}: ${names} have ${round(mm)} mm between them, and a printed joint needs ${LIMITS.clearance_mm} mm.`,
          );
      }
    }
    const meshes: Record<string, Mesh> = {};
    for (const part of project.parts) {
      const mesh = await meshOf(part.id);
      if (mesh) meshes[part.id] = mesh;
    }
    failures.push(...mechanics(project, meshes));
    const stands = balance(project, meshes, carries);
    failures.push(...stands.failures);
    warnings.push(...stands.warnings);
    unknown.push(...stands.unknown);
    const list = (all: string[]) => within(all, MOST / 4).kept;
    return {
      answer: {
        ready: !failures.length,
        failures: list(failures),
        ...(warnings.length && { warnings: list(warnings) }),
        ...(joints.length && { joints }),
        loads: list(stands.loads),
      },
      not_checked: [
        ...fitted.not_checked.filter((t) => !t.startsWith("Code of a part")),
        ...openPoints(unknown),
        ...NOT_CHECKED.verify,
      ],
    };
  }

  async #fit(
    shapes: ({ part_id: string } & PartCode)[],
    box: Scripts,
    { project, read, stop }: Context,
    /** Gets every pair and all that was left out, as the answer itself may be shortened. */
    all?: (report: Pick<Fit, "pairs" | "not_checked">) => void,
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
    const moving = await this.#moving(project, read, tried, parts, ids, stop);
    const report = { format: 1 as const, ...found, not_checked: [...not_checked, ...found.not_checked] };
    all?.(report);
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
      answer: {
        summary: summary(report),
        ...moving,
        pairs: kept,
        ...(left && { pairs_left_out: left }),
      },
      not_checked: [
        ...openPoints(leftOpen(project, report)).filter(
          // That is for the Fit tab. Here every joint was moved.
          (text) => !("joints" in moving && text.startsWith("Joints were looked at")),
        ),
        ...NOT_CHECKED.fit,
        ...(tried.size
          ? ['The code that you gave was only tried. To put it in the model, use the tool "save_shape".']
          : []),
        'Code of a part that was changed in its file, and that openform has not made into a shape yet. Give it in "shapes" to try it.',
      ],
    };
  }
}

async function move(
  question: Extract<Question, { check: "move" }>,
  { project, write, why_not, stop }: Context,
): Promise<Reply> {
  const unchanged = ["Nothing was moved."];
  if (!write) return { problem: why_not ?? "openform cannot move here.", not_checked: unchanged };
  const named = "piece" in question ? question.piece : question.joint;
  const found = ("piece" in question ? project.instances : project.joints).find(
    (x) => x.id === named || x.name === named,
  );
  if (!found)
    return { problem: `There is no ${"piece" in question ? "piece" : "joint"} "${named}".`, not_checked: unchanged };
  let records: ProjectRecord[];
  if ("piece" in question) {
    const piece = found as Project["instances"][number];
    const turn = piece.place.state === "known" ? piece.place.turn : ([0, 0, 0, 1] as [number, number, number, number]);
    records = putAt(project, piece.id, { at: question.to, turn });
  } else records = redrawn(project, found.id as JointId, question.to);
  stop.throwIfAborted();
  if (records.length) await write(records);
  return {
    answer: { moved: records.flatMap((r) => (r.record === "instance" || r.record === "joint" ? [r.value.name] : [])) },
    not_checked: ['Whether anything is now in the way. Look with "look" and check with "fit".'],
  };
}

/** The product with joints, named by name or id, moved to these positions. */
function posed(project: Project, joints: Record<string, number>): Project {
  const at = Object.entries(joints).map(([name, position]) => {
    const joint = project.joints.find((j) => j.id === name || j.name === name);
    if (!joint)
      throw new BadQuestion(
        `There is no joint "${name}". There are: ${project.joints.map((j) => j.name).join(", ") || "none"}.`,
      );
    return { joint_id: joint.id, position };
  });
  const places = posesAt(project, at);
  return {
    ...project,
    instances: project.instances.map((i) => {
      const to = places[i.id];
      return to ? { ...i, place: { state: "known" as const, at_mm: to.at_mm, turn: to.turn } } : i;
    }),
  };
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
/** What a real motor and real parts cannot do, however the records are written. */
function mechanics(project: Project, meshes: Record<string, Mesh>) {
  const piece = (id: string) => project.instances.find((i) => i.id === id);
  const boxes = (id: string) => {
    const { place, part_id } = piece(id) ?? {};
    const positions = part_id ? meshes[part_id]?.positions : undefined;
    if (place?.state !== "known" || !positions) return undefined;
    const end = (pick: (...n: number[]) => number) =>
      [0, 1, 2].map((a) => positions.reduce((m, n, at) => (at % 3 === a ? pick(m, n) : m), pick())) as Vector;
    return boxAt({ min: end(Math.min), max: end(Math.max) }, { at: place.at_mm, turn: place.turn });
  };
  const said: string[] = [];
  const held = new Set(project.instances.filter((i) => i.held).map((i) => i.id));
  const pieces = project.instances.flatMap(({ id, name }) => {
    const box = boxes(id);
    return box ? [{ id, name, part_id: "", box_mm: box }] : [];
  });
  for (const { piece: name, nearest, gap_mm } of adrift(pieces, held))
    said.push(
      `${name} floats in the air: nothing that it touches stands on anything. ${nearest} is ${gap_mm} mm away.`,
    );
  // A fixed joint that does not touch is already said from the solids.
  const moving = { ...project, joints: project.joints.filter((j) => j.moves.motion !== "fixed") };
  for (const { piece: name, joined_to, gap_mm } of comeApart(moving, (i) => boxes(i.id)))
    said.push(`${name} is joined to ${joined_to} but stands ${gap_mm} mm from it, so nothing carries it.`);
  const driven = new Map<string, string[]>();
  for (const { name, driven_by } of project.joints)
    if (driven_by) driven.set(driven_by.motor, [...(driven.get(driven_by.motor) ?? []), name]);
  for (const [motor, joints] of driven)
    if (joints.length > 1)
      said.push(
        `${piece(motor)?.name ?? motor} drives ${joints.join(" and ")}, but a motor has one shaft. Drive one joint and give the others "follows", with gears or a link that joins them.`,
      );
  return said;
}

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

/** Printed at home, and not bought: openform's known parts and what has a weight or another process are not. */
const isPrinted = ({ twin_model, mass, settings }: Project["parts"][number]) =>
  !twin_model &&
  !settings.bought &&
  (mass.from === "calculated" ? mass.process.process === "printed" : mass.mass.state !== "known");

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

/** The Brief, checked and written in one call, as a brief block in a reply would be. */
async function writeBrief(raw: Record<string, unknown>, { project, write, why_not }: Context): Promise<Reply> {
  const nothing = (problem: string) => ({ problem, not_checked: ["The Brief was not changed."] });
  if (!write) return nothing(why_not ?? "openform cannot save here.");
  const block = read(JSON.stringify({ ...raw, kind: "brief" }));
  if ("wrong" in block) return nothing(`${block.wrong}. Repair it and call "brief" again.`);
  if (block.kind !== "brief") return nothing('"kind" has to be "brief".');
  await write(briefRecords(block, "the agent", project));
  return { answer: { written: true }, not_checked: ["It is in the Brief tab."] };
}
