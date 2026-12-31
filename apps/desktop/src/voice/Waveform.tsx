// The bars that swell with the voice.
import { motion, useReducedMotion } from "motion/react";

export const BARS = 32;

export function Waveform({ levels }: { levels: readonly number[] }) {
  const still = useReducedMotion();
  return (
    <span aria-hidden className="flex h-6 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden">
      {Array.from({ length: BARS }, (_, at) => (
        <motion.span
          // biome-ignore lint/suspicious/noArrayIndexKey: the bars have nothing but their place
          key={at}
          className="h-full w-1 shrink-0 rounded-full bg-primary"
          animate={{ scaleY: Math.max(0.12, levels[at] ?? 0) }}
          transition={still ? { duration: 0 } : { duration: 0.08 }}
        />
      ))}
    </span>
  );
}
