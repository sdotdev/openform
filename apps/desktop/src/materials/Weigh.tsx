import type { Part, Project, ProjectRecord } from "@openform/contracts";
import { measuredCopy, onTheScales } from "@openform/materials";
import { Button, Input, Label } from "@openform/ui";
import { useState } from "react";
import { useKept } from "../kept";
import { today } from "./words";

const select = "h-8 rounded-lg border border-input bg-background px-2";

/** Weighs a real piece of a part, which then counts before any worked out figure. */
export function Weigh({
  parts,
  materials,
  write,
}: {
  parts: readonly Part[];
  materials: readonly { id: string; name: string; family: string }[];
  write: (records: (now: Project) => ProjectRecord[]) => Promise<boolean>;
}) {
  const [partId, setPartId] = useKept("weigh.partId", parts[0]?.id ?? "");
  const [grams, setGrams] = useKept("weigh.grams", "");
  const [step, setStep] = useKept("weigh.step", "1");
  const [pieces, setPieces] = useKept("weigh.pieces", "1");
  const [copy, setCopy] = useKept("weigh.copy", false);
  const [moisture, setMoisture] = useKept("weigh.moisture", "");
  const [problem, setProblem] = useState<string>();
  const part = parts.find((p) => p.id === partId) ?? parts[0];
  if (!part) return null;
  const solid = part.mass.from === "calculated" && part.mass.process.process === "solid";
  const material = part.mass.from === "calculated" ? part.mass.material_id : undefined;
  const from = materials.find((m) => m.id === material);

  const submit = async () => {
    setProblem(undefined);
    try {
      const mass = onTheScales(Number(grams), Number(step), today(), Number(pieces));
      const saved = await write((project) => {
        const now = project.parts.find((p) => p.id === part.id);
        if (!now) throw new Error("That part is no longer in the project.");
        if (now.mass.from === "supplied") return [{ record: "part", value: { ...now, mass: { ...now.mass, mass } } }];
        const records: ProjectRecord[] = [];
        let materialId = now.mass.material_id;
        const old = project.materials.find((m) => m.id === materialId);
        if (copy && solid && old) {
          const id = `${old.id}-weighed-${crypto.randomUUID().slice(0, 8)}`;
          const made = measuredCopy(
            old,
            { id, name: `${old.name} (weighed)` },
            mass,
            now.mass.geometry.volume,
            // Wood weighs more when damp, so its figure says how damp it was.
            old.family === "wood" && moisture.trim() ? Number(moisture) / 100 : undefined,
          );
          records.push({ record: "material", value: made });
          materialId = id;
        }
        // The core marks which material and shape this figure was made for. It
        // goes first, because of two weighings on one day the first one counts.
        const masses = [{ mass, made_for: "" }, ...now.mass.masses];
        records.push({ record: "part", value: { ...now, mass: { ...now.mass, material_id: materialId, masses } } });
        return records;
      });
      if (saved) setGrams("");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <form
      aria-labelledby="weigh"
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 id="weigh" className="font-medium">
        Correct by weighing
      </h2>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1.5">
          <Label htmlFor="weighed-part">Part</Label>
          <select id="weighed-part" className={select} value={part.id} onChange={(e) => setPartId(e.target.value)}>
            {parts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid w-28 gap-1.5">
          <Label htmlFor="grams">Grams shown</Label>
          <Input id="grams" inputMode="decimal" value={grams} onChange={(e) => setGrams(e.target.value)} required />
        </div>
        <div className="grid w-28 gap-1.5">
          <Label htmlFor="scale-step">Scale step, g</Label>
          <Input id="scale-step" inputMode="decimal" value={step} onChange={(e) => setStep(e.target.value)} required />
        </div>
        <div className="grid w-20 gap-1.5">
          <Label htmlFor="pieces">Pieces</Label>
          <Input id="pieces" inputMode="numeric" value={pieces} onChange={(e) => setPieces(e.target.value)} required />
        </div>
        <Button type="submit">Save the weight</Button>
      </div>
      {solid && from && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
          Also keep a copy of {from.name} with the density this gives
        </label>
      )}
      {solid && copy && from?.family === "wood" && (
        <div className="grid w-48 gap-1.5">
          <Label htmlFor="moisture">Moisture in the wood, %</Label>
          <Input
            id="moisture"
            inputMode="decimal"
            required
            value={moisture}
            onChange={(e) => setMoisture(e.target.value)}
          />
        </div>
      )}
      {problem && (
        <p role="alert" className="rounded-md border-2 border-status-clash p-2">
          {problem}
        </p>
      )}
    </form>
  );
}
