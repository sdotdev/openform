// The large pixel picture that stands in a corner of a view, behind what is in
// it, so that every screen says which it is in openform's own hand.
import { horizon, PixelField, type SpriteName, sketch } from "@openform/ui";
import { useMemo } from "react";

const HORIZON = horizon(0.4, 0.5, 0.45);

export function Scene({ name }: { name: SpriteName }) {
  const density = useMemo(() => sketch(name, 0.95), [name]);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute right-0 bottom-0 -z-10 h-72 w-96 max-w-full">
      <div className="absolute inset-0 text-primary/45 dark:text-primary/60">
        <PixelField density={HORIZON} cell={4} solid />
      </div>
      {/* 192px: sixteen of the drawing's dots, each three of the field's. */}
      <div className="absolute right-8 bottom-10 size-48 text-primary/55 dark:text-primary-ink/55">
        <PixelField density={density} cell={4} arrive={700} />
      </div>
    </div>
  );
}
