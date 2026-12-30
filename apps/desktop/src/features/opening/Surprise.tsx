// "Surprise me": a hand takes drawings out of a box and picks one. What it picks is the
// example that comes with openform, so no AI is asked and nothing is spent.

import { Button, Dialog, DialogContent, DialogTitle } from "@openform/ui";
import { useReducedMotion } from "motion/react";
import { useCallback, useRef, useState } from "react";
import "../../components/openform/box/box.css";
import { makeStage, type Stage } from "../../components/openform/box/stage";

export default function Surprise({ onPicked, onClose }: { onPicked: () => void; onClose: () => void }) {
  const still = useReducedMotion() ?? false;
  const [picked, setPicked] = useState(false);
  const stage = useRef<Stage>(undefined);
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  const make = useRef(onPicked);
  make.current = onPicked;
  // The dialog draws its content after its first commit, so the box starts when its place is there.
  const host = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      const finish = () => {
        setPicked(true);
        later.current = setTimeout(() => make.current(), 2200);
      };
      stage.current = makeStage(node, "surprise", still);
      if (stage.current) stage.current.play(6.4, finish);
      else finish();
      return () => {
        clearTimeout(later.current);
        stage.current?.stop();
      };
    },
    [still],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="openform-box flex h-[min(44rem,92vh)] w-[min(60rem,94vw)] max-w-none flex-col items-center gap-2 sm:max-w-none"
      >
        <DialogTitle className="text-2xl" aria-live="polite">
          {picked ? "A robot arm! Making it now" : "Let us see what is in here"}
        </DialogTitle>
        <p className="text-muted-foreground">
          {picked ? "The example desk arm. No AI is used." : "Picking one of the drawings"}
        </p>
        <div ref={host} className="min-h-0 w-full flex-1" />
        <Button
          variant="ghost"
          onClick={() => {
            clearTimeout(later.current);
            onClose();
          }}
        >
          Cancel
        </Button>
      </DialogContent>
    </Dialog>
  );
}
