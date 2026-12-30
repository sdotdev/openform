// The piece that was picked in the model: what is known of it, and its sizes.

import type { Instance, JointAt } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import { Button } from "@openform/ui";
import { PackageIcon, XIcon } from "lucide-react";
import { type ReactNode, useContext } from "react";
import { useProject } from "../context";
import { ViewsContext } from "../features/shell/views";
import { AskAbout, SinceAsked } from "../guide/Point";
import { ByHand } from "./ByHand";
import { CadTools } from "./CadTools";
import { useCad, useCadState } from "./context";
import { Sizes } from "./FromCode";
import { filesOf, isCode, type Mesh } from "./files";
import { isOldWeight, OldWeight, Progress, ShapeOf, Weight } from "./PartsPanel";

export function Picked({
  piece,
  meshes,
  show,
  close,
  pose,
  byHand,
  children,
}: {
  piece: Instance;
  meshes: Record<string, Mesh>;
  /** Shows the pieces somewhere else for a moment, or as they are again. */
  show: (places: Frame["places"] | undefined) => void;
  close: () => void;
  /** Where the joints are turned to in the model. */
  pose: readonly JointAt[];
  /** CAD mode: its shape can be changed by hand. */
  byHand?: boolean;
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
      // What a panel of this width needs: quiet rows to open, and fields that are seen.
      className="grid content-start gap-3 [&_input]:rounded-md [&_input]:bg-muted [&_summary]:no-underline"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="font-medium break-words">{piece.name}</h2>
          {part.name !== piece.name && <p className="text-xs text-muted-foreground">{part.name}</p>}
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          className="rounded-full"
          aria-label="Pick nothing"
          title="Pick nothing"
          onClick={close}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      <SinceAsked record="piece" id={piece.id} />
      {children}
      {made && <ShapeOf shape={shape} busy={busy} />}
      <Weight project={project} part={part} choose={made && "Choose what it is made of in Parts."} />
      {!busy && isOldWeight(part, shape) && <OldWeight />}
      {cad && <ByHand piece={piece} meshes={meshes} cad={cad} show={show} />}
      {byHand && cad && state && <CadTools piece={piece} meshes={meshes} cad={cad} state={state} />}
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
      <div className="flex flex-wrap gap-2 *:flex-1">
        <AskAbout subject={{ record: "piece", id: piece.id, pose }} />
        {views && (
          <Button size="sm" variant="secondary" className="rounded-full" onClick={() => views.show("parts")}>
            <PackageIcon aria-hidden />
            Go to Parts
          </Button>
        )}
      </div>
    </section>
  );
}
