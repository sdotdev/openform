// Saves each run that reached its end, with what it was made from, and says
// when the project has moved on since. One for each open project's twin.
import {
  type Artifact,
  type Cause,
  newCommandId,
  type Project,
  type Simulation,
  type SourceRef,
} from "@openform/contracts";
import { clashes, type Frame } from "@openform/twin";
import type { Session } from "../session";
import type { Ended, TwinStore } from "../twin/store";
import { added, lookUp, madeFrom, sourceName } from "./sources";

/** Goes up when the twin itself gives other results for the same project. */
const TOOL = { name: "openform twin", version: "1" };

export interface SavedState {
  saving: boolean;
  /** Why the last run was not saved. */
  problem: string | undefined;
  /** What the core says of results that are behind. Nothing while it is not known. */
  late: Map<string, Cause[]> | undefined;
}

const start: SavedState = { saving: false, problem: undefined, late: undefined };

/** The saved results of one run. */
export const resultOf = (project: Project, simulation: Simulation): Artifact | undefined =>
  project.artifacts.find(
    (a) =>
      a.kind === "motion" &&
      a.about?.record === "simulation" &&
      a.about.id === simulation.id &&
      a.latest.tool?.name === TOOL.name,
  );

/** Saves one run as the result of its simulation. Says why, if it could not. */
async function saveRun(session: Session, on: Project, { project, simulation, frame, tested }: Ended) {
  if ("unknown" in tested) return tested.unknown;
  const old = resultOf(on, simulation);
  const said = clashes(project, frame).map(({ text, more }) => `${text} ${more}`);
  const failed = await session.saveResult({
    id: old?.id ?? newCommandId(),
    name: old?.name ?? `Run: ${simulation.name}`,
    kind: "motion",
    about: { record: "simulation", id: simulation.id },
    tool: TOOL,
    sources: tested.sources,
    files: [
      {
        path: old?.latest.files[0]?.path ?? `runs/${simulation.id}.json`,
        content: { as: "text", content: `${JSON.stringify({ ...frame, clashes: said }, null, 2)}\n` },
      },
    ],
  });
  return failed && `${failed.message} ${failed.next_step}`;
}

/** All of the records that a run reads, to see that two have the same. */
const runsOn = (p: Project, simulation: Simulation) =>
  JSON.stringify([
    p.simulations.find((s) => s.id === simulation.id),
    p.instances,
    p.parts,
    p.joints,
    p.wires,
    p.requirements,
    p.manifest.up,
    // The firmware and the shapes, by the version that each side has.
    madeFrom(p, simulation).flatMap((s) =>
      s.from === "artifact" ? [p.artifacts.find((a) => a.id === s.artifact_id)?.latest] : [],
    ),
  ]);

/**
 * For a run that an agent asked for, so that what its checks saw counts as it does
 * after the user's own run. Asked before the run reads anything. Gives how to save
 * it, or nothing when the agent's records are not the ones on screen.
 */
export async function keepingRun(session: Session, theirs: Project, simulation: Simulation) {
  await session.reload();
  const { opened } = session.getState();
  if (!opened || opened.access.mode !== "read_write") return undefined;
  if (runsOn(opened.project, simulation) !== runsOn(theirs, simulation)) return undefined;
  const tested = await lookUp(session.ask.bind(session), opened, simulation);
  if ("unknown" in tested) return undefined;
  return (frame: Frame) => saveRun(session, opened.project, { project: theirs, simulation, frame, tested });
}

export class SavedRuns {
  #state = start;
  #listeners = new Set<() => void>();
  #ended: Ended | undefined;
  #seen: Project | undefined;

  constructor(
    readonly twin: TwinStore,
    readonly session: Session,
  ) {
    twin.subscribe(() => {
      const { ended } = twin.getState();
      if (ended === this.#ended) return;
      this.#ended = ended;
      if (ended) void this.#save(ended);
    });
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #set(change: Partial<SavedState>) {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  async #save(ended: Ended) {
    const { opened } = this.session.getState();
    if (opened?.project.manifest.id !== ended.project.manifest.id) return;
    // Nothing is wrong then, and the screen says it by itself.
    if (opened.access.mode !== "read_write") return;
    if ("unknown" in ended.tested) return this.#set({ problem: ended.tested.unknown });
    this.#set({ saving: true, problem: undefined });
    const problem = await saveRun(this.session, opened.project, ended);
    this.#set({ saving: false, problem });
  }

  /** Asks again what is behind, once the project was read again. */
  async look(project: Project) {
    if (project === this.#seen) return;
    this.#seen = project;
    if (!project.artifacts.some((a) => a.kind === "motion")) return this.#set({ late: new Map() });
    this.#set({ late: undefined });
    const reply = await this.session.ask({
      command: "list_out_of_date",
      args: { project_id: project.manifest.id },
    });
    // A later look has the newer answer.
    if (project !== this.#seen || reply.result === "failed" || reply.answer.answer !== "out_of_date") return;
    this.#set({ late: new Map(reply.answer.value.map((l) => [l.artifact_id, l.because])) });
  }

  /** What has changed since a result was saved, in the user's words, or nothing while it is not known. */
  since(project: Project, simulation: Simulation, result: Artifact): string[] | undefined {
    const { late } = this.#state;
    if (!late) return undefined;
    const sources: SourceRef[] = (late.get(result.id) ?? []).map((c) => (c.cause === "behind" ? c.first : c.source));
    sources.push(...added(project, simulation, result.latest.sources));
    return [...new Set(sources.map((source) => sourceName(project, source)))];
  }
}

const all = new WeakMap<TwinStore, SavedRuns>();

export function savedRunsOf(twin: TwinStore, session: Session) {
  let found = all.get(twin);
  if (!found) {
    found = new SavedRuns(twin, session);
    all.set(twin, found);
  }
  return found;
}
