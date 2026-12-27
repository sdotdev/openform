import type { MaterialFamily, Part, Project } from "@openform/contracts";

/** Near what each kind of material looks like. Told apart in words too, in the list. */
const COLOURS: Record<MaterialFamily, number | undefined> = {
  metal: 0xb4bcc6,
  wood: 0xb98a5a,
  masonry: 0xa9745f,
  glass: 0x9fd4dc,
  plastic: 0x5b8fd6,
  rubber: 0x4d5258,
  filament: 0xe0a23a,
  resin: 0x8d6cc4,
  other: undefined,
};

/** Undefined for a bought part, and for one whose material the project does not hold. */
export function colourOf(project: Project, part: Part): number | undefined {
  const { mass } = part;
  if (mass.from !== "calculated") return undefined;
  const material = project.materials.find((m) => m.id === mass.material_id);
  return material && COLOURS[material.family];
}
