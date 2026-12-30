// The work of a turn as a picture: a lane for each agent, and time from left to right. Each
// step stands where and for as long as it really ran, drawn in characters by what sort it is.
import type { ToolKind } from "@openform/contracts";
import { useEffect, useState } from "react";
import { AGENTS, type Role } from "../shell/activity";

const CELLS = 32;
const SORTS: Record<ToolKind, [mark: string, word: string]> = {
  read: [":", "read"],
  search: ["?", "search"],
  web: ["@", "web"],
  edit: ["#", "edit"],
  command: ["=", "run"],
  other: ["+", "other"],
};

export interface Ran {
  role: Role;
  tool: ToolKind;
  from: number;
  /** Missing while it runs. */
  took: number | undefined;
  failed: boolean;
}

export function Lanes({ steps, live }: { steps: Ran[]; live: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    const again = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(again);
  }, [live]);
  const start = Math.min(...steps.map((s) => s.from));
  const end = Math.max(...steps.map((s) => s.from + (s.took ?? (live ? now - s.from : 0))), start + 1);
  const cell = (at: number) => Math.min(CELLS - 1, Math.floor(((at - start) / (end - start)) * CELLS));
  const lanes = [...new Set(steps.map((s) => s.role))].map((role) => {
    const cells = Array.from({ length: CELLS }, () => ({ mark: "·", tone: "text-muted-foreground/40" }));
    for (const step of steps.filter((s) => s.role === role)) {
      const running = live && step.took === undefined;
      const last = cell(running ? now : step.from + (step.took ?? 0));
      for (let at = cell(step.from); at <= last; at++)
        cells[at] = {
          mark: step.failed ? "x" : SORTS[step.tool][0],
          tone: step.failed ? "text-destructive" : running ? "text-primary working" : "text-primary",
        };
    }
    return { role, cells };
  });
  const sorts = [...new Set(steps.map((s) => s.tool))];
  return (
    // The same steps stand in words in the rows below.
    <div aria-hidden data-testid="lanes" className="grid justify-self-start gap-0.5 font-mono text-xs">
      {lanes.map(({ role, cells }) => (
        <div key={role} className="flex items-center gap-2">
          <span className="w-20 truncate font-sans text-muted-foreground">{AGENTS[role].replace(" agent", "")}</span>
          <span className="whitespace-pre">
            {cells.map(({ mark, tone }, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its place
              <span key={at} className={tone}>
                {mark}
              </span>
            ))}
          </span>
        </div>
      ))}
      <p className="pl-22 text-muted-foreground">{sorts.map((sort) => SORTS[sort].join(" ")).join("   ")}</p>
    </div>
  );
}
