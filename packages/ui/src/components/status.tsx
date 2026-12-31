import { cn } from "cn";
import {
  Check as CheckIcon,
  CircleDashed as CircleDashedIcon,
  CircleDot as CircleDotIcon,
  Clock as ClockIcon,
  Lock as LockIcon,
  TriangleAlert as TriangleAlertIcon,
} from "../icons";

const TONES = {
  ok: ["bg-status-ok-soft text-status-ok", CheckIcon],
  warn: ["bg-status-warn-soft text-status-warn", ClockIcon],
  clash: ["bg-status-clash-soft text-status-clash", TriangleAlertIcon],
  info: ["bg-status-info-soft text-status-info", CircleDotIcon],
  locked: ["bg-status-warn-soft text-status-warn", LockIcon],
  idle: ["bg-muted text-muted-foreground", CircleDashedIcon],
} as const;

/** Status is always a word and an icon, never colour alone. */
export type Tone = keyof typeof TONES;

export function Status({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  const [style, Icon] = TONES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        style,
        className,
      )}
    >
      <Icon aria-hidden className="size-3" />
      {children}
    </span>
  );
}
