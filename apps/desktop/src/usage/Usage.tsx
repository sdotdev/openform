// What is left of each AI plan, from what the programs themselves have reported.
// Where none has, nothing is shown: openform must not make a number up.
import type { ConnectionSetup } from "@openform/contracts";
import { Button, Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@openform/ui";
import { ArrowRight as ArrowRightIcon, Gauge as GaugeIcon } from "@openform/ui/icons";
import { useState } from "react";
import { useConnections } from "../connections/store";
import { when } from "../connections/words";
import type { OnBatch } from "../crew";
import type { Ask } from "../session";

/** The limits that are known and still running, one for each program's window. */
export function limits(list: ConnectionSetup[] | undefined, now = Date.now()) {
  return (list ?? []).flatMap((c) =>
    (c.usage?.windows ?? []).flatMap((w) =>
      w.used_percent === undefined || (w.resets && Date.parse(w.resets) <= now)
        ? []
        : [
            {
              key: `${c.provider} ${w.name}`,
              name: `${c.title}, ${w.name}`,
              left: Math.round(Math.min(100, Math.max(0, 100 - w.used_percent))),
              resets: w.resets,
            },
          ],
    ),
  );
}

export function Limits({ of }: { of: ReturnType<typeof limits> }) {
  return (
    <ul className="grid gap-3">
      {of.map((l) => (
        <li key={l.key} className="grid gap-1">
          <p className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-medium">{l.name}</span>
            <span className="text-muted-foreground text-xs tabular-nums">
              <span className="text-foreground">{l.left}%</span> left
              {l.resets && ` · resets ${when(l.resets)}`}
            </span>
          </p>
          <progress aria-label={`${l.name}: ${l.left}% left`} className="h-2 w-full" value={l.left} max={100} />
        </li>
      ))}
    </ul>
  );
}

/** The gauge in the header. Resting the pointer on it, or pressing it, shows what is left. */
export function Usage({ ask, onBatch, onMore }: { ask: Ask; onBatch: OnBatch; onMore: () => void }) {
  const known = limits(useConnections(ask, onBatch).list);
  const [open, setOpen] = useState(false);
  if (!known.length) return null;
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
        <PopoverTitle>Usage left</PopoverTitle>
        <Limits of={known} />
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
