// A cursor of an agent that is shown putting something in.
import { AgentCharacter } from "@openform/crew";
import { MousePointer } from "@openform/ui/icons";
import type { Role } from "./activity";

export function Hand({ x, y, agent, words }: { x: number; y: number; agent: Role; words: string }) {
  return (
    <div
      aria-hidden
      data-testid="agent-hand"
      className="absolute top-0 left-0 text-primary"
      style={{ translate: `${x}px ${y}px` }}
    >
      <MousePointer className="size-5 fill-current drop-shadow" />
      <span className="absolute top-3 left-3 flex items-center gap-1">
        <AgentCharacter discipline={agent} status="working" size={24} />
        <span className="max-w-44 truncate rounded-full bg-primary px-2 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground shadow">
          {words}
        </span>
      </span>
    </div>
  );
}
