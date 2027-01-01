// "A cone stays a cone", held to in code. A concept sketch names its round forms on
// the elements that draw them, data-form="cone" data-part="Shade", and a shape is
// refused when its solid has no surface that could be that form.

/** The surfaces in a STEP file that can make each form. A sweep or a loft is a B-spline or a revolution. */
const FREE = ["SURFACE_OF_REVOLUTION", "B_SPLINE_SURFACE"];
const SURFACES: Record<string, string[]> = {
  cylinder: ["CYLINDRICAL_SURFACE", "SURFACE_OF_LINEAR_EXTRUSION", ...FREE],
  cone: ["CONICAL_SURFACE", ...FREE],
  ball: ["SPHERICAL_SURFACE", ...FREE],
  curve: ["CYLINDRICAL_SURFACE", "CONICAL_SURFACE", "SPHERICAL_SURFACE", "TOROIDAL_SURFACE", ...FREE],
};

export interface Form {
  form: string;
  part: string;
}

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`).exec(tag)?.[1];

export function formsOf(sketch: string): Form[] {
  return (sketch.match(/<[a-z][^>]*>/gi) ?? []).flatMap((tag) => {
    const form = attribute(tag, "data-form")?.toLowerCase();
    const part = attribute(tag, "data-part")?.trim();
    return form && part && form in SURFACES ? [{ form, part }] : [];
  });
}

/** The forms of one sketch that these solids do not have, by the part's name in lower case. */
function lost(forms: Form[], solids: ReadonlyMap<string, Uint8Array>, there: ReadonlySet<string>): string[] {
  const text = new Map<string, string>();
  return forms.flatMap(({ form, part }) => {
    const name = part.toLowerCase();
    const solid = solids.get(name);
    if (!solid) return there.has(name) ? [] : [`no part is called "${part}", which the sketch draws as a ${form}`];
    const step = text.get(name) ?? new TextDecoder().decode(solid);
    text.set(name, step);
    return SURFACES[form]?.some((surface) => step.includes(surface))
      ? []
      : [`"${part}" is a ${form} in the sketch, and its shape has no ${form} surface`];
  });
}

/**
 * What keeps these shapes from matching the sketch that they come closest to.
 * `there` are the parts that are not being shaped now, so are not held to it again.
 * `marked` is false when no sketch names a form, and nothing could be checked.
 */
export function againstSketch(
  sketches: string[],
  solids: ReadonlyMap<string, Uint8Array>,
  there: ReadonlySet<string>,
): { marked: boolean; wrong: string[] } {
  const tried = sketches.map(formsOf).filter((forms) => forms.length);
  const wrong = tried.map((forms) => lost(forms, solids, there)).sort((a, b) => a.length - b.length)[0] ?? [];
  return { marked: tried.length > 0, wrong };
}
