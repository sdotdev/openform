import {
  CheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  ClockIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { cn } from "cn"

const TONES = {
  ok: ["bg-status-ok-soft text-status-ok", CheckIcon],
  warn: ["bg-status-warn-soft text-status-warn", ClockIcon],
  clash: ["bg-status-clash-soft text-status-clash", TriangleAlertIcon],
  info: ["bg-status-info-soft text-status-info", CircleDotIcon],
  idle: ["bg-muted text-muted-foreground", CircleDashedIcon],
} as const

/** Status is always a word and an icon, never colour alone. */
export function Status({
  tone,
  children,
  className,
}: {
  tone: keyof typeof TONES
  children: React.ReactNode
  className?: string
}) {
  const [style, Icon] = TONES[tone]
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        style,
        className
      )}
    >
      <Icon aria-hidden className="size-3" />
      {children}
    </span>
  )
}
