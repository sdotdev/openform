// The very first start: a taped box. Opening it lets the crew out, and then asks
// for the first AI. Later starts never show it, unless it is asked for in Settings.

import { disciplineLabel } from "@openform/crew";
import "@openform/crew/tokens.css";
import { Button } from "@openform/ui";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import "../../components/openform/box/box.css";
import { Sounds } from "../../components/openform/box/SoundToggle";
import { CREW, makeStage, OPENED, type Stage } from "../../components/openform/box/stage";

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
  useEffect(() => {
    if (!host.current) return;
    stage.current = makeStage(host.current, "first", still);
    stage.current?.play(0);
    return () => stage.current?.stop();
  }, [still]);
  const open = () => {
    if (step !== "shut") return;
    setStep("opening");
    // The crew has been seen, and the question comes.
    const asked = () => {
      setStep("open");
      stage.current?.raise();
    };
    if (stage.current) stage.current.play(OPENED, asked);
    else asked();
  };
  const up = step === "open";
  return (
    <div className="openform-box relative flex min-h-full flex-col items-center justify-end overflow-hidden">
      {/* The box is a second way to press the button below. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the button does it by keyboard. */}
      <div
        ref={host}
        className={`absolute inset-0 ${step === "shut" ? "cursor-pointer" : ""}`}
        onClick={open}
        onPointerMove={(e) => {
          // Near the box, which sits a little above the middle.
          const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - left - width / 2;
          const y = e.clientY - top - height * 0.45;
          stage.current?.near(Math.hypot(x, y) < height * 0.24);
        }}
        onPointerLeave={() => stage.current?.near(false)}
      />
      <Sounds className="absolute top-3 right-3" />
      {step !== "shut" && (
        <ul aria-label="Your crew" className="sr-only">
          {CREW.map((trade) => (
            <li key={trade}>{disciplineLabel[trade]}</li>
          ))}
        </ul>
      )}
      {up ? (
        <motion.div
          className="relative w-full"
          initial={still ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: still ? 0 : 0.45, delay: still ? 0 : 0.25 }}
        >
          {children}
        </motion.div>
      ) : (
        <div className="relative flex flex-col items-center gap-2 pb-[9vh]">
          {step === "shut" ? (
            <>
              <p className="mb-2 text-xl font-semibold tracking-tight">Your crew is inside</p>
              <Button
                size="lg"
                autoFocus
                onClick={open}
                onPointerEnter={() => stage.current?.near(true)}
                onPointerLeave={() => stage.current?.near(false)}
              >
                Open the box
              </Button>
            </>
          ) : (
            <p className="text-xl font-semibold tracking-tight">One agent for each part of your product</p>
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
