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
import { clashes } from "@openform/twin";
import type { Session } from "../session";
import type { Ended, TwinStore } from "../twin/store";
import { added, sourceName } from "./sources";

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
      a.versions.at(-1)?.tool?.name === TOOL.name,
  );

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

  async #save({ project, simulation, frame, tested }: Ended) {
    const { opened } = this.session.getState();
    if (opened?.project.manifest.id !== project.manifest.id) return;
    // Nothing is wrong then, and the screen says it by itself.
    if (opened.access.mode !== "read_write") return;
    if ("unknown" in tested) return this.#set({ problem: tested.unknown });
    this.#set({ saving: true, problem: undefined });
    const old = resultOf(opened.project, simulation);
    const said = clashes(project, frame).map(({ text, more }) => `${text} ${more}`);
    const failed = await this.session.saveResult({
      id: old?.id ?? newCommandId(),
      name: old?.name ?? `Run: ${simulation.name}`,
      kind: "motion",
      about: { record: "simulation", id: simulation.id },
      tool: TOOL,
      sources: tested.sources,
      files: [
        {
          path: old?.versions.at(-1)?.files[0]?.path ?? `runs/${simulation.id}.json`,
          content: { as: "text", content: `${JSON.stringify({ ...frame, clashes: said }, null, 2)}\n` },
        },
      ],
    });
    this.#set({ saving: false, problem: failed && `${failed.message} ${failed.next_step}` });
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
    sources.push(...added(project, simulation, result.versions.at(-1)?.sources ?? []));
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
