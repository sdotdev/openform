// The piece that was picked in the model: what is known of it, and its sizes.

import type { Instance } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import { Button } from "@openform/ui";
import { type ReactNode, useContext } from "react";
import { useProject } from "../context";
import { ViewsContext } from "../features/shell/views";
import { AskAbout, SinceAsked } from "../guide/Point";
import { ByHand } from "./ByHand";
import { useCad, useCadState } from "./context";
import { Sizes } from "./FromCode";
import { filesOf, isCode, type Mesh } from "./files";
import { isOldWeight, OldWeight, Progress, ShapeOf, Weight } from "./PartsPanel";

export function Picked({
  piece,
  meshes,
  show,
  close,
  children,
}: {
  piece: Instance;
  meshes: Record<string, Mesh>;
  /** Shows the pieces somewhere else for a moment, or as they are again. */
  show: (places: Frame["places"] | undefined) => void;
  close: () => void;
  /** What learning mode says of it. */
  children?: ReactNode;
}) {
  const { opened } = useProject();
  const { project } = opened;
  const views = useContext(ViewsContext);
  const cad = useCad();
  const state = useCadState(cad);
  const part = project.parts.find((p) => p.id === piece.part_id);
  if (!part) return null;
  const { source, made } = filesOf(project, part.id);
  const shape = state?.shapes[part.id];
  const busy = state?.work?.partId === part.id;
  const pieces = project.instances.filter((i) => i.part_id === part.id).length;
  const sizes = source && isCode(source.cad.path) && shape?.read === "done" ? (shape.shape.sizes ?? []) : undefined;
  return (
    <section
      data-under
      aria-label={`Picked: ${piece.name}`}
      className="-mx-1 grid max-h-60 shrink-0 gap-2 overflow-auto border-t px-1 pt-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">{piece.name}</h2>
        {part.name !== piece.name && <span className="text-muted-foreground">{part.name}</span>}
        <div className="ml-auto flex gap-2">
          <AskAbout subject={{ record: "part", id: part.id }} />
          {views && (
            <Button size="sm" variant="outline" onClick={() => views.show("parts")}>
              Go to Parts
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={close}>
            Pick nothing
          </Button>
        </div>
      </div>
      <SinceAsked record="part" id={part.id} />
      {children}
      {made && <ShapeOf shape={shape} busy={busy} />}
      <Weight project={project} part={part} choose={made && "Choose what it is made of in Parts."} />
      {!busy && isOldWeight(part, shape) && <OldWeight />}
      {cad && <ByHand piece={piece} meshes={meshes} cad={cad} show={show} />}
      {sizes && cad && state && (
        <>
          {pieces > 1 && <p>A change goes to all {pieces} pieces of this part.</p>}
          <p className="text-muted-foreground">
            These go by the part's own directions. In the product it can stand another way.
          </p>
          <Sizes part={part} sizes={sizes} cad={cad} state={state} readOnly={opened.access.mode === "read_only"} />
        </>
      )}
      {cad && state && <Progress cad={cad} state={state} partId={part.id} />}
    </section>
  );
}
