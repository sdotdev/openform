import type { Size } from "@openform/cad";
import type { Part } from "@openform/contracts";
import { Button, Input, Label, Textarea } from "@openform/ui";
import { useEffect, useId, useState } from "react";
import { useKept } from "../kept";
import { useRoles } from "../roles";
import type { Cad, CadState } from "./store";
import { limitsText, sizeProblem } from "./words";

const UNITS = { mm: "mm", deg: "°", count: "" };

function SizeField({
  size,
  wanted,
  readOnly,
  change,
}: {
  size: Size;
  /** What the user changed it to, as long as the shape does not have it. */
  wanted: number | undefined;
  readOnly: boolean;
  change: (value: number) => void;
}) {
  const id = useId();
  // Only what cannot be used stays here. All else is known to the part.
  const [text, setText] = useState<string>();
  const value = text ?? String(wanted ?? size.value);
  const problem = text === undefined ? undefined : sizeProblem(size, text);
  return (
    <div className="grid content-start gap-1">
      <Label htmlFor={id}>{size.label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          className="w-24 font-mono"
          min={size.min}
          max={size.max}
          step={size.unit === "count" ? 1 : "any"}
          readOnly={readOnly}
          value={value}
          aria-invalid={problem !== undefined}
          aria-describedby={`${id}-limits`}
          onChange={(e) => {
            setText(e.target.value);
            if (!sizeProblem(size, e.target.value)) change(Number(e.target.value));
          }}
          onBlur={() => {
            if (!problem) setText(undefined);
          }}
        />
        {UNITS[size.unit] && <span className="text-muted-foreground">{UNITS[size.unit]}</span>}
      </div>
      <p id={`${id}-limits`} className={problem ? "text-status-clash" : "text-muted-foreground"}>
        {problem ?? limitsText(size)}
      </p>
    </div>
  );
}

/** The sizes of a part made by code. The part follows them, and the old one stays until the new one is ready. */
export function Sizes({
  part,
  sizes,
  cad,
  state,
  readOnly,
}: {
  part: Part;
  sizes: Size[];
  cad: Cad;
  state: CadState;
  readOnly: boolean;
}) {
  const wanted = state.wanted[part.id];
  const failed = state.news?.good === false && state.news.about === part.id;
  if (!sizes.length) return <p className="text-muted-foreground">Its code names no sizes to change.</p>;
  return (
    <fieldset className="grid gap-2">
      <legend className="sr-only">Sizes of {part.name}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
        {sizes.map((size) => (
          <SizeField
            // Another version of the code can mean something else by the same name.
            key={`${size.id} ${size.min} ${size.max} ${size.unit}`}
            size={size}
            wanted={wanted?.[size.id]}
            readOnly={readOnly}
            change={(value) => cad.resize(part.id, { [size.id]: value })}
          />
        ))}
      </div>
      {wanted && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-muted-foreground">The shape shown still has the old sizes.</p>
          {failed && (
            <Button size="sm" variant="outline" onClick={() => cad.keepSizes(part.id)}>
              Go back to the old sizes
            </Button>
          )}
        </div>
      )}
    </fieldset>
  );
}

/** The code of a part, to read and to change. */
export function Code({ part, version, cad, readOnly }: { part: Part; version: string; cad: Cad; readOnly: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [draft, setDraft] = useKept<string | undefined>(`code of ${part.id}`, undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another version of the code is read again.
  useEffect(() => {
    if (!open) return;
    let current = true;
    cad.code(part.id).then(
      (text) => {
        if (!current) return;
        setCode(text);
        setProblem(undefined);
      },
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [open, cad, part.id, version]);
  const changed = draft !== undefined && draft !== code;
  const programmer = useRoles()("code");
  // So that nobody changes code by a slip of the hand. Text that was changed already stays open to change.
  const [unlocked, setUnlocked] = useKept(`code of ${part.id} unlocked`, false);
  const locked = !programmer && !unlocked && !changed;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-muted-foreground underline underline-offset-4">
        {changed ? "Its code, with changes that are not used yet" : "Its code"}
      </summary>
      {problem && (
        <p role="alert" className="mt-2 text-status-clash">
          {problem}
        </p>
      )}
      {code !== undefined && !problem && (
        <div className="mt-2 grid gap-2">
          <Label htmlFor={id}>Code of {part.name}</Label>
          <Textarea
            id={id}
            className="max-h-96 overflow-auto font-mono text-xs whitespace-pre md:text-xs"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            readOnly={readOnly || locked}
            value={draft ?? code}
            onChange={(e) => setDraft(e.target.value)}
          />
          {locked && !readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-40 flex-1 text-muted-foreground">To change it, ask the AI, or edit it yourself.</p>
              <Button size="sm" variant="secondary" className="rounded-full" onClick={() => setUnlocked(true)}>
                Edit it myself
              </Button>
            </div>
          )}
          {changed && !readOnly && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => cad.rewrite(part.id, draft)}>
                Make the part from this code
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDraft(undefined)}>
                Undo my changes
              </Button>
            </div>
          )}
        </div>
      )}
    </details>
  );
}
