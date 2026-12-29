// What a line of the brief opens. It comes from the links that were written with
// the brief and from the project's records, never from the words of the line.
import type { DossierPlace, Project } from "@openform/contracts";

export interface PartLink {
  name: string;
  /** A piece of it that the 3D view can light, if it has a shape and a place. */
  piece?: string;
}

const same = (words: string) => words.trim().toLowerCase();

/** Those of the named parts that the project has. */
export function partLinks(names: string[], project: Project): PartLink[] {
  return names.flatMap((name) => {
    const part = project.parts.find((p) => same(p.name) === same(name));
    if (!part) return [];
    const drawn = project.artifacts.some(
      (a) => a.kind === "shape" && a.about?.record === "part" && a.about.id === part.id,
    );
    const piece = drawn ? project.instances.find((i) => i.part_id === part.id && i.place.state === "known") : undefined;
    return [{ name: part.name, ...(piece && { piece: piece.id }) }];
  });
}

export function linksOf(line: string, project: Project): { parts: PartLink[]; also: DossierPlace[] } {
  const link = project.dossier?.links?.find((l) => same(l.of) === same(line));
  return {
    parts: partLinks(link?.parts ?? [], project),
    // A list or a drawing with nothing on it is not worth going to.
    also: (link?.also ?? []).filter(
      (place) => (place !== "buy" || project.parts.length) && (place !== "circuit" || project.wires.length),
    ),
  };
}
