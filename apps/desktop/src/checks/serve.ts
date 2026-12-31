// Takes the questions of agents' tools from the core, one after another, and answers
// each with openform's checks. Without this window nobody answers, and the tool says so.
import type { CadWorker } from "@openform/cad";
import type { ArtifactRef, ArtifactVersion, Project, ProjectId, Simulation } from "@openform/contracts";
import type { WorkerLike } from "@openform/twin";
import { newScripts } from "../cad/build";
import { fromBase64 } from "../cad/files";
import { cadOf, sessionOf } from "../cad/open";
import { keepingRun } from "../results/saved-runs";
import { outOfDate } from "../results/tests";
import type { Ask } from "../session";
import { Checks, type Context, type Reply } from "./answer";
import { userIsDone } from "./first";
import { picture } from "./picture-client";

export interface Asked {
  id: string;
  project_id: string;
  /** The records as the agent has them. */
  project: Project;
  /** By the id of the result: the versions that a run names and that are no longer the newest. */
  older: [string, ArtifactVersion][];
  question: unknown;
  /** The agent works in a copy of the project, such as one of a team. */
  in_copy?: boolean;
}

/** A question of which nobody waits for the answer any more. */
export interface Stopped {
  stop: string;
}

export interface Desk {
  /** Waits a while for a question. */
  next(): Promise<Asked | Stopped | null>;
  answer(id: string, reply: Reply): Promise<unknown>;
}

/** Below the time that the tool waits, so that it hears why. */
const LONGEST_MS = 270_000;
/** After the core said nothing at once, or failed. */
const PAUSE_MS = 1000;

export async function serveQuestions(
  desk: Desk,
  ask: Ask,
  checks: Pick<Checks, "answer">,
  stop: AbortSignal = new AbortController().signal,
): Promise<void> {
  const open = new Map<string, AbortController>();
  while (!stop.aborted) {
    const since = performance.now();
    let asked: Asked | Stopped | null = null;
    try {
      asked = await desk.next();
    } catch (error) {
      reportError(error);
    }
    // Not awaited, so that a stop is heard while a check goes on. The core hands out
    // one question at a time.
    if (asked && "stop" in asked) open.get(asked.stop)?.abort();
    else if (asked) {
      const own = new AbortController();
      const { id } = asked;
      open.set(id, own);
      void respond(desk, ask, checks, asked, AbortSignal.any([stop, own.signal]))
        .catch(reportError)
        .finally(() => open.delete(id));
    } else if (!stop.aborted && performance.now() - since < PAUSE_MS)
      await new Promise((done) => setTimeout(done, PAUSE_MS));
  }
}

/** A version of a result as the agent's records have it. */
function theirs({ project, older }: Asked, { artifact_id, version }: ArtifactRef) {
  const latest = project.artifacts.find((a) => a.id === artifact_id)?.latest;
  if (!latest || version > latest.version) return undefined;
  if (version === latest.version) return latest;
  const found = older.find(([id, v]) => id === artifact_id && v.version === version)?.[1];
  if (!found) throw new Error("openform could not read that version in your files.");
  return found;
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The bytes come from the user's project and the records from the agent's copy, where the
 * same number can be another version. So a file that is not the one in the records is refused.
 */
async function bytesOf(ask: Ask, asked: Asked, result: ArtifactRef, path: string) {
  const { project_id } = asked;
  const expected = theirs(asked, result)?.files.find((f) => f.path === path)?.sha256;
  const reply = await ask({ command: "read_result", args: { project_id, result, path } });
  if (reply.result === "failed") throw new Error(`${reply.error.message} ${reply.error.next_step}`);
  if (reply.answer.answer !== "file") throw new Error("openform gave an answer that the check does not understand.");
  const { as, content } = reply.answer.value;
  const bytes = as === "base64" ? fromBase64(content) : new TextEncoder().encode(content);
  if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== expected)
    throw new Error(
      `Version ${result.version} of "${result.artifact_id}" is not the same file in your copy of the project as in the user's, so it was not checked.`,
    );
  return bytes;
}

/** The sketch as it lies in the open project, compiled, with the compiler's mistakes. */
async function compiled(ask: Ask, project_id: ProjectId, stop: AbortSignal): Promise<Reply> {
  const halt = () => void ask({ command: "stop_build" }).catch(() => {});
  stop.addEventListener("abort", halt, { once: true });
  try {
    const reply = await ask({ command: "build_firmware", args: { project_id } });
    const not_checked = ['Whether the firmware does what it should. The tool "run" says more.'];
    if (reply.result === "failed")
      return {
        problem: `${reply.error.message} ${reply.error.next_step} If the compiler is not there yet, hand over a build block so the user can download it.`,
        not_checked: ["Nothing was built."],
      };
    if (reply.answer.answer !== "built") return { problem: "openform gave no build result.", not_checked };
    const { mistakes, flash_bytes, ram_bytes, saved } = reply.answer.value;
    return {
      answer: { built: !!saved, mistakes: mistakes.slice(0, 20), flash_bytes, ram_bytes },
      not_checked,
    };
  } finally {
    stop.removeEventListener("abort", halt);
  }
}

/** How a shape is saved for this question, or why it cannot be. */
function keeper(projectId: string, inCopy = false): Pick<Context, "keep" | "write" | "why_not"> {
  if (inCopy)
    return {
      why_not:
        'You work in a copy of the project, where openform does not save shapes. Try the code with "shape", and hand it in with your result.',
    };
  return {
    write: async (records) => {
      const cad = await cadOf(projectId);
      if (!cad) throw new Error("This project is not open on openform's screen, so nothing was moved.");
      await cad.write(records);
    },
    keep: async (shape) => {
      const cad = await cadOf(projectId);
      if (!cad) throw new Error("This project is not open on openform's screen, so nothing was saved.");
      return cad.keep(shape);
    },
  };
}

async function respond(desk: Desk, ask: Ask, checks: Pick<Checks, "answer">, asked: Asked, stop: AbortSignal) {
  const { id, project, question } = asked;
  // From now, so that the wait for the user counts too.
  const late = AbortSignal.timeout(LONGEST_MS);
  // Only the wiring as it stands is quick enough to do beside the user's own run.
  const { check, code } = (question ?? {}) as { check?: unknown; code?: unknown };
  if (check !== "wiring" || code !== undefined) await userIsDone(stop);
  if (stop.aborted) return;
  const context: Context = {
    ...keeper(asked.project_id, asked.in_copy),
    ...(!asked.in_copy && {
      build: () => compiled(ask, asked.project_id, stop),
      late: () => outOfDate(ask, project),
      keeping: async (simulation: Simulation) => {
        const session = sessionOf(asked.project_id);
        return session && keepingRun(session, project, simulation);
      },
    }),
    project,
    read: (result: ArtifactRef, path: string) => bytesOf(ask, asked, result, path),
    versionOf: async (result: ArtifactRef) => theirs(asked, result),
    stop: AbortSignal.any([stop, late]),
  };
  await desk.answer(id, await checks.answer(question, context));
}

let own: Checks | undefined;

/**
 * openform's own look at the open project, whatever an agent says of its work.
 * What is still wrong comes back, one line each.
 */
export async function recheck(ask: Ask, project: Project, signal = AbortSignal.timeout(LONGEST_MS)) {
  own ??= windowChecks();
  const asked: Asked = { id: "", project_id: project.manifest.id, project, older: [], question: null };
  const context: Context = {
    project,
    read: (result, path) => bytesOf(ask, asked, result, path),
    versionOf: async (result) => theirs(asked, result),
    stop: signal,
  };
  await userIsDone(signal);
  const found: string[] = [];
  for (const check of ["verify", "wiring"] as const) {
    const reply = await own.answer({ check }, context);
    if ("problem" in reply) found.push(reply.problem);
    else {
      const { failures = [], problems = [] } = reply.answer as { failures?: string[]; problems?: { text: string }[] };
      found.push(...failures, ...problems.map((p) => p.text));
    }
  }
  return found;
}

export const windowChecks = () =>
  new Checks(
    () => new Worker(new URL("@openform/cad/worker", import.meta.url), { type: "module" }) as unknown as CadWorker,
    () => new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" }) as unknown as WorkerLike,
    newScripts,
    picture,
  );
