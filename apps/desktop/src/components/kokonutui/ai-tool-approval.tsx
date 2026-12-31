// @ts-nocheck: from a component registry, which does not use our stricter options.
"use client";

// Edited for openform:
// - `ApprovalShell` taken out of the card, for openform's own approval card, which says more
// - palette classes and hex colours replaced by theme tokens
// - popLayout removed, the content policy refuses the style tag it adds
// - "don't ask again" removed: openform asks every time
// - the demo run removed

/**
 * @author: @kokonutui
 * @description: AI Tool Approval
 * @version: 1.0.0
 * @date: 2026-10-15
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 */

import { ChevronRight, FileText, Send, TerminalLayered, TrashLayered, PencilLayered, GlobeLayered, WrenchLayered } from "@openform/ui/icons";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { cn } from "@openform/ui/lib/utils";

/**
 * The same states the AI SDK gives a tool part, so a part can be passed
 * straight through: `approval-requested` asks, `approval-responded` runs,
 * and the `output-*` states are the result.
 */
export type ToolCallState =
  | "approval-requested"
  | "approval-responded"
  | "output-available"
  | "output-denied"
  | "output-error";

export interface ToolCall {
  id: string;
  /** The tool's name, such as `bash` or `write_file`. Picks the icon. */
  tool: string;
  /** What the agent wants to do, in plain words: "Run a command". */
  title: string;
  /** A command or text shows as code; an object shows as fields. */
  input: string | Record<string, string | number | boolean>;
  /** Why the agent wants this, shown under the input. */
  reason?: string;
  /** Destructive calls need a press and hold, and are never auto-approved. */
  destructive?: boolean;
  state: ToolCallState;
  /** Output lines, streamed while running and kept once done. */
  output?: string[];
  icon?: ReactNode;
}

interface AIToolApprovalProps extends Omit<ComponentProps<"div">, "children"> {
  /**
   * The conversation's tool calls, oldest first.
   */
  calls: ToolCall[];
  /**
   * Called when the user allows or denies a call.
   */
  onRespond?: (id: string, approved: boolean) => void;
  className?: string;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const HOLD_MS = 900;

const TERMINAL_TOOL = /bash|shell|terminal|exec|command/;
const READ_TOOL = /(?:^|[^a-z])(?:read|view)/;
const DELETE_TOOL = /delete|remove/;
const FILE_TOOL = /write|edit|file|patch/;
const WEB_TOOL = /fetch|web|browse|http|search/;
const SEND_TOOL = /mail|send|message|post/;

/** Each kind of tool gets its own tint, so a glance tells them apart. */
function toolTint(tool: string) {
  const name = tool.toLowerCase();
  if (TERMINAL_TOOL.test(name)) {
    return "text-status-ok ";
  }
  if (FILE_TOOL.test(name)) {
    return "text-primary-ink ";
  }
  if (WEB_TOOL.test(name)) {
    return "text-status-info ";
  }
  if (SEND_TOOL.test(name)) {
    return "text-status-info ";
  }
  return "text-muted-foreground ";
}

function ToolIcon({ call }: { call: ToolCall }) {
  if (call.icon) {
    return <>{call.icon}</>;
  }
  const name = call.tool.toLowerCase();
  const className = "size-4";
  if (TERMINAL_TOOL.test(name)) {
    return <TerminalLayered aria-hidden="true" className={className} />;
  }
  if (READ_TOOL.test(name)) {
    return <FileText aria-hidden="true" className={className} />;
  }
  if (DELETE_TOOL.test(name)) {
    return <TrashLayered aria-hidden="true" className={className} />;
  }
  if (FILE_TOOL.test(name)) {
    return <PencilLayered aria-hidden="true" className={className} />;
  }
  if (WEB_TOOL.test(name)) {
    return <GlobeLayered aria-hidden="true" className={className} />;
  }
  if (SEND_TOOL.test(name)) {
    return <Send aria-hidden="true" className={className} />;
  }
  return <WrenchLayered aria-hidden="true" className={className} />;
}

const inputSummary = (input: ToolCall["input"]) =>
  typeof input === "string" ? input : Object.values(input)[0]?.toString();

function ToolInput({ input }: { input: ToolCall["input"] }) {
  if (typeof input === "string") {
    return (
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-muted px-3 py-2.5 font-mono text-[13px] text-foreground leading-relaxed ring-1 ring-border ">
        <span
          aria-hidden="true"
          className="select-none text-muted-foreground "
        >
          ${" "}
        </span>
        {input}
      </pre>
    );
  }
  return (
    <dl className="grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg bg-muted px-3 py-2.5 text-[13px] ring-1 ring-border ">
      {Object.entries(input).map(([key, value]) => (
        <div className="contents" key={key}>
          <dt className="break-words text-muted-foreground ">
            {key}
          </dt>
          {/* Never cut: this is what the person is agreeing to. */}
          <dd className="whitespace-pre-wrap font-mono text-foreground [overflow-wrap:anywhere] ">
            {String(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Allow for destructive calls. The red fill wipes across while held and
 * runs back quickly when let go early, so a slip never confirms.
 */
function HoldToAllow({ onConfirm }: { onConfirm: () => void }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const start = () => {
    // A key and a pointer can both start a hold; keep only one timer.
    if (timer.current) {
      clearTimeout(timer.current);
    }
    setHolding(true);
    timer.current = setTimeout(() => {
      setHolding(false);
      onConfirm();
    }, HOLD_MS);
  };
  const stop = () => {
    setHolding(false);
    if (timer.current) {
      clearTimeout(timer.current);
    }
  };
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    },
    []
  );

  const label = "Hold to allow";
  return (
    <button
      aria-label="Allow. Press and hold to confirm"
      className="relative h-8 select-none overflow-hidden rounded-full bg-destructive/10 px-3.5 font-medium text-destructive text-sm outline-hidden ring-1 ring-destructive/15 focus-visible:ring-2 focus-visible:ring-destructive "
      onBlur={stop}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if ((event.key === " " || event.key === "Enter") && !event.repeat) {
          event.preventDefault();
          start();
        }
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") {
          stop();
        }
      }}
      onPointerCancel={stop}
      onPointerDown={(event) => {
        // A right click or a pen's barrel button is not a hold.
        if (event.button === 0) {
          start();
        }
      }}
      onPointerLeave={stop}
      onPointerUp={stop}
      type="button"
    >
      {label}
      <span
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center bg-destructive text-background"
        style={{
          clipPath: holding ? "inset(0 0 0 0)" : "inset(0 100% 0 0)",
          transition: holding
            ? `clip-path ${HOLD_MS}ms linear`
            : "clip-path 200ms cubic-bezier(0.23, 1, 0.32, 1)",
        }}
      >
        {label}
      </span>
    </button>
  );
}

/** The card's frame and its heading line. */
export function ApprovalShell({
  icon,
  title,
  titleId,
  aside,
  badge,
  className,
  children,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  icon: ReactNode;
  title: ReactNode;
  titleId: string;
  /** Beside the title: who asks, or with what. */
  aside?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "rounded-xl bg-card p-3 shadow-[0_1px_2px_rgb(0_0_0/0.04)] outline-hidden ring-1 ring-border",
        className,
      )}
      {...props}
    >
      <header className="mb-1 flex items-start gap-2">
        <span className="flex h-5 w-4 shrink-0 items-center justify-center">{icon}</span>
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <h2 className="min-w-0 font-medium text-sm text-foreground [overflow-wrap:anywhere]" id={titleId}>
            {title}
          </h2>
          {aside && (
            <span className="min-w-0 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{aside}</span>
          )}
        </div>
        {badge}
      </header>
      {children}
    </section>
  );
}

function ApprovalCard({
  call,
  onRespond,
}: {
  call: ToolCall;
  onRespond: (approved: boolean) => void;
}) {
  const titleId = useId();

  return (
    <ApprovalShell
      titleId={titleId}
      title={call.title}
      aside={call.tool}
      icon={
        <span className={call.destructive ? "text-destructive" : toolTint(call.tool)}>
          <ToolIcon call={call} />
        </span>
      }
      badge={
        call.destructive && (
          <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-[11px] text-destructive">
            Destructive
          </span>
        )
      }
      data-call-id={call.id}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onRespond(false);
        }
      }}
      // Focus target when the previous card is decided from the keyboard.
      tabIndex={-1}
    >
      <ToolInput input={call.input} />
      {call.reason && (
        <p className="mt-2 text-xs text-muted-foreground leading-relaxed ">
          {call.reason}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">Asks every time</span>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            className="h-8 rounded-full px-3.5 text-sm text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:bg-accent "
            onClick={() => onRespond(false)}
            type="button"
          >
            Deny
          </button>
          {call.destructive ? (
            <HoldToAllow onConfirm={() => onRespond(true)} />
          ) : (
            <button
              className="h-8 rounded-full bg-foreground px-4 font-medium text-sm text-background shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(0_0_0/0.16)] outline-hidden transition-colors duration-150 hover:bg-foreground/90 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 active:bg-foreground/80 "
              onClick={() => onRespond(true)}
              type="button"
            >
              Allow
            </button>
          )}
        </div>
      </div>
    </ApprovalShell>
  );
}

function StatusIcon({ state }: { state: ToolCallState }) {
  if (state === "approval-responded") {
    return (
      <svg
        aria-hidden="true"
        className="size-3.5 motion-safe:animate-spin"
        fill="none"
        style={{ animationDuration: "0.8s" }}
        viewBox="0 0 16 16"
      >
        <circle
          className="stroke-border "
          cx="8"
          cy="8"
          r="6.25"
          strokeWidth="1.5"
        />
        <path
          className="stroke-foreground "
          d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25"
          strokeLinecap="round"
          strokeWidth="1.5"
        />
      </svg>
    );
  }
  if (state === "output-available") {
    return (
      <svg
        aria-hidden="true"
        className="size-3.5 text-status-ok "
        fill="none"
        viewBox="0 0 16 16"
      >
        <motion.path
          animate={{ pathLength: 1 }}
          d="M3.5 8.5 6.5 11.5 12.5 4.5"
          initial={{ pathLength: 0 }}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.75"
          transition={{ duration: 0.3, ease: EASE_OUT }}
        />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={cn(
        "size-3.5",
        state === "output-error"? "text-destructive": "text-muted-foreground"
      )}
      fill="none"
      viewBox="0 0 16 16"
    >
      <path
        d="M4.5 4.5l7 7m0-7-7 7"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.75"
      />
    </svg>
  );
}

/** What the trace line says, as [while running, once done]. */
function verbsFor(tool: string): [string, string] {
  const name = tool.toLowerCase();
  if (TERMINAL_TOOL.test(name)) {
    return ["Running", "Ran"];
  }
  if (READ_TOOL.test(name)) {
    return ["Reading", "Read"];
  }
  if (DELETE_TOOL.test(name)) {
    return ["Deleting", "Deleted"];
  }
  if (FILE_TOOL.test(name)) {
    return ["Editing", "Edited"];
  }
  if (WEB_TOOL.test(name)) {
    return ["Fetching", "Fetched"];
  }
  if (SEND_TOOL.test(name)) {
    return ["Sending", "Sent"];
  }
  return ["Using", "Used"];
}

function verbOf(call: ToolCall) {
  const [running, done] = verbsFor(call.tool);
  switch (call.state) {
    case "approval-responded":
      return running;
    case "output-denied":
      return "Denied";
    case "output-error":
      return "Failed";
    default:
      return done;
  }
}

/**
 * A decided call, folded to one line. Running calls show their output as it
 * streams; finished ones open it on click.
 */
function TraceLine({ call }: { call: ToolCall }) {
  const state = call.state as Exclude<ToolCallState, "approval-requested">;
  const isRunning = state === "approval-responded";
  const hasOutput = Boolean(call.output?.length) && state !== "output-denied";
  const [open, setOpen] = useState(false);
  const outputId = useId();
  const showOutput = hasOutput && (isRunning || open);

  return (
    <div>
      <button
        aria-controls={hasOutput ? outputId : undefined}
        aria-expanded={hasOutput ? showOutput : undefined}
        className="group/line flex w-full items-center gap-2.5 rounded-md py-1.5 text-left text-[13px] leading-5 outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default"
        disabled={!hasOutput || isRunning}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <StatusIcon state={state} />
        </span>
        <span
          className={cn(
            "shrink-0",
            state === "output-denied"
              ? "text-muted-foreground "
              : "text-muted-foreground "
          )}
        >
          {verbOf(call)}
        </span>
        <code
          className={cn(
            "min-w-0 truncate font-mono text-[12.5px]",
            state === "output-denied"
              ? "text-muted-foreground line-through decoration-border "
              : "text-foreground "
          )}
        >
          {inputSummary(call.input)}
        </code>
        {hasOutput && !isRunning && (
          <ChevronRight
            aria-hidden="true"
            className={cn(
  "ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover/line:text-muted-foreground dark:group-hover/line:text-muted-foreground",
              open && "rotate-90"
            )}
          />
        )}
      </button>
      <AnimatePresence initial={false}>
        {showOutput && (
          <motion.div
            animate={{ height: "auto", opacity: 1 }}
            className="overflow-hidden"
            exit={{ height: 0, opacity: 0 }}
            id={outputId}
            initial={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
          >
            <pre className="mb-1.5 ml-6.5 overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs text-muted-foreground leading-5 ring-1 ring-border ">
              {call.output?.join("\n")}
            </pre>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function AIToolApproval({
  calls,
  onRespond,
  className,
  ref,
  ...props
}: AIToolApprovalProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => rootRef.current as HTMLDivElement, []);
  // Set when the user decides from the keyboard (or with focus inside), so
  // the next card takes focus instead of it falling back to the page.
  const refocusRef = useRef(false);
  const keepFocus = () => {
    refocusRef.current = Boolean(
      rootRef.current?.contains(document.activeElement)
    );
  };
  const respond = (id: string, approved: boolean) => {
    keepFocus();
    onRespond?.(id, approved);
  };

  // Calls already decided when the list mounts (an older turn) sit still;
  // only ones decided from here on unfold into the trace.
  const [mountedIds] = useState(
    () =>
      new Set(
        calls
          .filter((call) => call.state !== "approval-requested")
          .map((call) => call.id)
      )
  );

  const pending = calls.filter((call) => call.state === "approval-requested");
  const decided = calls.filter((call) => call.state !== "approval-requested");
  const current = pending[0];

  const currentId = current?.id;
  useEffect(() => {
    if (!(currentId && refocusRef.current)) {
      return;
    }
    refocusRef.current = false;
    const root = rootRef.current;
    const focused = document.activeElement;
    // Leave focus alone if the user has moved on elsewhere meanwhile.
    if (focused && focused !== document.body && !root?.contains(focused)) {
      return;
    }
    root
      ?.querySelector<HTMLElement>(`[data-call-id="${CSS.escape(currentId)}"]`)
      ?.focus({ preventScroll: true });
  }, [currentId]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        {...props}
        className={cn("w-full max-w-md", className)}
        ref={rootRef}
      >
        <div className="rounded-2xl bg-foreground/5 p-1.5 ">
          {decided.length > 0 && (
            <div className="px-2.5 pt-1 pb-1.5">
              {decided.map((call) => (
                <motion.div
                  animate={{ opacity: 1, height: "auto" }}
                  initial={
                    mountedIds.has(call.id) ? false : { opacity: 0, height: 0 }
                  }
                  key={call.id}
                  transition={{ duration: 0.24, ease: EASE_OUT }}
                >
                  <TraceLine call={call} />
                </motion.div>
              ))}
            </div>
          )}
          <AnimatePresence initial={false} mode="wait">
            {current ? (
              <motion.div
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: -6, filter: "blur(2px)" }}
                initial={{ opacity: 0, y: 8, filter: "blur(2px)" }}
                key={current.id}
                transition={{ duration: 0.22, ease: EASE_OUT }}
              >
                {pending.length > 1 && (
                  <p className="px-2.5 pb-1.5 text-xs text-muted-foreground tabular-nums ">
                    1 of {pending.length} waiting
                  </p>
                )}
                <ApprovalCard
                  call={current}
                  onRespond={(approved) => respond(current.id, approved)}
                />
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
