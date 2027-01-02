// Two ways to look into the product: cut the picture open, or move the pieces
// apart. Neither changes the project.

import { Button, Label } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { Check as CheckIcon, Scissors as ScissorsIcon } from "@openform/ui/icons";
import { useId } from "react";
import type { CutAt, Section } from "./scene";

export interface Looking {
  way: "whole" | "section" | "apart" | "through";
  section: Section;
  apart: number;
}

export const WHOLE: Looking = {
  way: "whole",
  section: { across: "depth", share: 0.5, other: false },
  apart: 0.5,
};

// Orange is for the main action, and this is none.
export const PRESSED = "aria-pressed:border-status-info aria-pressed:text-status-info";

const ACROSS = { width: "the width", height: "the height", depth: "the depth" };

const mm = (length: number) => `${Number(length.toFixed(1))} mm`;

export const cutText = ({ across, at_mm, of_mm }: CutAt) =>
  `Cut open at ${mm(at_mm)} of ${mm(of_mm)} across ${ACROSS[across]}.`;

/** The button for a cut. "Explode" stands beside it. Only one way at a time, because a cut is
 * measured on the product as designed. */
export function Ways({ looking, change }: { looking: Looking; change: (next: Looking) => void }) {
  const button = (way: "section", name: string) => (
    <Button
      variant="ghost"
      size="icon-sm"
      className="rounded-full aria-pressed:bg-muted"
      aria-label={name}
      title={name}
      aria-pressed={looking.way === way}
      onClick={() => change({ ...looking, way: looking.way === way ? "whole" : way })}
    >
      <ScissorsIcon aria-hidden />
    </Button>
  );
  return button("section", "Section");
}

function Slider({
  label,
  value,
  said,
  change,
}: {
  label: string;
  value: number;
  said: string;
  change: (value: number) => void;
}) {
  const id = useId();
  return (
    <span className="flex min-w-48 flex-1 items-center gap-2">
      <Label htmlFor={id}>{label}</Label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        value={Math.round(value * 100)}
        aria-valuetext={said}
        className="h-6 min-w-0 flex-1 accent-primary"
        onChange={(e) => change(Number(e.target.value) / 100)}
      />
    </span>
  );
}

export function LookSettings({
  looking,
  change,
  cut,
  running,
}: {
  looking: Looking;
  change: (next: Looking) => void;
  cut: CutAt | undefined;
  /** Whether a run or a change that is only tried has moved the pieces. */
  running: boolean;
}) {
  const id = useId();
  const { way, section, apart } = looking;
  if (way === "whole" || way === "through") return null;
  if (way === "apart") {
    return running ? (
      <p className="text-muted-foreground">
        The pieces are not moved apart now, because they stand where the run put them. Stop the run to see them apart.
      </p>
    ) : (
      <div className="flex shrink-0">
        <Slider
          label="How far apart"
          value={apart}
          said={`${Math.round(apart * 100)} percent`}
          change={(share) => change({ ...looking, apart: share })}
        />
      </div>
    );
  }
  const set = (next: Partial<Section>) => change({ ...looking, section: { ...section, ...next } });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="flex items-center gap-1.5">
        <Label htmlFor={id}>Cut across</Label>
        <Choose
          id={id}
          className="h-7"
          value={section.across}
          onChange={(e) => set({ across: e.target.value as Section["across"] })}
        >
          {Object.entries(ACROSS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </Choose>
      </span>
      <Slider
        label="Where"
        value={section.share}
        said={cut ? `${mm(cut.at_mm)} of ${mm(cut.of_mm)}` : `${Math.round(section.share * 100)} percent`}
        change={(share) => set({ share })}
      />
      <Button
        size="sm"
        variant="outline"
        className={PRESSED}
        aria-pressed={section.other}
        onClick={() => set({ other: !section.other })}
      >
        {section.other && <CheckIcon aria-hidden />}
        Show the other side
      </Button>
    </div>
  );
}
