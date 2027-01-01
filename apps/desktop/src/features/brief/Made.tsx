// The parts and wires of the product, each on one line. What is not wanted is taken
// out here.
import type { CommandError, Project, RecordRef } from "@openform/contracts";
import { Button } from "@openform/ui";
import { X as XIcon } from "@openform/ui/icons";
import { type ReactNode, useState } from "react";
import { useProject } from "../../context";
import { takingBack } from "../../guide/apply";
import { Problem } from "../../Problem";
import { visible } from "../../sessions/visible";

/** Takes something out, and holds on to why it did not work. */
export function useTakeOut() {
  const { session } = useProject();
  const [problem, setProblem] = useState<CommandError>();
  return {
    problem,
    takeOut: async (targets: (project: Project) => RecordRef[]) => {
      const project = session.getState().opened?.project;
      if (project) setProblem(await session.remove(targets(project)));
    },
  };
}

export function Out({ what, onClick }: { what: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="shrink-0 text-muted-foreground"
      aria-label={`Remove ${what}`}
      title="Remove"
      onClick={onClick}
    >
      <XIcon aria-hidden />
    </Button>
  );
}

export function Row({ children, made }: { children: ReactNode; made?: string }) {
  return (
    <li
      data-made={made}
      className="-mx-2 flex min-h-9 items-center gap-2 rounded-lg px-2 break-words hover:bg-muted/60"
    >
      {children}
    </li>
  );
}

export function Parts() {
  const { opened } = useProject();
  const { project } = opened;
  const readOnly = opened.access.mode !== "read_write";
  const { problem, takeOut } = useTakeOut();
  /** A part whose wires or shape would go with it, while openform asks. */
  const [asked, setAsked] = useState<string>();
  if (!project.parts.length) return null;
  const wiresOf = (partId: string) => {
    const pieces = new Set(project.instances.filter((i) => i.part_id === partId).map((i) => i.id));
    return project.wires.filter((w) => pieces.has(w.from.instance_id) || pieces.has(w.to.instance_id)).length;
  };
  const shaped = (partId: string) =>
    project.artifacts.some((a) => a.kind === "shape" && a.about?.record === "part" && a.about.id === partId);
  const end = ({ instance_id, pin_id }: Project["wires"][number]["from"]) => {
    const piece = project.instances.find((i) => i.id === instance_id);
    const pin = project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
    return visible(`${piece?.name ?? "a piece"} ${pin?.label ?? pin_id}`);
  };
  const remove = (id: string) => {
    setAsked(undefined);
    void takeOut((now) => takingBack([{ record: "part", id }], now));
  };
  return (
    <section aria-label="Parts and wires" className="space-y-1">
      <h3 className="flex items-baseline gap-2 text-base font-semibold">
        Parts <span className="text-xs font-normal text-muted-foreground">{project.parts.length}</span>
      </h3>
      <Problem error={problem} />
      {/* Each in a box of its own, so that its button is beside its name. */}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2">
        {project.parts.map((part) => {
          const name = visible(part.name);
          const wires = wiresOf(part.id);
          const goes = [wires > 0 && `${wires} wire${wires === 1 ? "" : "s"}`, shaped(part.id) && "its shape"]
            .filter(Boolean)
            .join(" and ");
          return (
            <li
              key={part.id}
              className={`flex min-h-11 items-center gap-2 rounded-xl bg-card py-1 pr-1.5 pl-3 break-words ${asked === part.id ? "col-span-full" : ""}`}
            >
              <span className="min-w-0 flex-1">
                {name}
                {part.count > 1 && <span className="text-muted-foreground"> × {part.count}</span>}
              </span>
              {asked === part.id ? (
                <fieldset className="flex flex-wrap items-center justify-end gap-2">
                  <legend className="sr-only">
                    Removing {name} also removes {goes}.
                  </legend>
                  <span aria-hidden className="text-xs text-muted-foreground">
                    Also removes {goes}.
                  </span>
                  <Button size="sm" variant="destructive" onClick={() => remove(part.id)}>
                    Remove
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAsked(undefined)}>
                    Keep
                  </Button>
                </fieldset>
              ) : (
                !readOnly && <Out what={name} onClick={() => (goes ? setAsked(part.id) : remove(part.id))} />
              )}
            </li>
          );
        })}
      </ul>
      {project.wires.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            {project.wires.length} wire{project.wires.length === 1 ? "" : "s"}
          </summary>
          <ul>
            {project.wires.map((wire) => {
              const words = `${end(wire.from)} to ${end(wire.to)}`;
              return (
                <Row key={wire.id}>
                  <span className="min-w-0 flex-1">{words}</span>
                  {!readOnly && (
                    <Out what={words} onClick={() => void takeOut(() => [{ record: "wire", id: wire.id }])} />
                  )}
                </Row>
              );
            })}
          </ul>
        </details>
      )}
      <p className="text-xs text-muted-foreground">Nobody has checked sizes or wiring.</p>
    </section>
  );
}
