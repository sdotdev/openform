import type { Material, MaterialFamily, Part, PrintSettings, Project } from "@openform/contracts";
import { massOf, materials } from "@openform/materials";
import { DEFAULT_PRINT } from "@openform/materials/print";
import { Input, Label } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { useState } from "react";

const FAMILIES: [MaterialFamily, string][] = [
  ["filament", "3D printing filament"],
  ["resin", "3D printing resin"],
  ["plastic", "Plastic"],
  ["metal", "Metal"],
  ["wood", "Wood"],
  ["rubber", "Rubber"],
  ["glass", "Glass"],
  ["masonry", "Masonry"],
  ["other", "Other"],
];

/** What can be asked of the printer for one part: its key, name, limits, step, and how it is shown. */
const PRINTING = [
  ["infill", "Infill %", 0, 100, 5, 100],
  ["walls", "Walls", 1, 8, 1, 1],
  ["layer_mm", "Layer mm", 0.07, 0.35, 0.04, 1],
] as const;

/** What a part is made of: a material of this project, or one from the library, which is then added to it. */
export function MadeOf({
  part,
  project,
  choose,
  printAs,
}: {
  part: Part;
  project: Project;
  choose: (material: Material) => Promise<string | undefined>;
  printAs?: (settings: PrintSettings) => Promise<string | undefined>;
}) {
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const now = part.mass.from === "calculated" ? part.mass.material_id : "";
  const have = new Set(project.materials.map((m) => m.id));
  const all = [...project.materials, ...materials.filter((m) => !have.has(m.id))];
  const id = `made-of-${part.id}`;
  const process = part.mass.from === "calculated" ? part.mass.process : undefined;
  const settings = process?.process === "printed" ? (process.settings ?? DEFAULT_PRINT) : undefined;
  const grams = massOf(project, part);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        Made of<span className="sr-only">: {part.name}</span>
      </Label>
      <Choose
        id={id}
        className="h-8 w-full max-w-72"
        value={now}
        disabled={saving}
        onChange={(e) => {
          const material = all.find((m) => m.id === e.target.value);
          if (!material) return;
          setSaving(true);
          void choose(material).then((why) => {
            setProblem(why);
            setSaving(false);
          });
        }}
      >
        {!have.has(now) && (
          <option value={now} disabled>
            {now ? "A missing material" : "Not chosen yet"}
          </option>
        )}
        {project.materials.length > 0 && (
          <optgroup label="In this project">
            {project.materials.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </optgroup>
        )}
        {FAMILIES.map(([family, title]) => {
          const some = materials.filter((m) => m.family === family && !have.has(m.id));
          return some.length ? (
            <optgroup key={family} label={title}>
              {some.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
      </Choose>
      {settings && printAs && (
        <div className="flex flex-wrap items-end gap-3">
          {PRINTING.map(([key, label, min, max, step, scale]) => (
            <div key={key} className="grid gap-1">
              <Label htmlFor={`${id}-${key}`}>
                {label}
                <span className="sr-only">: {part.name}</span>
              </Label>
              <Input
                // A new value from the project takes the place of what was typed.
                key={settings[key]}
                id={`${id}-${key}`}
                type="number"
                min={min}
                max={max}
                step={step}
                defaultValue={Math.round(settings[key] * scale * 100) / 100}
                disabled={saving}
                className="w-24"
                onBlur={(e) => {
                  const typed = e.target.valueAsNumber;
                  const value = Math.min(max, Math.max(min, typed)) / scale;
                  if (!Number.isFinite(typed) || Math.abs(value - settings[key]) < 1e-9) return;
                  setSaving(true);
                  void printAs({ ...settings, [key]: key === "walls" ? Math.round(value) : value }).then((why) => {
                    setProblem(why);
                    setSaving(false);
                  });
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </div>
          ))}
          {grams.state !== "known" && <p className="pb-1.5 text-muted-foreground">Weighing…</p>}
        </div>
      )}
      {problem && (
        <p role="alert" className="text-status-clash">
          {problem}
        </p>
      )}
    </div>
  );
}
