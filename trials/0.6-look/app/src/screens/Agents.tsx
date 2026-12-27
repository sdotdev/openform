import { AgentMark } from "@/components/AgentMark"
import { CrewSlot } from "@/components/CrewSlot"
import { Status } from "@/components/Status"
import { AGENTS, type AgentId } from "@/lib/sample-data"

const STATE: Record<AgentId, ["info" | "warn" | "idle", string]> = {
  lead: ["info", "Working"],
  mechanical: ["info", "Working"],
  code: ["warn", "Waiting for you"],
  electronics: ["idle", "Idle"],
  design: ["idle", "Idle"],
}

export default function Agents() {
  return (
    <div className="grid h-full min-h-[480px] grid-cols-[320px_1fr]">
      <section
        aria-labelledby="crew-title"
        className="overflow-auto border-r bg-surface p-3"
      >
        <h1 id="crew-title" className="text-lg font-semibold">
          Agents
        </h1>
        <p className="text-muted-foreground">
          Three run at once. Others wait their turn.
        </p>
        <ul className="mt-3 divide-y">
          {(Object.keys(AGENTS) as AgentId[]).map((id) => (
            <li key={id} className="flex gap-3 py-3">
              <AgentMark id={id} className="mt-0.5 size-5" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center justify-between gap-2">
                  <span className="font-medium">{AGENTS[id].name}</span>
                  <Status tone={STATE[id][0]}>{STATE[id][1]}</Status>
                </p>
                <p>{AGENTS[id].task}</p>
                <p className="text-xs text-muted-foreground">
                  {AGENTS[id].model}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <CrewSlot title="Agent map" className="m-3">
        The map, its list view, the timeline and the characters come from the
        Crew visuals package. It is not connected yet.
      </CrewSlot>
    </div>
  )
}
