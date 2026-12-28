// The product as far as one step, with what that step puts in lit. It is the 3D
// tab's own view, so nothing is drawn that the model does not hold.
import type { GuideStep, Project } from "@openform/contracts";
import { useEffect, useRef, useState } from "react";
import { useMeshes } from "../../cad/use-meshes";
import { colourOf } from "../../twin/colours";
import { type Places, View } from "../../twin/scene";
import { useTwin } from "../../twin/use-twin";

/** The pieces that are in once step `at` is done. */
export function piecesBy(steps: readonly GuideStep[], at: number) {
  const now = new Set<string>(steps[at]?.step.pieces ?? []);
  const all = new Set<string>(steps.slice(0, at + 1).flatMap((s) => s.step.pieces ?? []));
  return { all, now };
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
    setView(made);
    return () => {
      size.disconnect();
      made.dispose();
      setView(undefined);
    };
  }, [up]);

  const { all, now } = piecesBy(steps, at);
  const drawn = drawable(project, all, (id) => Boolean(meshes[id] ?? state.shapes[id]));
  // A new list each time the steps are read, so its words decide.
  const key = `${[...all].join(" ")}|${[...now].join(" ")}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the two sets.
  useEffect(() => {
    if (!view) return;
    const colour = (partId: string) => {
      const part = project.parts.find((p) => p.id === partId);
      return part && colourOf(project, part);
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
    view.stand(places);
    // As while it moves: no measure lines, which have no words here.
    view.place(places, true, true);
    view.light(now);
    view.fit();
  }, [view, key, project, state.shapes, meshes]);

  const lost = [...now].filter((id) => !drawn.some((i) => i.id === id)).length;
  if (failed) return null;
  // Kept while there is nothing to draw, as the shapes come a moment later.
  return (
    <figure className="grid gap-1" hidden={drawn.length === 0}>
      <div className="relative h-56 overflow-hidden rounded-2xl bg-muted/50">
        <canvas
          key={up}
          ref={canvas}
          role="img"
          aria-label={`The product after this step: ${drawn.length} ${drawn.length === 1 ? "piece" : "pieces"}, ${now.size - lost} of them new.`}
          className="absolute inset-0 size-full"
        />
        <div ref={labels} hidden />
        <div ref={pixel} aria-hidden="true" className="pointer-events-none absolute" />
      </div>
      {lost > 0 && (
        <figcaption className="text-muted-foreground text-sm">
          {lost === 1 ? "One new piece has" : `${lost} new pieces have`} no shape or place, so it is not drawn.
        </figcaption>
      )}
    </figure>
  );
}

function drawable(project: Project, wanted: Set<string>, shaped: (partId: string) => boolean) {
  return project.instances.filter((i) => wanted.has(i.id) && i.place.state === "known" && shaped(i.part_id));
}
