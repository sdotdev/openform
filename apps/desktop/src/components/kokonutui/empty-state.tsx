// @ts-nocheck: from a component registry, which does not use our stricter options.
// openform: the header bar is left out where no label is given.
"use client";

/**
 * @author: @kokonutui
 * @description: Empty State
 * @version: 1.0.0
 * @date: 2026-11-08
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 */

// Edited for openform:
// - the count in the header is shown only where one is given: openform must not show a made-up one
// - the made-up projects, GitHub import and renaming removed: the buttons are passed in
// - palette classes and hex colours replaced by theme tokens
// - the drawing of fanned cards replaced by openform's box in pixel art

import { Plus } from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { cube, PixelField } from "@openform/ui";
import { cn } from "@openform/ui/lib/utils";
import { type ComponentProps, type ReactNode } from "react";

export interface EmptyStateProps extends Omit<ComponentProps<"div">, "title"> {
  title: string;
  description: string;
  /** What the header counts, such as "Projects". */
  label?: string;
  count?: number;
  /** The buttons under the words. */
  actions?: ReactNode;
  /** Lifts the card in the drawing, such as while the main button is pointed at. */
  primed?: boolean;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const MORPH = { type: "spring", stiffness: 380, damping: 34 } as const;

export default function EmptyState({
  title,
  description,
  label,
  count,
  actions,
  primed = false,
  className,
  ...props
}: EmptyStateProps) {
  return (
    <MotionConfig reducedMotion="user">
      <div
        {...props}
        className={cn(
          "pixel-card flex w-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground",
          className,
        )}
      >
        {label && (
          <div className="flex h-14 items-center gap-1.5 border-border border-b px-4 font-medium text-[14px]">
            {label}
            {count !== undefined && <span className="text-muted-foreground tabular-nums">{count}</span>}
          </div>
        )}
        <div className="flex flex-col items-center justify-center px-8 py-8 text-center">
          <Drawing primed={primed} />
          <motion.div animate="shown" initial="hidden" transition={{ staggerChildren: 0.05, delayChildren: 0.1 }}>
            <motion.p className="mt-6 font-semibold text-[17px] tracking-tight" variants={REVEAL}>
              {title}
            </motion.p>
            <motion.p className="mx-auto mt-1 max-w-[260px] text-[13.5px] text-muted-foreground leading-snug" variants={REVEAL}>
              {description}
            </motion.p>
            {actions && (
              <motion.div className="mt-5 flex flex-wrap items-center justify-center gap-2" variants={REVEAL}>
                {actions}
              </motion.div>
            )}
          </motion.div>
        </div>
      </div>
    </MotionConfig>
  );
}

const REVEAL = {
  hidden: { opacity: 0, y: 6, filter: "blur(2px)" },
  shown: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.3, ease: EASE_OUT },
  },
};

/** openform's box in dots, with a plus to say that something goes here. */
function Drawing({ primed }: { primed: boolean }) {
  return (
    <motion.div animate={{ y: primed ? -5 : 0 }} transition={MORPH} className="relative h-[108px] w-[150px] text-primary-ink">
      <PixelField density={cube} cell={4} />
      <span className="absolute top-0 right-2 flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <Plus aria-hidden="true" className="size-4" />
      </span>
    </motion.div>
  );
}
