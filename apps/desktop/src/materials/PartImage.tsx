// A part as it looks: the drawn picture of a known one, or else its own shape, lit.
import type { Part, Project } from "@openform/contracts";
import { useEffect, useState } from "react";
import { PartPicture } from "../cad/PartPicture";
import { useMeshes } from "../cad/use-meshes";
import { colourOf } from "../twin/colours";
import { lookOf } from "../wiring/looks";

/** Drawing takes a graphics context each time, so one shape is drawn once for each colour. */
const drawn = new WeakMap<object, Map<number | undefined, string | undefined>>();

export function PartImage({ project, part }: { project: Project; part: Part }) {
  const mesh = useMeshes()[part.id];
  const colour = colourOf(project, part);
  const [url, setUrl] = useState<string>();
  const known = lookOf(part) !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the shape and the colour are all that is drawn.
  useEffect(() => {
    if (!mesh || known) return setUrl(undefined);
    let gone = false;
    const colours = drawn.get(mesh) ?? new Map<number | undefined, string | undefined>();
    drawn.set(mesh, colours);
    if (colours.has(colour)) return setUrl(colours.get(colour));
    void import("../features/brief/studio").then(({ render }) => {
      const alone = {
        ...project,
        instances: [
          {
            ...(project.instances.find((i) => i.part_id === part.id) as Project["instances"][number]),
            id: part.id,
            part_id: part.id,
            place: { state: "known" as const, at_mm: [0, 0, 0] as [number, number, number], turn: [0, 0, 0, 1] },
          },
        ],
      } as Project;
      const made = render(alone, { [part.id]: mesh }, 160, 120)?.url;
      colours.set(colour, made);
      if (!gone) setUrl(made);
    });
    return () => {
      gone = true;
    };
  }, [mesh, colour, known]);
  return url ? (
    <img src={url} alt="" className="h-9 w-12 shrink-0 rounded-md object-cover" />
  ) : (
    <PartPicture part={part} />
  );
}
