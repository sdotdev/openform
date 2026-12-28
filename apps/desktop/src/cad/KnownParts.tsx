import { find, KINDS, type Kind, type Known, sourcesOf, unitOf, wrongChoice } from "@openform/library";
import { Button, Input, Label } from "@openform/ui";
import { useState } from "react";

const SPLIT = /, (?=https:)/;

/** Everything that somebody needs to choose it, and to check it. */
function About({ entry }: { entry: Known }) {
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground underline underline-offset-4">
        What to know, and where its figures are from<span className="sr-only">: {entry.name}</span>
      </summary>
      <div className="mt-1 grid gap-2 border-l-2 pl-3 text-muted-foreground">
        <p>The figures are those of the {entry.product}.</p>
        {entry.notes.length > 0 && (
          <ul className="list-disc pl-5">
            {entry.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        <p>Its shape is drawn simply by openform. Estimates in it: {entry.sizes.estimates}</p>
        <ul className="list-disc pl-5">
          {sourcesOf(entry).map(({ source, licence }) => {
            const [title, address] = source.split(SPLIT);
            return (
              <li key={source} className="break-words">
                {title}. <span className="break-all font-mono text-xs">{address}</span>
                {licence && ` Licence: ${licence}.`}
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}

function Entry({
  entry,
  busy,
  add,
}: {
  entry: Known;
  busy: boolean;
  add: (entry: Known, count: number, chosen: Record<string, number>) => void;
}) {
  const [count, setCount] = useState("1");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const figures = Object.fromEntries(
    entry.choices.map((c) => [c.setting, Number(chosen[c.setting] ?? c.usual) || Number.NaN]),
  );
  const pieces = Number(count);
  const wrong =
    wrongChoice(entry, figures) ??
    (Number.isInteger(pieces) && pieces >= 1 && pieces <= 100 ? undefined : "How many must be between 1 and 100.");
  const id = `known-${entry.id}`;
  return (
    <li className="grid gap-1 py-3">
      <p className="font-medium">{entry.name}</p>
      <p className="text-muted-foreground">{entry.about}</p>
      <div className="flex flex-wrap items-end gap-2">
        {entry.choices.map((choice) => (
          <div key={choice.setting} className="grid gap-1">
            <Label htmlFor={`${id}-${choice.setting}`}>
              {choice.label} in {unitOf(choice.unit)}
            </Label>
            <Input
              id={`${id}-${choice.setting}`}
              className="w-28"
              inputMode="decimal"
              value={chosen[choice.setting] ?? String(choice.usual)}
              onChange={(e) => setChosen({ ...chosen, [choice.setting]: e.target.value })}
            />
          </div>
        ))}
        <div className="grid gap-1">
          <Label htmlFor={`${id}-count`}>
            How many<span className="sr-only">: {entry.name}</span>
          </Label>
          <Input
            id={`${id}-count`}
            className="w-20"
            inputMode="numeric"
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || wrong !== undefined}
          onClick={() => add(entry, pieces, figures)}
        >
          Add<span className="sr-only"> {entry.name}</span>
        </Button>
      </div>
      {wrong && (
        <p role="alert" className="text-status-clash">
          {wrong}
        </p>
      )}
      <About entry={entry} />
    </li>
  );
}

/** The parts that openform knows well enough to wire, draw and run. */
export function KnownParts(props: {
  busy: boolean;
  add: (entry: Known, count: number, chosen: Record<string, number>) => void;
}) {
  const [text, setText] = useState("");
  const found = find(text);
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => found.some((k) => k.kind === kind));
  return (
    <section aria-label="Known parts" className="grid gap-2 rounded-lg border p-3">
      <p className="text-muted-foreground">
        openform knows the pins and figures of these, so the simulation can run them.
      </p>
      <Label htmlFor="known-search">Search the known parts</Label>
      <Input id="known-search" type="search" value={text} onChange={(e) => setText(e.target.value)} />
      <p role="status" className={found.length ? "sr-only" : undefined}>
        {found.length
          ? `${found.length} parts`
          : "openform does not know such a part yet. Open its CAD file, or ask in the chat for one made to measure."}
      </p>
      {kinds.map((kind) => (
        <div key={kind}>
          <h2 className="font-medium text-muted-foreground">{KINDS[kind]}</h2>
          <ul aria-label={KINDS[kind]} className="divide-y">
            {found
              .filter((k) => k.kind === kind)
              .map((entry) => (
                <Entry key={entry.id} entry={entry} {...props} />
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
