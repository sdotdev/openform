import type { Material, MaterialFamily, Part, Project } from "@openform/contracts";
import { materials } from "@openform/materials";
import { Label } from "@openform/ui";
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

/** What a part is made of: a material of this project, or one from the library, which is then added to it. */
export function MadeOf({
  part,
  project,
  choose,
}: {
  part: Part;
  project: Project;
  choose: (material: Material) => Promise<string | undefined>;
}) {
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const now = part.mass.from === "calculated" ? part.mass.material_id : "";
  const have = new Set(project.materials.map((m) => m.id));
  const all = [...project.materials, ...materials.filter((m) => !have.has(m.id))];
  const id = `made-of-${part.id}`;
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
      {problem && (
        <p role="alert" className="text-status-clash">
          {problem}
        </p>
      )}
    </div>
  );
}
