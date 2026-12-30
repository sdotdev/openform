// The very first start: a taped box. Opening it lets the crew out, and then asks
// for the first AI. Later starts never show it, unless it is asked for in Settings.

import { AgentCharacter, type Trade } from "@openform/crew";
import { Button } from "@openform/ui";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import "@openform/crew/tokens.css";
import "@openform/crew/crew.css";
import "../../components/openform/box/box.css";
import { makeStage, type Stage } from "../../components/openform/box/stage";

const CREW: Trade[] = ["mechanical", "electronics", "firmware", "lead", "software", "brand", "packaging", "tester"];

export default function Opening({
  children,
  status,
  onSkip,
}: {
  /** What is asked once the box is open. */
  children: ReactNode;
  status: string;
  onSkip: () => void;
}) {
  const still = useReducedMotion() ?? false;
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage>(undefined);
  const [step, setStep] = useState<"shut" | "opening" | "open">("shut");
  const [width, setWidth] = useState(880);
  useEffect(() => {
    if (!host.current) return;
    setWidth(host.current.clientWidth);
    stage.current = makeStage(host.current, "first", still);
    stage.current?.play(0);
    return () => stage.current?.stop();
  }, [still]);
  useEffect(() => {
    if (step !== "opening") return;
    // The crew has been seen, and the question comes.
    const later = setTimeout(() => setStep("open"), still ? 0 : 2900);
    return () => clearTimeout(later);
  }, [step, still]);
  const open = () => {
    if (step !== "shut") return;
    setStep("opening");
    stage.current?.play(1.6);
  };
  const out = step !== "shut";
  const up = step === "open";
  const gap = Math.min(92, (width - 40) / CREW.length);
  return (
    <div className="paper openform-box flex min-h-full flex-col items-center overflow-x-hidden">
      <div
        className={`relative w-full shrink-0 transition-[height] duration-700 ease-in-out motion-reduce:transition-none ${up ? "h-64" : "h-[min(30rem,70vh)]"}`}
      >
        {/* The box is a second way to press the button below. */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the button does it by keyboard. */}
        <div
          ref={host}
          className={`absolute inset-x-0 bottom-0 ${up ? "top-14" : "top-0"} ${out ? "" : "cursor-pointer"}`}
          onClick={open}
        />
        {out && (
          <ul aria-label="Your crew" className="pointer-events-none absolute inset-0">
            {CREW.map((trade, i) => {
              const side = i - (CREW.length - 1) / 2;
              return (
                <motion.li
                  key={trade}
                  className="absolute left-1/2 -ml-7"
                  initial={still ? false : { x: 0, top: "62%", scale: 0, opacity: 0 }}
                  animate={{
                    x: side * gap,
                    top: up ? "2%" : `${6 + side * side * 1.5}%`,
                    scale: up ? 0.8 : 1,
                    opacity: 1,
                  }}
                  transition={
                    still
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 140, damping: 15, delay: up ? 0 : 0.75 + i * 0.11 }
                  }
                >
                  <AgentCharacter discipline={trade} status="ready" size={56} label={trade} />
                </motion.li>
              );
            })}
          </ul>
        )}
      </div>
      {up ? (
        <motion.div
          className="w-full"
          initial={still ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: still ? 0 : 0.45, delay: still ? 0 : 0.25 }}
        >
          {children}
        </motion.div>
      ) : (
        <div className="flex flex-col items-center gap-2 pb-8">
          {step === "shut" ? (
            <Button size="lg" autoFocus onClick={open}>
              Open the box
            </Button>
          ) : (
            <p className="text-lg font-medium">Meet your crew</p>
          )}
          <Button id="look-around" variant="link" className="text-muted-foreground" onClick={onSkip}>
            Skip
          </Button>
          <p id="status" role="status" className="sr-only">
            {status}
          </p>
        </div>
      )}
    </div>
  );
}
