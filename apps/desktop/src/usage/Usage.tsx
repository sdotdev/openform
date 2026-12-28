// What is left of each AI plan, as graphs of dots. Shown only where there are
// numbers: openform must not make one up. In the preview they are samples and
// say so.
import {
  area,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  PixelField,
} from "@openform/ui";
import { GaugeIcon } from "lucide-react";
import { useMemo, useState } from "react";

export interface Limit {
  name: string;
  resets: string;
  /** What was left at each step, 0 to 100, past first and then the forecast. */
  left: number[];
  /** How many of the steps have happened. */
  past: number;
  /** A word for each day under the graph. */
  days: string[];
}
export interface UsageData {
  sample: boolean;
  limits: Limit[];
}

declare global {
  interface Window {
    __openformUsage?: UsageData;
  }
}

function Graph({ limit, ink }: { limit: Limit; ink: string }) {
  const [at, setAt] = useState<number>();
  const now = limit.past / limit.left.length;
  const density = useMemo(
    () =>
      area(
        limit.left.map((v) => v / 100),
        now,
      ),
    [limit, now],
  );
  const shown = at === undefined ? limit.past - 1 : at;
  const day = limit.days[Math.floor((shown / limit.left.length) * limit.days.length)];
  return (
    <section aria-label={limit.name} className="grid gap-2 rounded-2xl bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="font-medium">{limit.name}</h3>
        <p className="text-muted-foreground text-xs">{limit.resets}</p>
      </div>
      <p className="tabular-nums">
        <span className="font-semibold text-2xl">{limit.left[shown]}%</span>{" "}
        <span className="text-muted-foreground text-xs">
          {at === undefined ? "left now" : `${shown >= limit.past ? "expected" : "left"} on ${day}`}
        </span>
      </p>
      <div
        role="img"
        aria-label={`${limit.left[limit.past - 1]}% left now, about ${limit.left.at(-1)}% by the reset`}
        className={`relative h-28 ${ink}`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const i = Math.floor(((e.clientX - box.left) / box.width) * limit.left.length);
          setAt(Math.max(0, Math.min(limit.left.length - 1, i)));
        }}
        onPointerLeave={() => setAt(undefined)}
      >
        <PixelField density={density} cell={4} />
        <span className="absolute inset-y-0 w-px bg-muted-foreground" style={{ left: `${now * 100}%` }} />
        {at !== undefined && (
          <span
            className="absolute inset-y-0 w-px bg-foreground"
            style={{ left: `${(at / limit.left.length) * 100}%` }}
          />
        )}
      </div>
      <div aria-hidden="true" className="grid grid-flow-col text-center text-muted-foreground text-xs">
        {limit.days.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
    </section>
  );
}

export function Usage() {
  const data = window.__openformUsage;
  const [open, setOpen] = useState(false);
  if (!data) return null;
  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label="Usage" title="Usage" onClick={() => setOpen(true)}>
        <GaugeIcon aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Usage left</DialogTitle>
            <DialogDescription>
              {data.sample ? "Sample data. " : ""}Solid is what happened, faint is the forecast.
            </DialogDescription>
          </DialogHeader>
          {data.limits.map((limit, i) => (
            <Graph key={limit.name} limit={limit} ink={i ? "text-foreground/80" : "text-primary-ink"} />
          ))}
        </DialogContent>
      </Dialog>
    </>
  );
}
