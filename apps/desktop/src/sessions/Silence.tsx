// Says when a running turn has gone quiet. It stops nothing by itself, and
// nothing is written to the history.

import { Button } from "@openform/ui";
import { useEffect, useState } from "react";
import { wordsOf } from "../features/shell/activity";
import type { AgentSession, Turn } from "./store";
import { visible } from "./visible";

export const QUIET_AFTER_MS = 120_000;

export function Silence({ session, turn, onStop }: { session: AgentSession; turn: Turn; onStop?: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  if (now - session.heard < QUIET_AFTER_MS) return <div role="status" />;
  const minutes = (since: number) => Math.floor((now - since) / 60_000);
  const tool = turn.items.findLast((i) => i.kind === "tool" && i.outcome === undefined);
  // A long build is no fault, so a running tool is named instead.
  const words =
    tool?.kind === "tool"
      ? `${visible(wordsOf(tool, ""))} for ${minutes(session.since[tool.call] ?? session.heard)} minutes.`
      : `Nothing from the agent for ${minutes(session.heard)} minutes.`;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 text-status-warn">
      <span className="min-w-0 wrap-anywhere">{words}</span>
      {onStop && (
        <Button type="button" size="sm" variant="outline" onClick={onStop}>
          Stop the agent
        </Button>
      )}
    </div>
  );
}
