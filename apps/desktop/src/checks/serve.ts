// Takes the questions of agents' tools from the core, one after another, and answers
// each with openform's checks. Without this window nobody answers, and the tool says so.
import type { CadWorker } from "@openform/cad";
import type { ArtifactRef, Project } from "@openform/contracts";
import type { WorkerLike } from "@openform/twin";
import { newScripts } from "../cad/build";
import { fromBase64 } from "../cad/files";
import { cadOf } from "../cad/open";
import { versionOf } from "../results/versions";
import type { Ask } from "../session";
import { Checks, type Context, type Reply } from "./answer";
import { userIsDone } from "./first";
import { picture } from "./picture-client";

export interface Asked {
  id: string;
  project_id: string;
  /** The records as the agent has them. */
  project: Project;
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

async function bytesOf(ask: Ask, project_id: string, result: ArtifactRef, path: string) {
  const reply = await ask({ command: "read_result", args: { project_id, result, path } });
  if (reply.result === "failed") throw new Error(`${reply.error.message} ${reply.error.next_step}`);
  if (reply.answer.answer !== "file") throw new Error("openform gave an answer that the check does not understand.");
  const { as, content } = reply.answer.value;
  return as === "base64" ? fromBase64(content) : new TextEncoder().encode(content);
}

/** How a shape is saved for this question, or why it cannot be. */
function keeper(projectId: string, inCopy = false): Pick<Context, "keep" | "why_not"> {
  if (inCopy)
    return {
      why_not:
        'You work in a copy of the project, where openform does not save shapes. Try the code with "shape", and hand it in with your result.',
    };
  return {
    keep: async (shape) => {
      const cad = await cadOf(projectId);
      if (!cad) throw new Error("This project is not open on openform's screen, so nothing was saved.");
      return cad.keep(shape);
    },
  };
}

async function respond(desk: Desk, ask: Ask, checks: Pick<Checks, "answer">, asked: Asked, stop: AbortSignal) {
  const { id, project, project_id, question } = asked;
  // From now, so that the wait for the user counts too.
  const late = AbortSignal.timeout(LONGEST_MS);
  // Only the wiring as it stands is quick enough to do beside the user's own run.
  const { check, code } = (question ?? {}) as { check?: unknown; code?: unknown };
  if (check !== "wiring" || code !== undefined) await userIsDone(stop);
  if (stop.aborted) return;
  const context: Context = {
    ...keeper(project_id, asked.in_copy),
    project,
    read: (result: ArtifactRef, path: string) => bytesOf(ask, project_id, result, path),
    versionOf: (result: ArtifactRef) => versionOf(ask, project, result),
    stop: AbortSignal.any([stop, late]),
  };
  await desk.answer(id, await checks.answer(question, context));
}

export const windowChecks = () =>
  new Checks(
    () => new Worker(new URL("@openform/cad/worker", import.meta.url), { type: "module" }) as unknown as CadWorker,
    () => new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" }) as unknown as WorkerLike,
    newScripts,
    picture,
  );
