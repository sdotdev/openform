// @ts-nocheck: from a component registry, which does not use our stricter options.
"use client";

// Edited for openform:
// - palette classes and hex colours replaced by theme tokens
// - popLayout removed, the content policy refuses the style tag it adds
// - the demo plan removed

/**
 * @author: @kokonutui
 * @description: AI Plan
 * @version: 1.0.0
 * @date: 2026-12-07
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 */

import { ChevronRight, X } from "@openform/ui/icons";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { cn } from "@openform/ui/lib/utils";

export type PlanStepStatus = "pending" | "running" | "done" | "error";

export interface PlanStep {
  /** Stable across renders. */
  id: string;
  title: string;
  /** What the step is doing right now, shown under it while it runs. */
  detail?: string;
  status: PlanStepStatus;
}

export interface AIPlanProps
  extends Omit<ComponentProps<"div">, "children" | "title"> {
  /** What the plan is for, e.g. "Launch the spring sale". */
  title?: string;
  /** The steps, in order. */
  steps: PlanStep[];
  /**
   * True while the agent is still writing the plan. The steps arrive as
   * text, and the progress rail waits until it is done.
   */
  drafting?: boolean;
  className?: string;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const ROW = 40;
const WORDS = /(\s+)/;

export default function AIPlan({
  title,
  steps,
  drafting = false,
  className,
  ...props
}: AIPlanProps) {
  const listId = useId();
  const shownTitle = title;

  const done = steps.filter((s) => s.status === "done").length;
  const failed = steps.some((s) => s.status === "error");
  const finished = !drafting && steps.length > 0 && done === steps.length;
  const current = steps.findIndex((s) => s.status === "running");
  // How far down the rail is filled: to the running step, or past the last
  // finished one.
  const reach = current >= 0 ? current : done - 1;

  const [open, setOpen] = useState(true);
  // Once you fold or open it yourself, finishing leaves it that way.
  const touched = useRef(false);
  useEffect(() => {
    if (!finished) {
      touched.current = false;
      setOpen(true);
      return;
    }
    const fold = setTimeout(() => {
      if (!touched.current) {
        setOpen(false);
      }
    }, 1200);
    return () => clearTimeout(fold);
  }, [finished]);

  let state = "running";
  if (drafting) {
    state = "drafting";
  } else if (finished) {
    state = "done";
  }

  let status = `Step ${Math.min(done + 1, steps.length)} of ${steps.length}`;
  if (drafting) {
    status = "Writing the plan";
  } else if (finished) {
    status = `Done · ${steps.length} ${steps.length === 1 ? "step" : "steps"}`;
  } else if (failed) {
    status = "Stopped";
  }

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-state={state}
        {...props}
        className={cn(
  "w-full max-w-md rounded-[22px] bg-foreground/[0.035] p-1 ring-1 ring-border ",
          className
        )}
      >
        <div className="rounded-[18px] bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-16px_rgb(0_0_0/0.18)] ring-1 ring-border dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.06),0_12px_32px_-16px_rgb(0_0_0/0.7)] ">
          <button
            aria-controls={listId}
            aria-expanded={open}
            className="flex w-full items-end gap-3 rounded-[18px] px-4 pt-3.5 pb-3 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40"
            onClick={() => {
              touched.current = true;
              setOpen((o) => !o);
            }}
            type="button"
          >
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground ">
                <svg
                  aria-hidden="true"
                  className="size-3 text-primary-ink "
                  fill="none"
                  viewBox="0 0 12 12"
                >
                  <circle cx="2.5" cy="2.5" fill="currentColor" r="1.5" />
                  <circle
                    cx="9.5"
                    cy="9.5"
                    r="1.5"
                    stroke="currentColor"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M4 2.5h3.5a2 2 0 0 1 0 4h-3a2 2 0 0 0 0 4H8"
                    stroke="currentColor"
                    strokeDasharray="1.6 1.4"
                    strokeLinecap="round"
                    strokeWidth="1.2"
                  />
                </svg>
                Plan
              </span>
              <span
                className="block truncate font-medium text-[14px] text-foreground "
                title={shownTitle}
              >
                {shownTitle}
              </span>
            </span>
            <span className="flex h-5 shrink-0 items-center gap-2">
              <AnimatePresence initial={false} mode="wait">
                <motion.span
                  animate={{
                    opacity: 1,
                    transform: "translateY(0px)",
                    filter: "blur(0px)",
                  }}
                  className={cn(
                    "text-[12px] tabular-nums",
                    failed
                      ? "text-destructive "
                      : "text-muted-foreground "
                  )}
                  exit={{
                    opacity: 0,
                    transform: "translateY(-4px)",
                    filter: "blur(2px)",
                  }}
                  initial={{
                    opacity: 0,
                    transform: "translateY(4px)",
                    filter: "blur(2px)",
                  }}
                  key={status}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                >
                  {drafting ? <Shimmer>{status}</Shimmer> : status}
                </motion.span>
              </AnimatePresence>
              <ChevronRight
                aria-hidden="true"
                className={cn(
  "size-3.5 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
                  open && "rotate-90"
                )}
              />
            </span>
          </button>

          <Segments drafting={drafting} folded={!open} steps={steps} />

          {/* Grows to fit as steps are written, folds when the plan is done. */}
          <Collapse id={listId} open={open}>
            <ol className="relative px-4 pt-2 pb-2">
              {steps.map((step, i) => (
                <Row
                  filled={!drafting && i < reach}
                  index={i}
                  isLast={i === steps.length - 1}
                  key={step.id}
                  step={step}
                />
              ))}
            </ol>
            <Live
              drafting={drafting}
              failed={failed}
              finished={finished}
              steps={steps}
            />
          </Collapse>
        </div>
        <p aria-live="polite" className="sr-only">
          {status}
        </p>
      </div>
    </MotionConfig>
  );
}

/**
 * One segment per step. Together they read as one orange-to-rose bar; the
 * running segment carries a light that sweeps across it.
 */
function Segments({
  steps,
  drafting,
  folded,
}: {
  steps: PlanStep[];
  drafting: boolean;
  folded: boolean;
}) {
  const count = steps.length;
  if (drafting) {
    // One bar while the plan is written, so segments don't resize per step.
    return (
      <div
        aria-hidden="true"
        className={cn(
          "px-4 transition-[padding] duration-300",
          folded ? "pb-4" : "pb-1"
        )}
      >
        <span className="relative block h-1 overflow-hidden rounded-full bg-muted ">
          <Sweep />
        </span>
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex gap-1 px-4 transition-[padding] duration-300",
        folded ? "pb-4" : "pb-1"
      )}
    >
      {steps.map((step, i) => (
        <motion.span
          animate={{ opacity: 1 }}
          className="relative h-1 flex-1 overflow-hidden rounded-full bg-muted "
          initial={{ opacity: 0 }}
          key={step.id}
          transition={{ duration: 0.2 }}
        >
          <span
            className={cn(
              "absolute inset-0 rounded-full transition-[clip-path] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)]",
              step.status === "error"&& "bg-destructive",
              step.status === "done" || step.status === "error"
                ? "[clip-path:inset(0_0_0_0)]"
                : "[clip-path:inset(0_100%_0_0)]"
            )}
            style={{
              backgroundImage:
                step.status === "error"
                  ? undefined
                  : "linear-gradient(90deg, var(--primary), var(--primary))",
              backgroundSize: `${count * 100}% 100%`,
              backgroundPosition: `${count > 1 ? (i / (count - 1)) * 100 : 0}% 0`,
            }}
          />
          {step.status === "running" && !drafting ? <Sweep /> : null}
        </motion.span>
      ))}
    </div>
  );
}

const HEIGHT_SPRING = { type: "spring", duration: 0.35, bounce: 0 } as const;

/**
 * Animates to its content's measured height, so the card grows smoothly as
 * steps arrive instead of stepping a row at a time. Starts at auto so the
 * first render matches the server.
 */
function Collapse({
  open,
  id,
  children,
}: {
  open: boolean;
  id: string;
  children: ReactNode;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  useEffect(() => {
    const el = inner.current;
    if (!el) {
      return;
    }
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <motion.div
      animate={{ height: open ? height : 0, opacity: open ? 1 : 0 }}
      className="overflow-hidden"
      id={id}
      inert={!open}
      initial={false}
      transition={{ height: HEIGHT_SPRING, opacity: { duration: 0.2 } }}
    >
      <div ref={inner}>{children}</div>
    </motion.div>
  );
}

/**
 * One fixed line under the steps that says what is happening now. It swaps
 * its text in place, so the rows above never move.
 */
function Live({
  steps,
  drafting,
  finished,
  failed,
}: {
  steps: PlanStep[];
  drafting: boolean;
  finished: boolean;
  failed: boolean;
}) {
  const at = steps.findIndex((s) => s.status === "running");
  const running = at >= 0 ? steps[at] : undefined;
  let key = "idle";
  let text: ReactNode = null;
  if (drafting) {
    key = `draft-${steps.length}`;
    text = <Shimmer>{`Writing step ${Math.max(1, steps.length)}`}</Shimmer>;
  } else if (failed) {
    const stopped = steps.findIndex((s) => s.status === "error");
    key = "failed";
    text = (
      <span className="text-destructive ">
        Stopped at step {stopped + 1}
      </span>
    );
  } else if (finished) {
    key = "done";
    text = steps.length === 1 ? "Step done" : `All ${steps.length} steps done`;
  } else if (running) {
    key = `run-${running.id}`;
    text = (
      <>
        <span className="font-mono text-[11px] text-primary-ink tabular-nums ">
          {at + 1}
        </span>
        <Shimmer>{running.detail ?? running.title}</Shimmer>
      </>
    );
  }
  return (
    <div className="relative flex h-10 items-center overflow-hidden border-border border-t px-4 text-[12.5px] text-muted-foreground ">
      <AnimatePresence initial={false} mode="wait">
        <motion.span
          animate={{
            opacity: 1,
            transform: "translateY(0px)",
            filter: "blur(0px)",
          }}
          className="flex min-w-0 items-center gap-2 truncate"
          exit={{
            opacity: 0,
            transform: "translateY(-6px)",
            filter: "blur(2px)",
          }}
          initial={{
            opacity: 0,
            transform: "translateY(6px)",
            filter: "blur(2px)",
          }}
          key={key}
          transition={{ duration: 0.22, ease: EASE_OUT }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

/** An orange light that runs across the live segment, over and over. */
function Sweep() {
  return (
    <motion.span
      animate={{ transform: "translateX(100%)" }}
      className="absolute inset-y-0 left-0 w-full max-w-48 bg-gradient-to-r from-transparent via-primary to-transparent motion-reduce:hidden "
      initial={{ transform: "translateX(-100%)" }}
      transition={{
        duration: 1.1,
        ease: [0.65, 0, 0.35, 1],
        repeat: Number.POSITIVE_INFINITY,
        repeatDelay: 0.15,
      }}
    />
  );
}

/** Sweeps a highlight across text while it runs; off for reduced motion. */
function Shimmer({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const sweep = el.animate(
      [{ backgroundPosition: "100% 0" }, { backgroundPosition: "0% 0" }],
      { duration: 1800, iterations: Number.POSITIVE_INFINITY, easing: "linear" }
    );
    return () => sweep.cancel();
  }, []);
  return (
    <span
      className={cn(
        "bg-[length:250%_100%] bg-[position:100%_0] bg-clip-text text-transparent [--base:var(--muted-foreground)] [background-image:linear-gradient(90deg,var(--base)_40%,#fb923c_50%,var(--base)_60%)] dark:[--base:var(--muted-foreground)]",
        className
      )}
      ref={ref}
    >
      {children}
    </span>
  );
}

function Row({
  step,
  index,
  isLast,
  filled,
}: {
  step: PlanStep;
  index: number;
  isLast: boolean;
  /** The rail below this step is filled: the work has moved past it. */
  filled: boolean;
}) {
  const running = step.status === "running";
  return (
    <motion.li
      animate={{ opacity: 1, transform: "translateY(0px)" }}
      className="relative flex list-none items-start gap-3"
      data-state={step.status}
      initial={{ opacity: 0, transform: "translateY(4px)" }}
      style={{ minHeight: ROW }}
      transition={{ duration: 0.25, ease: EASE_OUT }}
    >
      {isLast ? null : (
        <>
          <span
            aria-hidden="true"
            className="absolute top-8 bottom-[-8px] left-[11.5px] w-px bg-[repeating-linear-gradient(to_bottom,#e4e4e7_0_3px,transparent_3px_6px)] dark:bg-[repeating-linear-gradient(to_bottom,#3f3f46_0_3px,transparent_3px_6px)]"
          />
          <span
            aria-hidden="true"
            className={cn(
  "absolute top-8 bottom-[-8px] left-[11.5px] w-px origin-top bg-gradient-to-b from-primary to-destructive transition-transform duration-500 ease-[cubic-bezier(0.77,0,0.175,1)] motion-reduce:transition-none ",
              filled ? "scale-y-100" : "scale-y-0"
            )}
          />
        </>
      )}
      <span className="relative z-10 mt-2 flex size-6 shrink-0 items-center justify-center">
        <Node index={index} status={step.status} />
      </span>
      <div className="min-w-0 flex-1 pt-[9px] pb-2">
        <p
          className={cn(
            "break-words text-[13.5px] leading-5 transition-colors duration-300",
            step.status === "pending"&& "text-muted-foreground ",
            running && "font-medium text-foreground ",
            step.status === "done"&& "text-foreground ",
            step.status === "error"&& "text-destructive "
          )}
        >
          {running ? (
            <Shimmer className="[--base:var(--foreground)] dark:[--base:var(--foreground)]">
              {step.title}
            </Shimmer>
          ) : (
            step.title
          )}
        </p>
      </div>
    </motion.li>
  );
}

/** The number, a ring that runs while the step does, then a drawn check. */
function Node({ status, index }: { status: PlanStepStatus; index: number }) {
  const arcId = useId();
  const shell =
    "absolute inset-0 flex items-center justify-center rounded-full transition-[opacity,background-color,box-shadow] duration-300";
  return (
    <>
      <span
        className={cn(
          shell,
  "bg-card font-medium text-[11px] tabular-nums ",
          status === "running"
            ? "text-primary-ink shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_10%,transparent)] ring-1 ring-ring/30 dark:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_12%,transparent),0_0_16px_color-mix(in_srgb,var(--primary)_25%,transparent)]"
            : "text-muted-foreground outline-dashed outline-1 outline-border -outline-offset-1 ",
          status === "done" || status === "error" ? "opacity-0" : "opacity-100"
        )}
      >
        {index + 1}
      </span>
      {status === "running" ? (
        <motion.svg
          animate={{ rotate: 360 }}
          aria-hidden="true"
          className="absolute inset-0 size-6 text-primary-ink "
          fill="none"
          transition={{
            duration: 0.9,
            ease: "linear",
            repeat: Number.POSITIVE_INFINITY,
          }}
          viewBox="0 0 24 24"
        >
          <defs>
            <linearGradient id={arcId} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0" />
              <stop offset="100%" stopColor="var(--primary)" />
            </linearGradient>
          </defs>
          <path
            d="M12 0.75A11.25 11.25 0 0 1 23.25 12"
            stroke={`url(#${arcId})`}
            strokeLinecap="round"
            strokeWidth="1.5"
          />
        </motion.svg>
      ) : null}
      <span
        className={cn(
          shell,
          status === "error"
            ? "bg-destructive text-background"
            : "bg-gradient-to-b from-primary to-primary text-primary-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_1px_3px_color-mix(in_srgb,var(--primary)_35%,transparent)] ",
          status === "done" || status === "error" ? "opacity-100" : "opacity-0"
        )}
      >
        {status === "error" ? (
          <X className="size-3" strokeWidth={3} />
        ) : (
          <svg
            aria-hidden="true"
            className="size-3"
            fill="none"
            viewBox="0 0 12 12"
          >
            <motion.path
              animate={{ pathLength: status === "done" ? 1 : 0 }}
              d="M2.5 6.2 5 8.6l4.5-5"
              initial={false}
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              transition={{ duration: 0.3, ease: EASE_OUT, delay: 0.1 }}
            />
          </svg>
        )}
      </span>
    </>
  );
}
