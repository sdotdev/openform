import type { Project } from "@openform/contracts";
import { figureOf, weighParts } from "@openform/materials";

/** What a run needs to feel weight, the same for every way that one is started. */
export function physical(project: Project) {
  // The tensile strength of each made part's material, in MPa. Missing where nobody measured it.
  const strengths = Object.fromEntries(
    project.parts.flatMap(({ id, mass }) => {
      const material = mass.from === "calculated" && project.materials.find((m) => m.id === mass.material_id);
      const strength = material && figureOf(material, "tensile_strength");
      return strength && strength.state === "known" ? [[id, strength.number]] : [];
    }),
  );
  return { weights: weighParts(project), strengths };
}
