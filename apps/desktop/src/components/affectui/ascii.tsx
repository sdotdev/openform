// openform's own: the turning mark of the parts below, in the characters of the glow
// round the workspace (features/shell/AsciiGlow).
import { useEffect, useState } from "react";

const FRAMES = "·:-=+*#*+=-:";

export function AsciiSpinner() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const again = setInterval(() => setTick((t) => t + 1), 120);
    return () => clearInterval(again);
  }, []);
  return (
    <span aria-hidden className="inline-block w-[1ch] shrink-0 text-center font-mono text-primary">
      {FRAMES[tick % FRAMES.length]}
    </span>
  );
}
