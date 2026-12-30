// The line from the request down to an agent. A pulse runs along it while the agent works.
// The idea is affectUI's Agent Team (https://www.affectui.com/components/agent-team), in characters.
import { useEffect, useState } from "react";

export function Branch({ end, working }: { end: boolean; working: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!working || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const again = setInterval(() => setTick((t) => t + 1), 140);
    return () => clearInterval(again);
  }, [working]);
  const wire = Array.from({ length: 3 }, (_, at) => (working && (tick - at + 600) % 5 < 2 ? "▸" : "─")).join("");
  return (
    <span aria-hidden className="relative w-[4ch] shrink-0 self-stretch overflow-hidden font-mono text-sm leading-5">
      <span
        className={`absolute left-[0.5ch] w-px bg-current ${end ? "top-0 h-[22px]" : "inset-y-0"} ${working ? "text-primary" : "text-muted-foreground/50"}`}
      />
      <span
        className={`absolute top-3 left-[0.5ch] whitespace-pre ${working ? "text-primary" : "text-muted-foreground/60"}`}
      >
        {wire}
      </span>
    </span>
  );
}
