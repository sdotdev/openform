import type { CommandError, Material, Project, ProjectRecord } from "@openform/contracts";
import { figureOf, weigh } from "@openform/materials";
import { useState } from "react";
import { useProject } from "../context";
import { Problem } from "../Problem";
import { Datasheet } from "./Datasheet";
import { Fold } from "./Fold";
import { Library } from "./Library";
import { Picture } from "./Picture";
import { Weigh } from "./Weigh";
import { Where } from "./Where";
import { figureText } from "./words";

const select = "h-8 rounded-lg border border-input bg-background px-2";

/** The mass of the whole product, or what is missing. */
function Total({ project }: { project: Project }) {
  const report = weigh(project);
  const { total } = report;
  const name = (id: string) => project.parts.find((p) => p.id === id)?.name ?? id;
  return (
    <section aria-labelledby="total" className="grid gap-1">
      <h2 id="total" className="font-medium">
        Weight of the product
      </h2>
      {total.state === "known" ? (
        <p>
          {figureText({
            state: "known",
            number: total.kg,
            unit: "kg",
            ...(total.range && { range: total.range }),
            evidence: { supplied_by: "openform", obtained: "calculated", date: "" },
          })}
        </p>
      ) : (
        <p>Not known. The parts that are known come to {Number((report.known_kg * 1000).toPrecision(3))} g.</p>
      )}
      {report.unknown_parts.length + report.notes.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            {report.unknown_parts.length > 0
              ? `${report.unknown_parts.length === 1 ? "1 part" : `${report.unknown_parts.length} parts`} without a weight`
              : "About this figure"}
          </summary>
          <ul className="mt-1 text-muted-foreground">
            {report.unknown_parts.map((p) => (
              <li key={p.part_id}>
                {name(p.part_id)}: {p.reason}
              </li>
            ))}
            {report.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function Materials() {
  const { session, state, opened } = useProject();
  const { project } = opened;
  const readOnly = opened.access.mode === "read_only";
  const [problem, setProblem] = useState<CommandError>();

  // Made from the project as it is when the write is sent.
  const write = async (records: (now: Project) => ProjectRecord[]) => {
    setProblem(undefined);
    const error = await session.write(records(session.getState().opened?.project ?? project));
    setProblem(error);
    return error === undefined;
  };
  const add = (material: Material) => write(() => [{ record: "material", value: material }]);
  const made = project.parts.filter((p) => p.mass.from === "calculated");

  return (
    <div className="grid max-w-2xl content-start gap-4">
      <Problem error={problem} />
      <Total project={project} />
      {made.length > 0 && project.materials.length > 0 && (
        <section aria-labelledby="made-of" className="grid gap-2">
          <h2 id="made-of" className="font-medium">
            What the parts are made of
          </h2>
          {made.map((part) =>
            part.mass.from === "calculated" ? (
              <label key={part.id} className="flex items-center gap-2">
                <Picture
                  of={project.materials.find((m) => m.id === (part.mass as { material_id: string }).material_id)}
                />
                <span className="w-32 min-w-0 break-words">{part.name}</span>
                <select
                  className={select}
                  value={part.mass.material_id}
                  disabled={readOnly || state.busy !== undefined}
                  onChange={(e) =>
                    void write((now) => {
                      const current = now.parts.find((p) => p.id === part.id);
                      if (current?.mass.from !== "calculated") return [];
                      const mass = { ...current.mass, material_id: e.target.value };
                      return [{ record: "part", value: { ...current, mass } }];
                    })
                  }
                >
                  {!project.materials.some(
                    (m) => part.mass.from === "calculated" && m.id === part.mass.material_id,
                  ) && <option value={part.mass.material_id}>A missing material</option>}
                  {project.materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null,
          )}
        </section>
      )}
      <section aria-labelledby="in-project" className="grid gap-1">
        <h2 id="in-project" className="font-medium">
          In this project
        </h2>
        {project.materials.length === 0 ? (
          <p className="text-muted-foreground">No materials yet. Add one from the library below.</p>
        ) : (
          <ul aria-label="Materials in this project" className="divide-y">
            {project.materials.map((m) => (
              <li key={m.id} className="flex items-start gap-3 py-2">
                <Picture of={m} />
                <div className="grid min-w-0 gap-1">
                  <p>
                    <span className="font-medium">{m.name}</span>{" "}
                    <span className="text-muted-foreground">{figureText(figureOf(m, "density"))}</span>
                  </p>
                  <Where material={m} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Library have={project.materials} readOnly={readOnly} add={(m) => void add(m)} />
      {!readOnly && project.parts.length > 0 && (
        <Fold id="weigh" title="Correct by weighing">
          <Weigh parts={project.parts} materials={project.materials} write={write} />
        </Fold>
      )}
      {!readOnly && <Datasheet have={project.materials} add={add} />}
    </div>
  );
}
