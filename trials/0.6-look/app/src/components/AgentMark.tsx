/*
  A plain shape and colour per discipline. It is a stand-in only:
  Crew visuals owns the characters (see CrewSlot).
*/
import { cn } from "cn"
import { AGENTS, type AgentId } from "@/lib/sample-data"

const SHAPES = {
  square: <rect x="2" y="2" width="12" height="12" rx="3" />,
  triangle: (
    <path d="M8 2 14.5 13.5h-13Z" strokeWidth="1.5" strokeLinejoin="round" />
  ),
  hexagon: <path d="M8 1 14 4.5v7L8 15 2 11.5v-7Z" />,
  circle: <circle cx="8" cy="8" r="6.5" />,
  diamond: <path d="M8 1 15 8 8 15 1 8Z" />,
}

const COLOURS: Record<AgentId, string> = {
  lead: "text-agent-lead",
  mechanical: "text-agent-mechanical",
  code: "text-agent-code",
  electronics: "text-agent-electronics",
  design: "text-agent-design",
}

export function AgentMark({
  id,
  className,
}: {
  id: AgentId
  className?: string
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="0"
      className={cn("size-3.5 shrink-0", COLOURS[id], className)}
    >
      {SHAPES[AGENTS[id].shape]}
    </svg>
  )
}

export function AgentName({ id }: { id: AgentId }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <AgentMark id={id} />
      <span className="font-medium">{AGENTS[id].name}</span>
    </span>
  )
}
