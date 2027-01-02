// Files for other programs: what each kind is for, and where they are kept in the project.
import type { Format } from "@openform/cad";
import type { Artifact, Project, SourceRef } from "@openform/contracts";
import { safeName } from "../names";
import { record } from "../results/sources";
import { exactOf, fitSources } from "./fit";

/** Stands for the part in the work and news about a file. No part has this id. */
export const EXPORT = "export";
const TOOL = "openform export";

export const FORMATS: Record<Format, { name: string; use: string }> = {
  step: { name: "STEP", use: "To go on in another CAD program. It has the exact shapes." },
  "3mf": { name: "3MF", use: "For a 3D printer. The parts lie on the print bed, in mm, each with its colour." },
  stl: {
    name: "STL",
    use: "For a 3D printer, where 3MF does not work. The parts lie on the print bed. If a program asks for the unit, it is mm.",
  },
  glb: { name: "GLB", use: "To show it on a web page or in slides. It is less fine." },
};

export const isFormat = (text: string): text is Format => Object.hasOwn(FORMATS, text);

const pathOf = (artifact: Artifact) => artifact.latest.files[0]?.path ?? "";
const ending = (path: string) => path.slice(path.lastIndexOf(".") + 1);

/** All files that were written, the newest first. */
export const exportsOf = (project: Project): Artifact[] =>
  project.artifacts
    .filter((a) => a.latest.tool?.name === TOOL && isFormat(ending(pathOf(a))))
    .sort((a, b) => b.latest.made_at.localeCompare(a.latest.made_at));

const aboutOf = ({ about }: Artifact) => (about?.record === "part" ? about.id : undefined);

/** Where the files of the printable parts alone are, apart from those of the whole product. */
const PRINTABLE = "exports/printable/";

/**
 * The file of this kind that was written before. Without a part it is the whole
 * product, or with `alone` its printable parts without the bought ones.
 */
export const exportOf = (project: Project, partId: string | undefined, format: Format, alone = false) =>
  exportsOf(project).find(
    (a) => aboutOf(a) === partId && ending(pathOf(a)) === format && pathOf(a).startsWith(PRINTABLE) === alone,
  );

/** A path that no other result of the project has. */
export function exportPath(project: Project, name: string, format: Format, alone = false): string {
  const taken = new Set(project.artifacts.flatMap((a) => a.latest.files.map((f) => f.path.toLowerCase())));
  for (let n = 1; ; n++) {
    const path = `${alone ? PRINTABLE : "exports/"}${safeName(name, "product")}${n === 1 ? "" : ` ${n}`}.${format}`;
    if (!taken.has(path.toLowerCase())) return path;
  }
}

/** All that would change the file, but for names and colours. */
export function exportSources(project: Project, partId: string | undefined, format: Format): SourceRef[] {
  // Only a GLB file is turned to stand upright, also when one part is in it.
  const up = format === "glb" ? [record({ record: "up" })] : [];
  if (partId === undefined) return [...fitSources(project), ...up];
  const exact = exactOf(project, partId);
  return exact ? [{ from: "artifact", artifact_id: exact.artifact.id }, ...up] : [];
}

/** The same, for a file that was written before. */
export const sourcesNow = (project: Project, artifact: Artifact) =>
  exportSources(project, aboutOf(artifact), ending(pathOf(artifact)) as Format);
