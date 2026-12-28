// The agent's cursor: it goes to the tab that the agent opens, and then to what
// it shows there, so that the user sees who moved the screen.
import "@openform/crew/crew.css";
import { AgentCharacter } from "@openform/crew";
import { MousePointer2Icon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { type Shown, viewOf } from "./shown";
import { groupOf } from "./views";

const STEP_MS = 550;
const STAYS_MS = 2_500;

/** Where the cursor goes, one after the other, by the `data-show` of what is there. */
export function stopsOf(shown: ReturnType<Shown["state"]>["asked"]) {
  if (!shown) return [];
  const { show } = shown;
  const view = viewOf(show);
  if (!view) return [];
  const last = show.wire
    ? "drawing"
    : show.material
      ? `material-${show.material}`
      : show.run
        ? "run"
        : view === "view3d"
          ? "model"
          : undefined;
  return [`tab-${groupOf(view).id}`, ...(last ? [last] : [])];
}

export function AgentCursor({ shown }: { shown: Shown }) {
  const { asked } = useSyncExternalStore(shown.subscribe, shown.state);
  const [at, setAt] = useState<{ x: number; y: number }>();
  useEffect(() => {
    const stops = stopsOf(asked);
    const timers = stops.map((stop, i) =>
      setTimeout(
        () => {
          const found = document.querySelector(`[data-show="${CSS.escape(stop)}"]`);
          if (!found) return;
          const { left, top, width, height } = found.getBoundingClientRect();
          setAt({ x: left + width / 2, y: top + Math.min(height / 2, 160) });
        },
        // The first is there at once, the rest after the view was drawn.
        i * STEP_MS + 30,
      ),
    );
    if (stops.length) timers.push(setTimeout(() => setAt(undefined), stops.length * STEP_MS + STAYS_MS));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [asked]);
  if (!at) return null;
  return (
    <div
      aria-hidden
      data-testid="agent-cursor"
      className="pointer-events-none fixed top-0 left-0 z-50 text-primary transition-transform duration-500 ease-out motion-reduce:transition-none"
      style={{ transform: `translate(${at.x}px, ${at.y}px)` }}
    >
      <MousePointer2Icon className="size-5 fill-current drop-shadow" />
      <span className="absolute top-3 left-3">
        <AgentCharacter discipline="chat" status="working" size={28} />
      </span>
    </div>
  );
}
