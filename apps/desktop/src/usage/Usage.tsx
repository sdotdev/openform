// What is left of each AI plan, as graphs of dots. Shown only where there are
// numbers: openform must not make one up. In the preview they are samples and
// say so. A short look hangs from the header; the whole of it is in Settings.
import { area, Button, PixelField, Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@openform/ui";
import { ArrowRightIcon, GaugeIcon } from "lucide-react";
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

const INK = ["text-primary-ink", "text-foreground/80"];

function useArea(limit: Limit) {
  const now = limit.past / limit.left.length;
  return {
    now,
    density: useMemo(
      () =>
        area(
          limit.left.map((v) => v / 100),
          now,
        ),
      [limit, now],
    ),
  };
}

function Short({ limit, ink }: { limit: Limit; ink: string }) {
  const { density } = useArea(limit);
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1">
      <span className="font-medium">{limit.name}</span>
      <span className="text-muted-foreground text-xs tabular-nums">
        <span className="text-foreground">{limit.left[limit.past - 1]}%</span> left · {limit.resets.toLowerCase()}
      </span>
      <div className={`col-span-2 h-9 ${ink}`}>
        <PixelField density={density} cell={3} arrive={500} />
      </div>
    </div>
  );
}

/** The icon in the header. Resting the pointer on it, or pressing it, shows what is left. */
export function Usage({ onMore }: { onMore: () => void }) {
  const data = window.__openformUsage;
  const [open, setOpen] = useState(false);
  if (!data) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={120}
        closeDelay={180}
        render={<Button variant="ghost" size="icon-sm" aria-label="Usage" />}
      >
        <GaugeIcon aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-3 rounded-2xl p-3">
        <PopoverTitle className="flex items-baseline justify-between">
          Usage left
          {data.sample && <span className="font-normal text-muted-foreground text-xs">Sample data</span>}
        </PopoverTitle>
        {data.limits.map((limit, i) => (
          <Short key={limit.name} limit={limit} ink={INK[i % 2]!} />
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="justify-between rounded-lg"
          onClick={() => {
            setOpen(false);
            onMore();
          }}
        >
          See more in AI connections
          <ArrowRightIcon aria-hidden />
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function Graph({ limit, ink }: { limit: Limit; ink: string }) {
  const [at, setAt] = useState<number>();
  const { now, density } = useArea(limit);
  const shown = at === undefined ? limit.past - 1 : at;
  const day = limit.days[Math.floor((shown / limit.left.length) * limit.days.length)];
  return (
    <section aria-label={limit.name} className="pixel-card grid gap-2 rounded-2xl bg-card p-4">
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

/** The whole of it, at the head of Settings, AI connections. */
export function UsageCards() {
  const data = window.__openformUsage;
  if (!data) return null;
  return (
    <section aria-labelledby="usage" className="mb-10">
      <h2 id="usage" className="font-semibold text-base">
        Usage left
      </h2>
      <p className="mt-1 mb-5 text-muted-foreground">
        {data.sample ? "Sample data. " : ""}Solid is what happened, faint is the forecast.
      </p>
      <div className="grid gap-2 lg:grid-cols-2">
        {data.limits.map((limit, i) => (
          <Graph key={limit.name} limit={limit} ink={INK[i % 2]!} />
        ))}
      </div>
    </section>
  );
}
