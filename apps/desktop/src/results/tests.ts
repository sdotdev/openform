// What the test lab lists: each with the command, the version, the time and where its log is.
import type { Artifact, Project, ReceivedEvent } from "@openform/contracts";

export interface TestRun {
  id: string;
  name: string;
  /** Absent for a result that openform saved: it says what was found, not that it passed. */
  passed?: boolean;
  command: string;
  version: string;
  time: string;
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

/** Newest first. */
export const allTests = (project: Project, events: ReceivedEvent[]) =>
  [...checkRuns(events), ...savedTests(project)].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));

/**
 * Where each requirement stands. Only a task that is for it says anything about it:
 * a simulated run finds problems, and does not say that a requirement is met.
 */
export const requirementResults = (project: Project) =>
  project.requirements.map(({ id, text }) => {
    const states = project.tasks.filter((t) => t.requirements.includes(id)).map((t) => t.state);
    const result = states.includes("failed")
      ? "failed"
      : states.length && states.every((s) => s === "accepted")
        ? "passed"
        : "not_tested";
    return { id, text, result } as const;
  });
