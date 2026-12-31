// What the test lab lists: each with the command, the version, the time and where its log is.
import type { Artifact, Event, Project, ProjectId, ReceivedEvent, RecordChange } from "@openform/contracts";
import { readLeft } from "../guide/take";
import type { Ask } from "../session";

export interface TestRun {
  id: string;
  name: string;
  /** Absent for a result that openform saved: it says what was found, not that it passed. */
  passed?: boolean;
  command: string;
  version: string;
  time: string;
  /** Where in the history it was recorded. */
  at?: number;
  /** What it checked has changed since, so it no longer says anything. */
  changed?: boolean;
  /** The text, or the saved file that holds it. */
  log: string | { artifact: Artifact; path: string };
}

/** The checks that openform ran a command for. What a person or an agent judged ran none. */
export const checkRuns = (events: ReceivedEvent[]): TestRun[] =>
  events.flatMap((e) => {
    if (!("kind" in e) || e.kind !== "test.recorded") return [];
    const { name, passed, evidence, command, version } = e.payload as Extract<
      typeof e,
      { kind: "test.recorded" }
    >["payload"];
    if (!command) return [];
    return [
      {
        id: e.event_id,
        at: e.sequence,
        name,
        passed,
        command,
        version: `Project ${version?.slice(0, 12)}`,
        time: e.timestamp,
        log: evidence,
      },
    ];
  });

/** The latest of each test that openform itself saved: fit checks and simulated runs. */
export const savedTests = (project: Project): TestRun[] =>
  project.artifacts.flatMap((artifact) => {
    const { latest, kind } = artifact;
    const file = latest.files[0];
    if ((kind !== "test_report" && kind !== "motion") || !file) return [];
    const tool = latest.tool;
    return [
      {
        id: artifact.id,
        name: artifact.name,
        command: kind === "motion" ? "Simulated run" : (tool?.name ?? "Saved report"),
        version: `Result version ${latest.version}${tool ? `, ${tool.name} ${tool.version}` : ""}`,
        time: latest.made_at,
        log: { artifact, path: file.path },
      },
    ];
  });

/** The project's whole history. */
export async function history(ask: Ask, project_id: ProjectId, gone = () => false) {
  const stream = { stream: "project", project_id } as const;
  const all: ReceivedEvent[] = [];
  for (let after = 0; !gone(); ) {
    const reply = await ask({ command: "read_events", args: { stream, after } });
    if (reply.result === "failed") throw new Error(`${reply.error.message} ${reply.error.next_step}`);
    if (reply.answer.answer !== "events") break;
    const { events, head } = reply.answer.value;
    all.push(...events);
    const last = events.at(-1)?.sequence ?? after;
    if (last <= after || last >= head) break;
    after = last;
  }
  return all;
}

/** The ids of the saved results whose sources have changed since they were made. */
export async function lateResults(ask: Ask, project_id: ProjectId) {
  const reply = await ask({ command: "list_out_of_date", args: { project_id } });
  const late = reply.result !== "failed" && reply.answer.answer === "out_of_date" ? reply.answer.value : [];
  return new Set(late.map((r) => r.artifact_id));
}

/** What no longer says anything, in words, for an agent that asks. */
export async function outOfDate(ask: Ask, project: Project) {
  const { id } = project.manifest;
  const [events, late] = await Promise.all([history(ask, id), lateResults(ask, id)]);
  return [
    ...requirementResults(project, events)
      .filter((r) => r.result === "changed")
      .map((r) => `The requirement "${r.text}" was passed, and the design has changed since.`),
    ...allTests(project, events, late)
      .filter((run) => run.changed)
      .map((run) => `The check "${run.name}" ran before the latest changes.`),
  ];
}

/** Records that are the design itself. A test report or a parts list is made from it. */
const DESIGN = new Set(["part", "material", "instance", "joint", "wire", "friction", "simulation"]);
const DRAWN = new Set(["shape", "sketch", "firmware"]);

const known = (events: ReceivedEvent[]) => events.filter((e): e is Event => "kind" in e);
const keyOf = ({ target }: RecordChange) => `${target.record}:${"id" in target ? target.id : ""}`;

function isDesign(project: Project, { target }: RecordChange) {
  if (target.record !== "artifact") return DESIGN.has(target.record);
  const kind = project.artifacts.find((a) => a.id === target.id)?.kind;
  return kind === undefined || DRAWN.has(kind);
}

/**
 * The last place in the history where the design was changed by anyone but a team's
 * merge. A merge is weighed against what each requirement's own work touched.
 */
const lastEdit = (project: Project, events: ReceivedEvent[]) =>
  known(events).reduce(
    (last, e) =>
      e.kind === "project.changed" && !e.attempt_id && e.payload.changes.some((c) => isDesign(project, c))
        ? e.sequence
        : last,
    0,
  );

/** Newest first. A command's result is marked when the design was changed after it. */
export const allTests = (
  project: Project,
  events: ReceivedEvent[],
  late: ReadonlySet<string> = new Set(),
  own = readLeft(project.manifest.id),
): TestRun[] => {
  const edited = lastEdit(project, events);
  const editedAt = known(events).find((e) => e.sequence === edited)?.timestamp;
  return [
    ...(own
      ? [
          {
            id: "openform",
            name: "openform's own check",
            passed: !own.left.length,
            command: "verify and wiring",
            version: "The project as it was then",
            time: own.time,
            log: own.left.join("\n") || "Nothing failed in what was checked.",
            changed: !!editedAt && Date.parse(editedAt) > Date.parse(own.time),
          },
        ]
      : []),
    ...checkRuns(events).map((run) => ({ ...run, changed: edited > (run.at ?? 0) })),
    ...savedTests(project).map((run) => ({ ...run, changed: late.has(run.id) })),
  ].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
};

/**
 * Whether a requirement's accepted work still stands: nothing was edited after it,
 * and no later merge touched what it made. Absent when the history does not say
 * when it was accepted.
 */
function stands(project: Project, events: ReceivedEvent[], requirement: string, tasks: Set<string>) {
  const all = known(events);
  let accepted: number | undefined;
  const done = new Set<string>();
  for (const e of all)
    if (e.kind === "task.state" && e.payload.state === "accepted" && e.task_id && tasks.has(e.task_id)) {
      done.add(e.task_id);
      accepted = e.sequence;
    }
  if (accepted === undefined || done.size < tasks.size) return undefined;
  const own = new Set<string>();
  for (const e of all)
    if (e.kind === "merge.finished" && e.task_id && tasks.has(e.task_id))
      for (const key of [...e.payload.changes.map(keyOf), ...e.payload.files.map((f) => f.path)]) own.add(key);
  return !all.some((e) => {
    if (e.sequence <= (accepted as number)) return false;
    if (e.kind === "merge.finished")
      return [...e.payload.changes.map(keyOf), ...e.payload.files.map((f) => f.path)].some((k) => own.has(k));
    if (e.kind !== "project.changed") return false;
    return e.payload.changes.some(
      (c) =>
        (c.target.record === "requirement" && c.target.id === requirement) || (!e.attempt_id && isDesign(project, c)),
    );
  });
}

/**
 * Where each requirement stands. Only a task that is for it says anything about it:
 * a simulated run finds problems, and does not say that a requirement is met.
 */
export const requirementResults = (project: Project, events: ReceivedEvent[]) =>
  project.requirements.map(({ id, text }) => {
    const tasks = project.tasks.filter((t) => t.requirements.includes(id));
    const states = tasks.map((t) => t.state);
    let result: "failed" | "passed" | "changed" | "not_tested" = "not_tested";
    if (states.includes("failed")) result = "failed";
    else if (states.length && states.every((s) => s === "accepted")) {
      const still = stands(project, events, id, new Set(tasks.map((t) => t.id)));
      // Without the history nobody knows what was checked, so it is not said to pass.
      if (still !== undefined) result = still ? "passed" : "changed";
    }
    return { id, text, result };
  });
