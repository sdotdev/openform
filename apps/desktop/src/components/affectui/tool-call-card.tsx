// From affectUI's Tool Call Card (MIT, LICENSE.txt), https://www.affectui.com/r/tool-call-card.json.
// Edited: one line without a box or a mono tool name; what came of it is the caller's to draw, never
// JSON; the group and Retry are gone; theme colours; characters for the icons; no <style> (CSP).
import { type ReactNode, useEffect, useState } from "react";
import { AsciiSpinner } from "./ascii";

export type ToolCallStatus = "running" | "success" | "error" | "warning" | "quiet";

const TONES: Record<ToolCallStatus, string> = {
  running: "",
  success: "text-status-ok",
  error: "text-destructive",
  warning: "text-status-warn",
  quiet: "",
};

/** 800ms is "0.8s", 75s is "1m 15s". */
export const took = (ms: number) => {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

function useSince(from: number | undefined) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (from === undefined) return;
    const again = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(again);
  }, [from]);
  return from === undefined ? undefined : Math.max(0, now - from);
}

export function ToolCallCard({
  name,
  state,
  status,
  startedAt,
  duration,
  children,
}: {
  name: string;
  /** In words. A step that is done shows a tick, and says it to a screen reader. */
  state: string;
  status: ToolCallStatus;
  /** When it started, while it runs. */
  startedAt?: number | undefined;
  /** How long it took, once it has ended. */
  duration?: number | undefined;
  /** Drawn only while the card is open. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const running = status === "running";
  const ran = useSince(running ? startedAt : undefined);
  // Whole seconds while it runs, and nothing before the first one.
  const time = running
    ? ran !== undefined && ran >= 1000 && took(Math.floor(ran / 1000) * 1000).replace(".0s", "s")
    : duration !== undefined && duration >= 100 && took(duration);
  const line = (
    <>
      {running ? (
        <AsciiSpinner />
      ) : (
        <span aria-hidden className="w-[1ch] shrink-0 text-center font-mono">
          {children ? (open ? "-" : "+") : "·"}
        </span>
      )}
      <span className="min-w-0 truncate">{name}</span>
      {status === "success" ? (
        <span className="shrink-0 text-status-ok">
          <span aria-hidden>✓</span>
          <span className="sr-only">{state}</span>
        </span>
      ) : (
        <span className={`shrink-0 ${TONES[status]} ${running ? "sr-only" : ""}`}>{state}</span>
      )}
      {time && <span className="shrink-0 text-xs tabular-nums">{time}</span>}
    </>
  );
  const row = "flex min-w-0 items-center gap-2 text-muted-foreground text-sm";
  if (!children) return <p className={row}>{line}</p>;
  return (
    <div className="min-w-0 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`${row} max-w-full cursor-pointer rounded-sm text-left hover:text-foreground`}
      >
        {line}
      </button>
      {open && <div className="mt-1 ml-[0.5ch] grid grid-cols-[minmax(0,1fr)] gap-2 border-l pl-3">{children}</div>}
    </div>
  );
}
