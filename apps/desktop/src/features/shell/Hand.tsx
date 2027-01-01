// A cursor of an agent that is shown putting something in.
import { AgentCharacter } from "@openform/crew";
import { MousePointer } from "@openform/ui/icons";
import { useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import type { Role } from "./activity";

/** How fast a hand closes on where it is sent: what is left halves this many times a second. */
const PACE = 10;

/** `held` while it has hold of what it moves: it is then right on it, with no glide. */
type Props = { x: number; y: number; held?: boolean | undefined; agent: Role; words: string };

export function Hand({ x, y, held, agent, words }: Props) {
  const node = useRef<HTMLDivElement>(null);
  const to = useRef({ x, y, held });
  to.current = { x, y, held };
  const still = useReducedMotion() ?? false;

  // It glides after where it is sent, at the same pace on any screen.
  useLayoutEffect(() => {
    // It comes in from below and to the side.
    const at = { x: to.current.x - (still ? 0 : 90), y: to.current.y + (still ? 0 : 120) };
    let before = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const left = still || to.current.held ? 0 : 2 ** ((-PACE * Math.max(0, now - before)) / 1000);
      before = Math.max(before, now);
      at.x = to.current.x + (at.x - to.current.x) * left;
      at.y = to.current.y + (at.y - to.current.y) * left;
      if (node.current) node.current.style.translate = `${at.x}px ${at.y}px`;
      frame = requestAnimationFrame(step);
    };
    step(before);
    return () => cancelAnimationFrame(frame);
  }, [still]);

  return (
    <div ref={node} aria-hidden data-testid="agent-hand" className="absolute top-0 left-0 text-primary">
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
