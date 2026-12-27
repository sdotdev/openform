import type { Material, MaterialFamily, Reading } from "@openform/contracts";
import { accept, type Proposal, readDatasheet } from "@openform/materials";
import { Button, Input, Label, Textarea } from "@openform/ui";
import { useState } from "react";
import { useKept } from "../kept";
import { PROPERTY, today } from "./words";

const select = "h-8 rounded-lg border border-input bg-background px-2";
const FAMILIES: MaterialFamily[] = [
  "plastic",
  "filament",
  "resin",
  "metal",
  "wood",
  "rubber",
  "glass",
  "masonry",
  "other",
];
const NEW = "";

/** Reads figures out of pasted text. None counts until the user has compared it with the line it is from. */
export function Datasheet({ have, add }: { have: readonly Material[]; add: (material: Material) => Promise<boolean> }) {
  const [text, setText] = useKept("sheet.text", "");
  const [title, setTitle] = useKept("sheet.title", "");
  const [date, setDate] = useKept("sheet.date", "");
  const [into, setInto] = useKept("sheet.into", NEW);
  const [name, setName] = useKept("sheet.name", "");
  const [family, setFamily] = useKept<MaterialFamily>("sheet.family", "plastic");
  const [found, setFound] = useKept<Proposal[] | undefined>("sheet.found", undefined);
  const [chosen, setChosen] = useKept<ReadonlySet<number>>("sheet.chosen", new Set());
  const [settled, setSettled] = useKept<ReadonlySet<number>>("sheet.settled", new Set());
  const [problem, setProblem] = useState<string>();

  const flip = (set: ReadonlySet<number>, at: number) => {
    const next = new Set(set);
    if (!next.delete(at)) next.add(at);
    return next;
  };

  // One figure read in two ways is two proposals, and only one of them can be right.
  const tick = (at: number) => {
    const next = flip(chosen, at);
    const same = found?.[at];
    for (const [other, p] of (found ?? []).entries()) {
      if (other !== at && p.line_number === same?.line_number && p.property === same.property) next.delete(other);
    }
    setChosen(next);
  };

  const read = () => {
    setProblem(undefined);
    setChosen(new Set());
    setSettled(new Set());
    setFound(readDatasheet(text));
  };

  const keep = async () => {
    setProblem(undefined);
    try {
      const target = have.find((m) => m.id === into);
      if (!target && !name.trim()) throw new Error("Give the new material a name.");
      const material: Material = target
        ? { ...target, properties: { ...target.properties } }
        : { id: `datasheet-${crypto.randomUUID().slice(0, 8)}`, name: name.trim(), family, properties: {} };
      for (const [at, proposal] of (found ?? []).entries()) {
        if (!chosen.has(at)) continue;
        const reading: Reading = accept(proposal, { title, date }, today(), settled.has(at));
        material.properties[proposal.property] = [...(material.properties[proposal.property] ?? []), reading];
      }
      if (await add(material)) {
        setFound(undefined);
        setText("");
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <section aria-labelledby="datasheet" className="grid gap-2">
      <h2 id="datasheet" className="font-medium">
        Import a datasheet
      </h2>
      <div className="grid gap-1.5">
        <Label htmlFor="sheet">Text copied from the datasheet</Label>
        <Textarea
          id="sheet"
          className="max-h-32 font-mono"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFound(undefined);
          }}
        />
      </div>
      <Button variant="outline" className="justify-self-start" disabled={!text.trim()} onClick={read}>
        Find figures
      </Button>
      {found && (
        <p role="status">
          {found.length === 0
            ? "No figure was found. openform looks for a property's name, a number and a unit on one line."
            : `${found.length} found. Tick only what matches the page.`}
        </p>
      )}
      {found && found.length > 0 && (
        <>
          <ul className="divide-y">
            {found.map((proposal, at) => (
              <li key={`${proposal.line_number}-${proposal.property}-${proposal.read_as}`} className="grid gap-1 py-2">
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={chosen.has(at)} onChange={() => tick(at)} />
                  <span>
                    {PROPERTY[proposal.property]} read as <strong>{proposal.read_as}</strong>
                  </span>
                </label>
                <p className="font-mono text-xs text-muted-foreground">
                  Line {proposal.line_number}: {proposal.line}
                </p>
                {proposal.doubt && (
                  <label className="flex items-start gap-2 rounded-md bg-status-warn-soft p-2 text-status-warn">
                    <input type="checkbox" checked={settled.has(at)} onChange={() => setSettled(flip(settled, at))} />
                    <span>{proposal.doubt} I have checked this.</span>
                  </label>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="sheet-title">Which datasheet</Label>
              <Input id="sheet-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sheet-date">Its date</Label>
              <Input id="sheet-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sheet-into">Add to</Label>
              <select id="sheet-into" className={select} value={into} onChange={(e) => setInto(e.target.value)}>
                <option value={NEW}>A new material</option>
                {have.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            {into === NEW && (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="sheet-name">Name</Label>
                  <Input id="sheet-name" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="sheet-family">Kind</Label>
                  <select
                    id="sheet-family"
                    className={select}
                    value={family}
                    onChange={(e) => setFamily(e.target.value as MaterialFamily)}
                  >
                    {FAMILIES.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </div>
              </>
            )}
            <Button disabled={chosen.size === 0} onClick={() => void keep()}>
              Keep the ticked figures
            </Button>
          </div>
        </>
      )}
      {problem && (
        <p role="alert" className="rounded-md border-2 border-status-clash p-2">
          {problem}
        </p>
      )}
    </section>
  );
}
