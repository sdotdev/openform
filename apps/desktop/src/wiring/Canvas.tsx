// The sheet that the drawing stands on. It fills the room it has, with the drawing
// in the middle and as large as fits, and the buttons that change its size over it.

import { Button } from "@openform/ui";
import { MaximizeIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";

/** How small and how large "fit" goes: the words stay readable, and a small circuit is not blown up. */
const FIT = [0.75, 1.6] as const;
const ALL = [0.6, 2] as const;
const within = (n: number, [least, most]: readonly [number, number]) => Math.min(most, Math.max(least, n));

export function Canvas({
  width,
  height,
  holder,
  children,
}: {
  width: number;
  height: number;
  holder: Ref<HTMLElement>;
  children: (zoom: number | undefined) => ReactNode;
}) {
  const room = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<number>();
  const [own, setOwn] = useState<number>();
  useEffect(() => {
    const box = room.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (!box.clientWidth || !box.clientHeight) return;
      // The margin around the sheet and around the drawing.
      setFit(within(Math.min((box.clientWidth - 40) / (width + 16), (box.clientHeight - 80) / (height + 16)), FIT));
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(box);
    return () => resized.disconnect();
  }, [width, height]);
  const zoom = own ?? fit;
  const step = (by: number) => setOwn(within((zoom ?? 1) * by, ALL));
  return (
    <div ref={room} className="relative mt-2 min-h-96 flex-1">
      <section
        ref={holder}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it.
        tabIndex={0}
        aria-label="Drawing of the wiring"
        data-show="drawing"
        className="paper absolute inset-0 flex overflow-auto rounded-lg border p-3"
      >
        <div className="m-auto pb-9">{children(zoom)}</div>
      </section>
      <div className="absolute right-3 bottom-3 flex gap-0.5 rounded-lg border bg-popover p-0.5 shadow-md">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" title="Zoom out" onClick={() => step(1 / 1.2)}>
          <ZoomOutIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" title="Zoom in" onClick={() => step(1.2)}>
          <ZoomInIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Fit the drawing"
          title="Fit the drawing"
          onClick={() => setOwn(undefined)}
        >
          <MaximizeIcon />
        </Button>
      </div>
    </div>
  );
}
