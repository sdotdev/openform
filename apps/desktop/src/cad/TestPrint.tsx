import type { Size } from "@openform/cad";
import type { Part } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import { useEffect, useId, useState } from "react";
import type { Cad } from "./store";
import type { TestPrint as Record } from "./test-print";

const line = (t: Record) =>
  `${t.date}: ${t.label} printed at ${t.measured} mm for ${t.target} mm. Drawn at ${t.drawn}, now ${t.set}.`;

/** One measurement of a printed part, and the design follows it. */
export function TestPrint({ part, sizes, cad }: { part: Part; sizes: Size[]; cad: Cad }) {
  const mm = sizes.filter((s) => s.unit === "mm");
  const [chosen, setChosen] = useState("");
  const [measured, setMeasured] = useState("");
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [before, setBefore] = useState<Record[]>([]);
  const id = useId();
  useEffect(() => {
    let gone = false;
    void cad.testPrints(part.id).then(
      (found) => {
        if (!gone) setBefore(found);
      },
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [cad, part.id]);
  const size = mm.find((s) => s.id === chosen) ?? mm[0];
  if (!size) return null;
  const record = async () => {
    setBusy(true);
    const done = await cad.testPrinted(part.id, size, Number(measured.replace(",", ".")));
    setBusy(false);
    if (typeof done === "string") return setSaid(done);
    setBefore(done);
    setMeasured("");
    const last = done.at(-1) as Record;
    setSaid(
      last.set === last.drawn
        ? "Recorded. The size stays as it is."
        : `Recorded. ${last.label} is now ${last.set} mm, so the next print comes out nearer ${last.target} mm. Print it again.`,
    );
  };
  return (
    <details>
      <summary className="cursor-pointer py-1">I printed it</summary>
      <form
        aria-label={`Test print of ${part.name}`}
        className="grid gap-2 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void record();
        }}
      >
        <p className="text-muted-foreground">Measure one size on the printed part. The design is changed to suit.</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1">
            <Label htmlFor={`${id}-size`}>Size</Label>
            <select
              id={`${id}-size`}
              className="h-9 rounded-md border bg-background px-2"
              value={size.id}
              onChange={(e) => setChosen(e.target.value)}
            >
              {mm.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} (drawn at {s.value} mm)
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`${id}-got`}>Measured, mm</Label>
            <Input
              id={`${id}-got`}
              className="w-28"
              inputMode="decimal"
              value={measured}
              onChange={(e) => setMeasured(e.target.value)}
              required
            />
          </div>
          <Button type="submit" size="sm" disabled={busy}>
            Record and correct
          </Button>
        </div>
      </form>
      <p role="status" className="pt-1">
        {said}
      </p>
      <ul className="text-xs text-muted-foreground">
        {before.map((t) => (
          <li key={`${t.date} ${t.size} ${t.measured} ${t.set}`}>{line(t)}</li>
        ))}
      </ul>
    </details>
  );
}
