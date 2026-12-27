import { Button } from "@openform/ui";
import type { DockviewApi } from "dockview-react";
import { useCallback, useSyncExternalStore } from "react";
import { hasOf, onStage, setStage, show, stageOf, stagesFor } from "./dock";
import type { SessionStore } from "./sessions/store";

/** Where the user is in the work: the few stages, in order. */
export function Stages({ dock, sessions }: { dock: DockviewApi; sessions: SessionStore | undefined }) {
  // Said on the key itself, so that a waiting agent is seen from every stage.
  const questions = useSyncExternalStore(
    useCallback((listener: () => void) => sessions?.subscribe(listener) ?? (() => {}), [sessions]),
    () => sessions?.getState().approvals.length ?? 0,
  );
  const subscribe = useCallback((listener: () => void) => onStage(dock, listener), [dock]);
  const current = useSyncExternalStore(subscribe, () => stageOf(dock));
  const stages = stagesFor(hasOf(dock));
  const here = stages.findIndex((s) => s.id === current);
  const next = stages[here + 1];
  return (
    <div className="ml-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      <nav aria-label="Stages" className="stages flex gap-px">
        {stages.map((stage, at) => (
          <button
            key={stage.id}
            type="button"
            aria-current={stage.id === current ? "step" : undefined}
            onClick={() => (stage.id === "agents" && questions ? show(dock, "session") : setStage(dock, stage.id))}
          >
            <span aria-hidden="true">{at + 1}</span>
            {/* One box, so that the name reads as one phrase. */}
            <em className="not-italic">
              {stage.title}
              {stage.id === "agents" && questions > 0 && (
                <strong className="text-status-warn">
                  , {questions} {questions === 1 ? "question" : "questions"}
                </strong>
              )}
            </em>
          </button>
        ))}
      </nav>
      <p className="hidden text-muted-foreground xl:block">{stages[here]?.says}</p>
      {next && (
        <Button variant="outline" size="sm" onClick={() => setStage(dock, next.id)}>
          Next: {next.title}
        </Button>
      )}
    </div>
  );
}
