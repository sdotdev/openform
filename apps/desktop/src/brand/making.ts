// What somebody else needs to know to make the product, as one file. It says only
// what the project holds, and names as untested what nobody has tried.

import type { Project } from "@openform/contracts";
import { printable } from "../cad/fit";
import { safety } from "./safety";

/** One line for Markdown: names come from files, so they may not start anything of their own. */
const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[\\`*_[\]<>|#]/g, "\\$&");

export function makingNotes(project: Project): string {
  const rows = (print: boolean) =>
    project.parts
      .filter((part) => printable(project, part.id) === print)
      .map((part) => `- ${part.count} × ${plain(part.name)}`);
  const pin = ({ instance_id, pin_id }: { instance_id: string; pin_id: string }) => {
    const instance = project.instances.find((i) => i.id === instance_id);
    const label = project.parts.find((p) => p.id === instance?.part_id)?.pins.find((p) => p.id === pin_id)?.label;
    return plain(`${instance?.name ?? instance_id} ${label ?? pin_id}`);
  };
  const section = (title: string, lines: string[], none: string) =>
    `## ${title}\n\n${lines.length ? lines.join("\n") : none}\n`;
  return [
    `# Making ${plain(project.manifest.name)}\n\nNothing here has been tested by making it. Make one and try it before you make more.\n`,
    section("Parts to print", rows(true), "None."),
    "Settings to start from on an ordinary filament printer: 0.4 mm nozzle, 0.2 mm layers, 3 walls, 25 % infill. Use PETG or ASA, not PLA, where a part gets warm. Lay each part on its largest flat face and add supports where the printer needs them. Holes and fits often come out 0.1 to 0.3 mm tight.\n",
    section("Parts to buy", rows(false), "None."),
    section(
      "Wires",
      project.wires.map((w) => `- ${pin(w.from)} to ${pin(w.to)}`),
      "None.",
    ),
    section(
      "Safety and legal check",
      safety(project).map((f) => `- ${f.level === "stop" ? "**Fix this first.** " : ""}${f.title}: ${f.why}`),
      "Nothing found in the design. This does not pass it as safe or legal.",
    ),
    "openform draws no circuit board: the wires are made by hand.\n",
    "## Files\n\nExport the 3D files in the 3D model tab. The steps to put it together are in the steps folder. To hand the whole design to somebody, zip the project folder.\n",
  ].join("\n");
}
