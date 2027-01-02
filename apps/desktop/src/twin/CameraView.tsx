import type { Project } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import { useEffect, useRef } from "react";
import { drawRoom } from "../../../../crates/core/src/preview/room.mjs";
import { cameraAim } from "./camera";
import type { TwinStore } from "./store";

/** What the product's camera sees in the simulation: a pretend room that moves as the camera does. */
export function CameraView({
  store,
  project,
  held,
}: {
  store: TwinStore;
  project: Project;
  /** Places that are shown in place of the run's, as while a joint is dragged. */
  held?: Frame["places"] | undefined;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const has = cameraAim(project) !== undefined;
  useEffect(() => {
    const draw = () => {
      const ctx = canvas.current?.getContext("2d");
      const aim = cameraAim(project, held ?? store.getState().frame?.places);
      if (ctx && aim) drawRoom(ctx, ctx.canvas.width, ctx.canvas.height, aim.yaw, aim.pitch);
    };
    draw();
    return store.onFrame(draw);
  }, [store, project, held]);
  if (!has) return null;
  return (
    <figure className="pointer-events-none absolute bottom-10 left-2 w-40 rounded-2xl bg-card p-1">
      <canvas
        ref={canvas}
        width={320}
        height={240}
        className="w-full rounded-lg"
        aria-label="What the camera sees in the simulation"
      />
      <figcaption className="px-1 pt-1 text-xs text-muted-foreground">Camera view, simulated</figcaption>
    </figure>
  );
}
