// What the product is made of, and how far each area is. A row opens for the rest.
import type { Area } from "@openform/contracts";
import { ChevronRight as ChevronRightIcon } from "@openform/ui/icons";
import { useProject } from "../../context";
import { STAGE, stageOf } from "./areas";
import { PartLinks } from "./Links";

const TONE = { none: "text-muted-foreground", listed: "text-status-warn", modelled: "text-foreground" } as const;

export function Breakdown({ areas }: { areas: Area[] }) {
  const { project } = useProject().opened;
  return (
    <ul className="rounded-2xl bg-card p-2">
      {areas.map((area) => {
        const { stage, missing } = stageOf(area, project);
        return (
          <li key={area.name}>
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 hover:bg-muted">
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
                <span className="min-w-0 flex-1 font-medium break-words">{area.name}</span>
                <span className={`shrink-0 text-xs ${TONE[stage]}`}>{STAGE[stage]}</span>
              </summary>
              <div className="space-y-1 pr-2 pb-2 pl-8 break-words">
                <p>{area.what}</p>
                {area.open && <p className="text-muted-foreground">To decide: {area.open}</p>}
                {missing.map((what) => (
                  <p key={what} className="text-muted-foreground">
                    {what}
                  </p>
                ))}
                <div className="-ml-2">
                  <PartLinks names={area.parts} />
                </div>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
