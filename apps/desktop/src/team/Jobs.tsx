// What was done in this project, job by job, and which chat did it.

import type { Crew } from "@openform/crew";
import { Button, Status } from "@openform/ui";
import { useContext, useSyncExternalStore } from "react";
import { useProject } from "../context";
import { ViewsContext } from "../features/shell/views";
import { changeAt, changeKey, changeText, listenChanges } from "../guide/kept-changes";
import { visible } from "../sessions/visible";
import { JOBS, type Job, jobsOf } from "./jobsOf";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const state = {
  working: ["info", "Working"],
  stopped: ["idle", "Stopped"],
  failed: ["clash", "Failed"],
} as const;

export function useJobs(chats: Crew): Job[] {
  const { opened } = useProject();
  const id = opened.project.manifest.id;
  // So that the list is drawn again when a change is noted.
  useSyncExternalStore(listenChanges, () =>
    chats.turns
      .values()
      .map((t) => changeText(changeKey(id, t.turn)))
      .join(),
  );
  return jobsOf(chats.turns.values(), (turn) => changeAt(changeKey(id, turn)), opened.project);
}

export function Jobs({ jobs, chats }: { jobs: readonly Job[]; chats: Crew }) {
  const views = useContext(ViewsContext);
  const who = (id: string) => {
    const a = [...chats.agents.values()].find((agent) => agent.id === id);
    if (!a) return "A chat";
    return [a.name, a.provider, a.model].filter(Boolean).join(", ");
  };
  return (
    <ul aria-label="Jobs" className="grid gap-2 overflow-auto">
      {jobs.map((job) => {
        const { name, view } = JOBS[job.kind];
        const mark = job.state === "answered" ? undefined : state[job.state];
        return (
          <li key={job.kind} className="flex items-center gap-3 rounded-2xl bg-card p-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{name}</h3>
                {mark && <Status tone={mark[0]}>{mark[1]}</Status>}
              </div>
              {job.did.length > 0 && <p className="wrap-break-word first-letter:uppercase">{job.did.join(", ")}</p>}
              <p className="text-muted-foreground text-sm wrap-break-word">
                {visible(job.chats.map(who).join(" and "))} · {day.format(new Date(job.at))}
              </p>
            </div>
            <Button size="sm" variant="ghost" aria-label={`Open ${name}`} onClick={() => views?.show(view)}>
              Open
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
