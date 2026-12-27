import { Button } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import type { Point } from "./files";
import type { Answer, Question } from "./store";
import { sizeText } from "./words";

const UNITS = [
  { name: "Millimetres", mm: 1 },
  { name: "Centimetres", mm: 10 },
  { name: "Metres", mm: 1000 },
  { name: "Inches", mm: 25.4 },
];

/** What only the user can say about a file: its unit, and which of its parts to take. */
export function Ask({ question, answer }: { question: Question; answer: (answer: Answer) => void }) {
  const { size, parts } = question;
  const [unit, setUnit] = useState<number>();
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const form = useRef<HTMLFormElement>(null);
  // The question comes a while after the file was chosen, so it is brought to the user.
  useEffect(() => form.current?.querySelector("input")?.focus(), []);
  const taken = parts?.filter((_, at) => !left.has(at)) ?? [];
  const ready = (!size || unit !== undefined) && (!parts || taken.length > 0);
  return (
    <form
      ref={form}
      aria-label="About this file"
      className="grid gap-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        answer({
          ...(unit !== undefined && { unit_mm: unit }),
          ...(left.size > 0 && { bodies: taken.flatMap((p) => p.bodies).sort((a, b) => a - b) }),
        });
      }}
    >
      {size && (
        <fieldset className="grid gap-1">
          <legend className="mb-1 font-medium">The file does not say its unit. How large is it?</legend>
          {UNITS.map(({ name, mm }) => (
            <label key={name} className="flex items-center gap-2">
              <input type="radio" name="unit" checked={unit === mm} onChange={() => setUnit(mm)} />
              <span className="font-mono text-xs">{sizeText(size.map((x) => x * mm) as Point)}</span>
              <span className="text-muted-foreground">{name}</span>
            </label>
          ))}
        </fieldset>
      )}
      {parts && (
        <fieldset className="grid gap-1">
          <legend className="mb-1 font-medium">
            The file holds {parts.length} parts. Which belong to this one? They will move as one piece.
          </legend>
          <div className="grid max-h-60 gap-1 overflow-auto">
            {parts.map(({ name, size_mm }, at) => (
              <label key={name} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!left.has(at)}
                  onChange={(e) => {
                    const next = new Set(left);
                    if (e.target.checked) next.delete(at);
                    else next.add(at);
                    setLeft(next);
                  }}
                />
                <span>{name}</span>
                {size_mm && <span className="font-mono text-xs text-muted-foreground">{sizeText(size_mm)}</span>}
              </label>
            ))}
          </div>
          <p className="text-muted-foreground">Open the file again to add the others as parts of their own.</p>
        </fieldset>
      )}
      <Button type="submit" size="sm" className="justify-self-start" disabled={!ready}>
        Add the part
      </Button>
    </form>
  );
}
