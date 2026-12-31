// Every test result of the project, in words. The command and the version are under Details.
import type { ReceivedEvent } from "@openform/contracts";
import { Status } from "@openform/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useProject } from "../context";
import { listenTaking, takingVersion } from "../guide/take";
import { onBatch } from "../transport";
import { readReport } from "./report";
import { allTests, history, lateResults, type RunCheck, requirementResults, runChecks, type TestRun } from "./tests";

const words = { passed: "Passed", failed: "Failed", changed: "Changed since", not_tested: "Not tested" } as const;
const tones = { passed: "ok", failed: "clash", changed: "warn", not_tested: "idle" } as const;

export function TestLab() {
  const { session, opened } = useProject();
  const { project } = opened;
  const [events, setEvents] = useState<ReceivedEvent[]>([]);
  const [problem, setProblem] = useState("");
  // A check is recorded without a change to the project, so listen for it too.
  const [heard, setHeard] = useState(0);
  const id = project.manifest.id;
  useEffect(
    () =>
      onBatch(({ stream, events }) => {
        if (stream.stream === "project" && stream.project_id === id && events.some((e) => e.kind === "test.recorded"))
          setHeard((n) => n + 1);
      }),
    [id],
  );
  useEffect(() => {
    let gone = false;
    void history(session.ask.bind(session), project.manifest.id, () => gone).then(
      (all) => !gone && setEvents(all),
      (error: Error) => !gone && setProblem(error.message),
    );
    return () => {
      gone = true;
    };
  }, [session, project, heard]);
  const [late, setLate] = useState<ReadonlySet<string>>(new Set());
  const [checks, setChecks] = useState<RunCheck[]>([]);
  useEffect(() => {
    let gone = false;
    void lateResults(session.ask.bind(session), id).then(async (found) => {
      if (gone) return;
      setLate(found);
      const seen = await runChecks(session.ask.bind(session), project, found);
      if (!gone) setChecks(seen);
    });
    return () => {
      gone = true;
    };
  }, [session, project]);
  // openform's own check ends on its own time.
  useSyncExternalStore(listenTaking, takingVersion);
  const runs = allTests(project, events, late);
  const requirements = requirementResults(project, events, checks);
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      {problem && (
        <p role="alert" className="mb-2 text-status-warn">
          {problem}
        </p>
      )}
      {requirements.length > 0 && (
        <ul aria-label="Requirements" className="mb-2 flex flex-col gap-1 rounded-2xl border bg-card p-3">
          {requirements.map((r) => (
            <li key={r.id} className="flex items-start gap-2">
              <span className="min-w-0 flex-1 wrap-break-word">
                {r.text}
                {/* What was really looked at, so that a weak check is seen as one. */}
                {r.seen.map((c) => (
                  <span key={`${c.run} ${c.found}`} className="block text-muted-foreground">
                    Simulated run “{c.run}”: {c.found}
                  </span>
                ))}
              </span>
              <Status tone={tones[r.result]}>{words[r.result]}</Status>
            </li>
          ))}
        </ul>
      )}
      {runs.length === 0 ? (
        <p className="text-muted-foreground">
          No test has run yet. A simulated run, a fit check and each command that checks the team's work show here.
        </p>
      ) : (
        <ul aria-label="Test results" className="flex flex-col gap-2">
          {runs.map((run) => (
            <Run key={run.id} run={run} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Run({ run }: { run: TestRun }) {
  const { session, opened } = useProject();
  const [file, setFile] = useState<string>();
  const { log } = run;
  useEffect(() => {
    if (typeof log === "string") return;
    let gone = false;
    const result = { artifact_id: log.artifact.id, version: log.artifact.latest.version };
    void session
      .ask({ command: "read_result", args: { project_id: opened.project.manifest.id, result, path: log.path } })
      .then((reply) => {
        if (gone) return;
        if (reply.result === "failed") return setFile(`${reply.error.message} ${reply.error.next_step}`);
        if (reply.answer.answer === "file") setFile(reply.answer.value.content);
      });
    return () => {
      gone = true;
    };
  }, [log, session, opened.project.manifest.id]);
  const text = typeof log === "string" ? log : file;
  const report = text === undefined ? undefined : readReport(text, opened.project);
  return (
    <li className="rounded-2xl border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">{run.name}</span>
        {run.changed ? (
          <Status tone="warn">Changed since</Status>
        ) : (
          run.passed !== undefined && (
            <Status tone={run.passed ? "ok" : "clash"}>{run.passed ? "Passed" : "Failed"}</Status>
          )
        )}
        <time dateTime={run.time} className="text-xs text-muted-foreground">
          {new Date(run.time).toLocaleString("en", { dateStyle: "medium", timeStyle: "medium" })}
        </time>
      </div>
      {report && (
        <ul className="mt-2 grid gap-1 wrap-break-word">
          {report.found.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {report && report.open.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            What this does not tell ({report.open.length})
          </summary>
          <ul className="mt-1 grid list-disc gap-1 pl-5 text-xs text-muted-foreground">
            {report.open.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      )}
      <details className="mt-1">
        <summary className="cursor-pointer text-xs text-muted-foreground">Details</summary>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-xs">
          <dt className="text-muted-foreground">Command</dt>
          <dd className="break-all font-mono">{run.command}</dd>
          <dt className="text-muted-foreground">Version</dt>
          <dd className="break-all">{run.version}</dd>
        </dl>
        {!report && (
          <section aria-label="Log">
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-2 font-mono text-xs">
              {text === undefined ? "Reading the log…" : text || "The command wrote nothing."}
            </pre>
          </section>
        )}
      </details>
    </li>
  );
}
