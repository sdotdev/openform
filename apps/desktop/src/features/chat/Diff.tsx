// A change to a file, as Git shows it: only the lines around what changed, typed in as they come.

import { Button } from "@openform/ui";
import { useContext, useEffect, useMemo, useState } from "react";
import { visible } from "../../sessions/visible";
import { inProject } from "../shell/activity";
import { ViewsContext } from "../shell/views";
import { counted, diffLines } from "./diff-lines";

/** What shows before "Show all". */
const SHORT = 12;

/** About how long a change takes to type itself in, in ms. */
const TYPED = 1500;

/** The part of `text` to show now, when it came while it was watched. A step's change comes all
 * at once, so it is typed in at a pace that can be followed, however long it is. */
function useTyped(text: string, live: boolean): [string, boolean] {
  const [typing] = useState(() => live && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [at, setAt] = useState(typing ? 0 : Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!typing) return;
    let frame = 0;
    let began = 0;
    const tick = (now: number) => {
      began ||= now;
      const to = Math.ceil((text.length * (now - began)) / TYPED);
      setAt(to);
      if (to < text.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, typing]);
  return [text.slice(0, at), at < text.length];
}

const TONES = { "+": "bg-status-ok/10", "-": "bg-destructive/10", " ": "", "…": "" } as const;

export function Diff({ path, diff, folder, live }: { path: string; diff: string; folder: string; live: boolean }) {
  const views = useContext(ViewsContext);
  const [open, setOpen] = useState(true);
  const [whole, setWhole] = useState(false);
  const all = useMemo(() => diffLines(diff), [diff]);
  const [shown, coming] = useTyped(diff, live);
  const lines = useMemo(() => (coming ? diffLines(shown) : all), [coming, shown, all]);
  const { added, removed } = counted(all);
  const inside = inProject(path, folder);
  const name = visible(path.replaceAll("\\", "/").split("/").at(-1) ?? path);
  // While it is typed, the newest lines are the ones in the box.
  const drawn = whole ? lines : coming ? lines.slice(-SHORT) : lines.slice(0, SHORT);
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border bg-card text-xs">
      <div className="flex min-w-0 items-center gap-2 px-2 py-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm text-left"
        >
          <span aria-hidden className="w-[1ch] font-mono">
            {open ? "-" : "+"}
          </span>
          <span className="truncate font-medium">{name}</span>
          <span className="shrink-0 font-mono text-status-ok">+{added}</span>
          <span className="shrink-0 font-mono text-destructive">−{removed}</span>
        </button>
        {inside && views && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            aria-label={`Open ${name}`}
            onClick={() => {
              views.shown.followAgain();
              views.shown.follow("files", inside);
            }}
          >
            Open
          </Button>
        )}
      </div>
      {open && (
        <>
          <pre
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
            tabIndex={0}
            className="max-h-72 overflow-auto border-t font-mono leading-5"
          >
            {drawn.map((line, n) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are only added at the end
              <div key={n} className={`flex w-max min-w-full ${TONES[line.mark]}`}>
                <span className="w-9 shrink-0 pr-2 text-right text-muted-foreground select-none">{line.at}</span>
                <span className="w-[2ch] shrink-0">{line.mark === "-" ? "−" : line.mark}</span>
                <span className="whitespace-pre">{visible(line.text)}</span>
              </div>
            ))}
          </pre>
          {all.length > SHORT && !coming && (
            <button
              type="button"
              className="w-full cursor-pointer border-t py-1 text-muted-foreground hover:text-foreground"
              onClick={() => setWhole(!whole)}
            >
              {whole ? "Show less" : `Show all ${all.length} lines`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
