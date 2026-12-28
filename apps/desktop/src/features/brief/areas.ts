// How far each area of the product is, worked out from the records of its parts.
// It says only what has been drawn and placed. Nothing here says it was checked.
import type { Area, Project } from "@openform/contracts";

export type Stage = "none" | "listed" | "modelled";
export const STAGE: Record<Stage, string> = { none: "Not designed", listed: "In progress", modelled: "Modelled" };

export function stageOf(area: Area, project: Project): { stage: Stage; missing: string[] } {
  const wanted = new Set(area.parts.map((name) => name.trim().toLowerCase()));
  const parts = project.parts.filter((part) => wanted.has(part.name.trim().toLowerCase()));
  const found = new Set(parts.map((part) => part.name.trim().toLowerCase()));
  const missing = area.parts
    .filter((name) => !found.has(name.trim().toLowerCase()))
    .map((name) => `${name} is not a part yet`);
  if (!parts.length) return { stage: "none", missing };
  for (const part of parts) {
    const drawn = project.artifacts.some(
      (a) => a.kind === "shape" && a.about?.record === "part" && a.about.id === part.id,
    );
    const placed = project.instances.filter((i) => i.part_id === part.id && i.place.state === "known").length;
    if (!drawn) missing.push(`${part.name} has no shape`);
    else if (placed < part.count) missing.push(`${part.name} is not placed`);
  }
  return { stage: missing.length ? "listed" : "modelled", missing };
}
