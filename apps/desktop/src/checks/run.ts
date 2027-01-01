// Runs the product in the simulation for an agent, on a worker of its own. It
// answers with what the Run panel shows at the end: clashes, problems, and where all came to a stop.

import type { ArtifactRef, ArtifactVersion, Project, Simulation } from "@openform/contracts";
import {
  type Closeness,
  clashes,
  type FirstRun,
  type Frame,
  firstRun,
  type Reading,
  type Shapes,
  TwinClient,
  USB_WARNING,
  type UsbNow,
  type WorkerLike,
} from "@openform/twin";
import { refOf } from "../cad/files";
import { visible } from "../sessions/visible";
import { physical } from "../twin/physical";
import { BadQuestion } from "./question";

/** The device chooses its own name, so it may hold letters that nobody sees. */
export const typedOver = (usb: UsbNow) => ({
  warning: USB_WARNING,
  ...usb,
  ...(usb.name !== undefined && { name: visible(usb.name) }),
});

type Read = (result: ArtifactRef, path: string) => Promise<Uint8Array>;
/** A version of a result, also one that is not the newest. */
export type VersionOf = (result: ArtifactRef) => Promise<ArtifactVersion | undefined>;

/** Real seconds. A run that needs longer is ended, and its answer is for the part that it did. */
const RUN_S = 120;
/** As fast as this computer can. */
const SPEED = 1000;
const TALK_SPEED = 10;
/** Letters of what the board printed. The end says most. */
const MOST_SERIAL = 4_000;
const MOST_PROBLEMS = 100;
const SOLIDS = ".solids.json";

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const round = (n: number) => Number(n.toFixed(3)) + 0;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** A run waits while nobody can see its page, and an agent waits for its answer. */
const SEEN = { hidden: false, addEventListener() {}, removeEventListener() {} };

/** Which run it is: the one that was asked for, the first of the project, or the first run that openform would set up. */
function chosen({ simulations }: Project, id: string | undefined, plan: FirstRun): Simulation | undefined {
  if (id === undefined) return simulations[0] ?? (plan.ready ? plan.simulation : undefined);
  const found = simulations.find((s) => s.id === id);
  if (found) return found;
  const all = simulations.map((s) => `"${s.id}"`).join(", ");
  throw new BadQuestion(
    `The project has no simulation with the id "${id}". ${all ? `It has ${all}.` : "It has none yet. Leave the id out, and openform sets up a first run."}`,
  );
}

async function firmwareOf({ boards }: Simulation, read: Read, versionOf: VersionOf) {
  const all = boards.map(async ({ instance_id, firmware }) => {
    const name = `The firmware "${firmware.artifact_id}", version ${firmware.version},`;
    const version = await versionOf(firmware).catch((error) => {
      throw new BadQuestion(`${name} could not be read. ${said(error)}`);
    });
    const file = version?.files.find((f) => /\.(hex|bin)$/.test(f.path));
    if (!file) throw new BadQuestion(`${name} has no built file. The sketch has to be built first.`);
    try {
      const bytes = await read(firmware, file.path);
      return [instance_id, file.path.endsWith(".bin") ? bytes : text(bytes)] as const;
    } catch (error) {
      throw new BadQuestion(`${name} could not be read. ${said(error)}`);
    }
  });
  return Object.fromEntries(await Promise.all(all));
}

/** The solids that touch, by part, and why a part has none. */
async function solidsOf(project: Project, read: Read) {
  const [shapes, closeness, without]: [Shapes, Record<string, Closeness>, string[]] = [{}, {}, []];
  const used = new Set(project.instances.map((i) => i.part_id));
  for (const { id, name } of project.parts.filter((p) => used.has(p.id))) {
    const files = project.artifacts.flatMap((a) => {
      if (a.kind !== "shape" || a.about?.record !== "part" || a.about.id !== id) return [];
      const file = a.latest.files.find((f) => f.path.endsWith(SOLIDS));
      return file ? [{ ref: refOf(a), path: file.path }] : [];
    });
    const [file] = files;
    if (!file || files.length > 1) {
      if (file) without.push(`What ${name} touches, because it has more than one shape.`);
      continue;
    }
    try {
      const { solids, past_mm, mesh_mm } = JSON.parse(text(await read(file.ref, file.path)));
      if (!Array.isArray(solids)) throw new Error("It has no solids.");
      shapes[id] = solids;
      if (typeof past_mm === "number" && typeof mesh_mm === "number") closeness[id] = { past_mm, mesh_mm };
    } catch (error) {
      without.push(`What ${name} touches, because its shape could not be read. ${said(error)}`);
    }
  }
  return { shapes, closeness, without };
}

/**
 * One step of a talk with the board: send this text to it, then wait until it
 * prints this. Either may be left out.
 */
export type Talk = { send?: string; expect?: string };
export type Talked = Talk & { ok: boolean };

/** Takes the steps in turn as far as the board's words allow. */
export function talker(steps: Talk[], send: (text: string) => void) {
  const results: Talked[] = steps.map((step) => ({ ...step, ok: false }));
  let at = 0;
  let sent = false;
  /** Where the board's words that count for the next step begin, over all it printed. */
  let from = 0;
  return {
    results,
    hear({ text, dropped }: Frame["serial"]) {
      for (let step = steps[at]; step; step = steps[at]) {
        if (step.send !== undefined && !sent) {
          sent = true;
          from = dropped + text.length;
          send(step.send);
        }
        if (step.expect !== undefined) {
          const found = text.indexOf(step.expect, Math.max(0, from - dropped));
          if (found < 0) return;
          from = dropped + found + step.expect.length;
        }
        (results[at] as Talked).ok = true;
        at += 1;
        sent = false;
      }
    },
  };
}

/** Runs it to its end, or as far as it comes in the time. */
function runToEnd(
  worker: WorkerLike,
  setup: Parameters<TwinClient["open"]>[0],
  stop: AbortSignal,
  talk?: ReturnType<typeof talker>,
  speed = SPEED,
): Promise<Frame> {
  return new Promise((done, failed) => {
    let last: Frame | undefined;
    const end = (act: () => void) => {
      clearTimeout(timer);
      stop.removeEventListener("abort", stopped);
      client.close();
      act();
    };
    const client = new TwinClient(
      worker,
      {
        frame(frame, { running }) {
          last = frame;
          talk?.hear(frame.serial);
          if (!running && frame.seconds >= setup.simulation.seconds) end(() => done(frame));
        },
        failed: (message) => end(() => failed(new BadQuestion(message))),
      },
      SEEN,
    );
    const stopped = () => end(() => failed(new BadQuestion("The run was stopped.")));
    const timer = setTimeout(
      () => end(() => (last ? done(last) : failed(new BadQuestion("The run did not start in time. Try it again.")))),
      RUN_S * 1000,
    );
    stop.addEventListener("abort", stopped);
    client.open(setup);
    client.run(speed);
  });
}

/** The colours that most of a screen has. A reader of words gets more from these than from the dots. */
function mostly({ rgba }: Extract<Reading, { kind: "colours" }>) {
  const counts = new Map<string, number>();
  for (let at = 0; at < rgba.length; at += 4) {
    const colour = `#${[0, 1, 2].map((i) => (rgba[at + i] ?? 0).toString(16).padStart(2, "0")).join("")}`;
    counts.set(colour, (counts.get(colour) ?? 0) + 1);
  }
  return [...counts]
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6)
    .map(([colour, dots]) => ({ colour, percent: round((400 * dots) / rgba.length) }));
}

/** Without the dots of a screen, which say little to a reader of words and take thousands of numbers. */
function reading(name: string, now: Reading) {
  const { kind, ...rest } = now;
  const plain = Object.entries(rest).filter(([key]) => !["bits", "rgba", "drawn"].includes(key));
  return {
    piece: name,
    kind,
    ...Object.fromEntries(plain.map(([key, value]) => [key, typeof value === "number" ? round(value) : value])),
    ...(now.kind === "colours" && now.on && { mostly: mostly(now) }),
  };
}

export async function run(
  project: Project,
  id: string | undefined,
  {
    read,
    versionOf,
    worker,
    stop,
    talk,
    keeping,
  }: {
    read: Read;
    versionOf: VersionOf;
    worker: () => WorkerLike;
    stop: AbortSignal;
    talk?: Talk[];
    /** Only where the run can be saved as the user's own would be. */
    keeping?: (simulation: Simulation) => Promise<((frame: Frame) => Promise<string | undefined>) | undefined>;
  },
): Promise<{ answer: object; not_checked: string[] }> {
  const plan = firstRun(project);
  const simulation = chosen(project, id, plan);
  if (!simulation) {
    const missing = plan.ready ? [] : plan.missing.map(({ text, todo }) => ({ text, what_to_do: todo }));
    return {
      answer: { can_run: false, summary: "It cannot run yet. All that is missing is in the list.", missing },
      not_checked: ["How the product behaves, because nothing ran."],
    };
  }
  const own = project.simulations.includes(simulation);
  const checks = simulation.checks?.length ?? 0;
  // Before anything is read, so that a change meanwhile shows. A talk is not the saved run.
  const keep = checks && !talk ? await keeping?.(simulation) : undefined;
  const [firmware, { shapes, closeness, without }] = await Promise.all([
    firmwareOf(simulation, read, versionOf),
    solidsOf(project, read),
  ]);
  stop.throwIfAborted();
  const board = simulation.boards[0]?.instance_id;
  if (talk && !board) throw new BadQuestion("This run has no board to talk with.");
  // What is sent goes to the worker as the run goes, so it goes slowly enough to answer in time.
  let tell = (_text: string) => {};
  const talking = talk && talker(talk, (text) => tell(text));
  const running = () => {
    const made = worker();
    tell = (text) => made.postMessage({ say: "give", input: { input: "serial", instance_id: board as string, text } });
    return made;
  };
  const frame = await runToEnd(
    running(),
    { project, simulation, firmware, shapes, closeness, ...physical(project) },
    stop,
    talking,
    talk ? TALK_SPEED : SPEED,
  );
  const name = (id: string) => project.instances.find((i) => i.id === id)?.name ?? id;
  const found = clashes(project, frame);
  const early = frame.seconds < simulation.seconds;
  // A run that was cut short did not get to all of its checks.
  const unsaved = keep && !early ? await keep(frame) : "";
  const kept = unsaved === undefined;
  const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : what === "clash" ? "es" : "s"}`;
  return {
    answer: {
      // Never without this word, because an agent passes the answer on.
      simulated: true,
      can_run: true,
      summary: `In the simulation: ${counted(found.length, "clash")} and ${counted(frame.problems.length, "problem")} in ${round(frame.seconds)} s.`,
      ...(early && {
        ended_early: `It took more than ${RUN_S} s, so it ended at ${round(frame.seconds)} of ${simulation.seconds} s.`,
      }),
      run: { id: simulation.id, name: simulation.name, seconds: simulation.seconds },
      ...(!own && {
        // It is not in the project. The user gets the same one with one press.
        record: simulation,
        what_it_does: plan.ready ? plan.does : [],
      }),
      clashes: found.map((c) => ({
        pieces: c.pieces,
        text: c.text,
        more: c.more,
        ...(c.unsure && { unsure: c.unsure }),
      })),
      ...(frame.problems.length > MOST_PROBLEMS && { problems_left_out: frame.problems.length - MOST_PROBLEMS }),
      problems: frame.problems.slice(0, MOST_PROBLEMS).map(({ kind, text, first_seconds, times, now }) => ({
        kind,
        text,
        first_seconds: round(first_seconds),
        times,
        at_the_end: now,
      })),
      joints_at_the_end: Object.entries(frame.joints).map(([id, { position }]) => ({
        joint: project.joints.find((j) => j.id === id)?.name ?? id,
        position: round(position),
      })),
      parts_at_the_end: Object.entries(frame.readings).map(([id, now]) => reading(name(id), now)),
      ...(frame.usb && { typed_over_usb: typedOver(frame.usb) }),
      ...(frame.checks && { requirement_checks: frame.checks, requirement_checks_saved: kept }),
      printed: frame.serial.text.slice(-MOST_SERIAL),
      ...(talking && { talk_passed: talking.results.every((r) => r.ok), talk: talking.results }),
    },
    not_checked: [
      "The real product. This is a simulation, and nothing was measured.",
      ...(!own && plan.ready ? plan.without : []),
      ...(checks && !kept
        ? [
            `The requirements' checks. This run was not saved, so they stay as they were.${talk ? ' Run it without "talk".' : ""}${unsaved ? ` ${unsaved}` : ""}`,
          ]
        : []),
      ...without,
      ...frame.contact_unsure.map(
        (id) => `What ${name(id)} touches, because its shape or place is not known well enough.`,
      ),
      ...frame.limits,
      ...(frame.estimates.length ? [`These figures are only estimates: ${frame.estimates.join(", ")}.`] : []),
    ],
  };
}
