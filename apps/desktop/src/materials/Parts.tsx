import type { Material, Part, Project, ProjectRecord } from "@openform/contracts";
import { massFigure } from "@openform/materials";
import { Button } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { useContext } from "react";
import { useCad } from "../cad/context";
import { filesOf } from "../cad/files";
import { MadeOf } from "../cad/MadeOf";
import { ViewsContext } from "../features/shell/views";
import { Name } from "./Name";
import { PartImage } from "./PartImage";
import { figureText } from "./words";

type Write = (records: (now: Project) => ProjectRecord[]) => Promise<boolean>;

/** Every part of the product with what it is made of, and the way to choose that. */
export function Parts({
  project,
  readOnly,
  busy,
  write,
}: {
  project: Project;
  readOnly: boolean;
  busy: boolean;
  write: Write;
}) {
  return (
    <section aria-labelledby="made-of" className="grid gap-2">
      <h2 id="made-of" className="font-medium">
        What the parts are made of
      </h2>
      {project.parts.length === 0 && <p className="text-muted-foreground">No parts yet.</p>}
      <ul
        aria-label="Parts and their materials"
        className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,26rem),1fr))] gap-2"
      >
        {project.parts.map((part) => (
          <Row key={part.id} project={project} part={part} readOnly={readOnly} busy={busy} write={write} />
        ))}
      </ul>
    </section>
  );
}

function Row({
  project,
  part,
  readOnly,
  busy,
  write,
}: {
  project: Project;
  part: Part;
  readOnly: boolean;
  busy: boolean;
  write: Write;
}) {
  const chosen = part.mass.from === "calculated" ? part.mass.material_id : undefined;
  const material = project.materials.find((m) => m.id === chosen);
  const weight = massFigure(project, part);
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/50 p-3">
      <PartImage project={project} part={part} />
      <p className="min-w-32 flex-1">
        <span className="block break-words font-medium">
          <Name of={part.name} />
          {part.count > 1 && <span className="text-muted-foreground"> × {part.count}</span>}
        </span>
        {weight.state === "known" && (
          <span className="block text-xs text-muted-foreground">
            {figureText(weight)}
            {part.count > 1 && " each"}
          </span>
        )}
      </p>
      <div className="grid w-full gap-1 sm:w-48">
        <Choice project={project} part={part} material={material} readOnly={readOnly} busy={busy} write={write} />
      </div>
    </li>
  );
}

function Choice({
  project,
  part,
  material,
  readOnly,
  busy,
  write,
}: {
  project: Project;
  part: Part;
  material: Material | undefined;
  readOnly: boolean;
  busy: boolean;
  write: Write;
}) {
  const cad = useCad();
  const views = useContext(ViewsContext);
  const made = filesOf(project, part.id).made !== undefined;
  const calculated = part.mass.from === "calculated" ? part.mass : undefined;
  // A weight that was given stands for itself. Choosing a material would replace it.
  if (!calculated && part.mass.from === "supplied" && part.mass.mass.state === "known")
    return <p className="text-muted-foreground">No material needed, its weight is given.</p>;
  const now = calculated ? (material?.name ?? "A missing material") : "Not chosen yet";
  if (readOnly) return <p>{now}</p>;
  // With a shape, any material of the library can be chosen here.
  if (made) {
    return cad ? (
      <MadeOf
        part={part}
        project={project}
        choose={(picked) => cad.madeOf(part.id, picked)}
        printAs={(settings) => cad.printAs(part.id, settings)}
      />
    ) : (
      <p>{now}</p>
    );
  }
  if (!calculated) {
    return (
      <>
        <p>{now}</p>
        <Button variant="secondary" size="sm" className="justify-self-start" onClick={() => views?.show("parts")}>
          Add its shape first
          <span className="sr-only">: {part.name}</span>
        </Button>
      </>
    );
  }
  return (
    <Choose
      aria-label={`Made of: ${part.name}`}
      className="h-8 w-full"
      value={calculated.material_id}
      disabled={busy}
      onChange={(e) =>
        void write((current) => {
          const found = current.parts.find((p) => p.id === part.id);
          if (found?.mass.from !== "calculated") return [];
          const mass = { ...found.mass, material_id: e.target.value };
          return [{ record: "part", value: { ...found, mass } }];
        })
      }
    >
      {!material && <option value={calculated.material_id}>A missing material</option>}
      {project.materials.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </Choose>
  );
}
