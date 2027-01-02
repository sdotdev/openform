// The product as far as one step, with what that step puts in lit. It is the 3D
// tab's own view, so nothing is drawn that the model does not hold.
import type { GuideStep, Project } from "@openform/contracts";
import { WrenchLayered } from "@openform/ui/icons";
import { useEffect, useRef, useState } from "react";
import { arrange, BED_MM, GAP_MM } from "../../cad/plate";
import { useMeshes } from "../../cad/use-meshes";
import { realColourOf } from "../../twin/colours";
import { type Places, View } from "../../twin/scene";
import { useTwin } from "../../twin/use-twin";

/** The pieces that are in once step `at` is done. */
export function piecesBy(steps: readonly GuideStep[], at: number) {
  const now = new Set<string>(steps[at]?.step.pieces ?? []);
  // What was tried on the breadboard is not yet part of the product.
  const built = steps.slice(0, at + 1).filter((s) => !s.step.breadboard);
  const all = new Set<string>(built.flatMap((s) => s.step.pieces ?? []));
  return { all, now };
}

/** What a first step that only prints shows: every printed piece, though each goes in later. */
export function printedAtStart(steps: readonly GuideStep[], at: number, project: Project): Set<string> | undefined {
  const first = steps[0]?.step;
  if (at !== 0 || !first || first.breadboard || first.wires?.length || first.parts?.length) return;
  const printed = new Set(
    project.parts.flatMap((p) => (p.mass.from === "calculated" && p.mass.process?.process === "printed" ? [p.id] : [])),
  );
  const made = project.instances.filter((i) => printed.has(i.part_id)).map((i) => i.id);
  const pieces = first.pieces ?? [];
  return pieces.length > 0 && pieces.every((id) => made.includes(id)) ? new Set(made) : undefined;
}

export function StepPicture({ steps, at }: { steps: readonly GuideStep[]; at: number }) {
  const { state, project } = useTwin();
  const meshes = useMeshes();
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixel = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>();
  const [failed, setFailed] = useState(false);
  const up = (project.manifest.up ?? [0, 1, 0]).join(" ");

  useEffect(() => {
    if (!canvas.current || !pixel.current || !labels.current) return;
    let made: View;
    try {
      made = new View(
        canvas.current,
        pixel.current,
        labels.current,
        up.split(" ").map(Number) as [number, number, number],
        () => {},
        () => {},
      );
    } catch {
      setFailed(true);
      return;
    }
    const size = new ResizeObserver(([entry]) => {
      if (entry) made.resize(entry.contentRect.width, entry.contentRect.height);
    });
    size.observe(canvas.current);
    made.vivid = true;
    setView(made);
    return () => {
      size.disconnect();
      made.dispose();
      setView(undefined);
    };
  }, [up]);

  const printing = printedAtStart(steps, at, project);
  const { all, now } = printing ? { all: printing, now: printing } : piecesBy(steps, at);
  const drawn = drawable(project, all, (id) => Boolean(meshes[id] ?? state.shapes[id]));
  // A new list each time the steps are read, so its words decide.
  const key = `${[...all].join(" ")}|${[...now].join(" ")}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the two sets.
  useEffect(() => {
    if (!view) return;
    const colour = (partId: string) => {
      const part = project.parts.find((p) => p.id === partId);
      return part && realColourOf(project, part);
    };
    view.show(
      drawn.map((i) => ({
        id: i.id,
        solids: state.shapes[i.part_id] ?? [],
        mesh: meshes[i.part_id],
        colour: colour(i.part_id),
      })),
    );
    const places: Places = Object.fromEntries(
      drawn.flatMap((i) => (i.place.state === "known" ? [[i.id, { at_mm: i.place.at_mm, turn: i.place.turn }]] : [])),
    );
    // Parts just printed lie apart on the table, as on the print bed, and not where they will go.
    if (printing && printing.size > 1 && up === "0 0 1") {
      const shapes = drawn.flatMap((i) => {
        const shape = meshes[i.part_id];
        return shape ? [{ id: i.id, shape }] : [];
      });
      for (const { id, plate, at_mm, turn } of arrange(shapes).placed) {
        places[id] = { at_mm: [at_mm[0] + plate * (BED_MM + GAP_MM), at_mm[1], at_mm[2]], turn };
      }
    }
    view.stand(places);
    // As while it moves: no measure lines, which have no words here.
    view.place(places, true, true);
    view.outline(now);
    // Close on what goes in, with some of what is around it.
    view.fit(now.size > 0 ? now : undefined);
    if (now.size > 0) view.zoom(1.5);
    view.lookIn(now);
    view.arrive(now, (id) => {
      const part = drawn.find((i) => i.id === id)?.part_id;
      return part === undefined ? undefined : state.shapes[part];
    });
  }, [view, key, project, state.shapes, meshes]);

  const lost = [...now].filter((id) => !drawn.some((i) => i.id === id)).length;
  if (failed) return null;
  // Kept while there is nothing to draw, as the shapes come a moment later.
  return (
    <>
      {/* A step that puts nothing in, before anything is in: the tool, large, and no empty box. */}
      {all.size === 0 && (
        <div aria-hidden="true" className="grid min-h-64 flex-1 place-items-center rounded-2xl bg-muted/50">
          <WrenchLayered className="size-32" />
        </div>
      )}
      <figure className="flex min-h-0 flex-col gap-1" hidden={drawn.length === 0}>
        <div className="relative min-h-64 flex-1 overflow-hidden rounded-2xl bg-muted/50">
          <canvas
            key={up}
            ref={canvas}
            role="img"
            aria-label={`The product after this step: ${drawn.length} ${drawn.length === 1 ? "piece" : "pieces"}, ${now.size - lost} of them new.`}
            className="absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing"
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (e.buttons === 1) view?.turn(-e.movementX * 0.01, e.movementY * 0.01);
            }}
            onWheel={(e) => view?.zoom(e.deltaY > 0 ? 1.1 : 0.9)}
          />
          <div ref={labels} hidden />
          <div ref={pixel} aria-hidden="true" className="pointer-events-none absolute" />
        </div>
        <p aria-hidden="true" className="text-muted-foreground text-sm">
          Drag to spin
        </p>
        {lost > 0 && (
          <figcaption className="text-muted-foreground text-sm">
            {lost === 1 ? "One new piece has" : `${lost} new pieces have`} no shape or place, so it is not drawn.
          </figcaption>
        )}
      </figure>
    </>
  );
}

function drawable(project: Project, wanted: Set<string>, shaped: (partId: string) => boolean) {
  return project.instances.filter((i) => wanted.has(i.id) && i.place.state === "known" && shaped(i.part_id));
}
