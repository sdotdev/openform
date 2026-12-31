// "Surprise me": a claw takes drawings out of a box and picks one. What it picks is one of
// the examples that come with openform, so no AI is asked and nothing is spent.

import { Button, Dialog, DialogContent, DialogTitle } from "@openform/ui";
import { useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import "../../components/openform/box/box.css";
import { Sounds } from "../../components/openform/box/SoundToggle";
import { CHOSEN, EXAMPLES, type Example, makeStage, type Stage, SURPRISED } from "../../components/openform/box/stage";

const LAST = "openform.surprised";

/** Any of them but the one that came last. */
function choose(): Example {
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST);
  } catch {
    // Nothing can be kept here: then any of them.
  }
  const rest = EXAMPLES.filter((e) => e.key !== last);
  return rest[Math.floor(Math.random() * rest.length)] ?? EXAMPLES[0];
}

export default function Surprise({
  onPicked,
  onClose,
}: {
  onPicked: (example: Example["key"]) => void;
  onClose: () => void;
}) {
  const [chosen] = useState(choose);
  // Kept only once it is on screen: React may start a first drawing again, which would then pick another.
  useEffect(() => {
    try {
      localStorage.setItem(LAST, chosen.key);
    } catch {
      // As above.
    }
  }, [chosen]);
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
        later.current = setTimeout(() => make.current(chosen.key), 1200);
      };
      const made = makeStage(node, "surprise", still, chosen.key);
      stage.current = made;
      // The words wait for the picture's own clock: on a slow computer it runs behind a timer's.
      if (made)
        made.play(CHOSEN, () => {
          setPicked(true);
          made.play(SURPRISED, finish);
        });
      else finish();
      return () => {
        clearTimeout(later.current);
        stage.current?.stop();
      };
    },
    [still, chosen],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* All below the title bar is the scene: no card, no edge. */}
      <DialogContent
        showCloseButton={false}
        className="openform-box top-12 left-0 block h-[calc(100vh-3rem)] max-h-none w-screen max-w-none translate-x-0 translate-y-0 rounded-none border-0 bg-background p-0 shadow-none ring-0 before:hidden sm:max-w-none"
      >
        <div ref={host} className="absolute inset-0" />
        <Sounds className="absolute top-3 right-3 z-10" />
        <div className="relative grid justify-items-center gap-1 pt-6">
          <DialogTitle className="text-2xl" aria-live="polite">
            {picked ? `${chosen.said} Making it now` : "Let us see what is in here"}
          </DialogTitle>
          <p className="text-muted-foreground">
            {picked ? `${chosen.is} No AI is used.` : "Picking one of the drawings"}
          </p>
        </div>
        <Button
          className="absolute bottom-6 left-1/2 -translate-x-1/2"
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
