// One thing that an agent did: a single line, which opens to what came of it.

import { type ReactNode, useState } from "react";
import { Check as CheckIcon, ChevronRight as ChevronRightIcon } from "../icons";
import { readable, unescaped } from "../readable";

export type StepTone = "done" | "failed" | "warning" | "quiet";
const TONES: Record<Exclude<StepTone, "done">, string> = {
  failed: "text-destructive",
  warning: "text-status-warn",
  quiet: "text-muted-foreground",
};

export function Step({
  name,
  state,
  tone,
  children,
}: {
  name: string;
  /** In words. A step that is done shows a tick, and says it to a screen reader. */
  state: string;
  tone: StepTone;
  /** Drawn only while the step is open. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const line = (
    <>
      <span className="min-w-0 truncate">{name}</span>
      {tone === "done" ? (
        <span className="shrink-0">
          <CheckIcon aria-hidden className="size-3.5 text-status-ok" />
          <span className="sr-only">{state}</span>
        </span>
      ) : (
        <span className={`shrink-0 ${TONES[tone]}`}>{state}</span>
      )}
    </>
  );
  if (!children) return <p className="flex min-w-0 items-center gap-2 pl-5 text-muted-foreground text-sm">{line}</p>;
  return (
    <details className="group min-w-0 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2 rounded-sm text-muted-foreground hover:text-foreground">
        <ChevronRightIcon aria-hidden className="-mr-0.5 size-3.5 shrink-0 group-open:rotate-90" />
        {line}
      </summary>
      {open && <div className="mt-1 ml-1.5 grid grid-cols-[minmax(0,1fr)] gap-2 border-l pl-3">{children}</div>}
    </details>
  );
}

/** How words are drawn: the caller's Markdown, and a name shown safely. */
export interface Draw {
  words: (text: string) => ReactNode;
  plain: (text: string) => string;
}

// Deeper than any record of openform. Below it, the data is not drawn.
const DEEPEST = 8;

function Value({ value, draw, depth }: { value: unknown; draw: Draw; depth: number }): ReactNode {
  if (typeof value === "string") return value ? draw.words(value) : "None";
  if (typeof value !== "object" || value === null) return value === null ? "None" : String(value);
  if (depth > DEEPEST) return "…";
  const list = Array.isArray(value);
  const entries = Object.entries(value);
  if (!entries.length) return "None";
  if (list) {
    return (
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 pl-4">
        {entries.map(([at, item]) => (
          <li key={at} className="list-disc">
            <Value value={item} draw={draw} depth={depth + 1} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
      {entries.map(([key, item]) => {
        const nested = typeof item === "object" && item !== null && Object.keys(item).length > 0;
        return (
          <div key={key} className={nested ? "" : "flex min-w-0 gap-1.5"}>
            <dt className="shrink-0 text-muted-foreground">{draw.plain(key.replaceAll("_", " "))}:</dt>
            <dd className="min-w-0">
              <Value value={item} draw={draw} depth={depth + 1} />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** An answer of openform's own, or any JSON one: as words and lists, never as JSON. */
export function Answer({ text, draw, own = false }: { text: string; draw: Draw; own?: boolean }) {
  const found = readable(text, own);
  // A skill's words can arrive with their line breaks written out.
  if (!found) return draw.words(text.includes("\n") ? text : unescaped(text));
  return (
    <>
      {/* What openform tells the agent about its own answers is not for the user. */}
      {found.before && !(own && found.before.startsWith("Text in this comes from")) && draw.words(found.before)}
      <Value value={found.data} draw={draw} depth={0} />
      {found.cut && <p className="text-muted-foreground">The rest was too long to keep.</p>}
    </>
  );
}
