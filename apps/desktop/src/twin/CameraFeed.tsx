// What the product's cameras see in the simulation, drawn whether or not the
// model is on screen, for the app and for whoever shows the pictures.

import { useEffect } from "react";
import { useMeshes } from "../cad/use-meshes";
import { useProject } from "../context";
import { cameras, feedOf, type Picture } from "./camera";
import { fill, show } from "./fill";
import { View } from "./scene";
import { useTwin } from "./use-twin";

const [WIDE, HIGH] = [640, 480];
/** Fifteen pictures a second, as the camera's stream has. */
const EVERY_ms = 66;

export function CameraFeed() {
  const { project } = useProject().opened;
  const { store, state } = useTwin();
  const meshes = useMeshes();
  const { shapes } = state;
  useEffect(() => {
    const canvas = document.createElement("canvas");
    let view: View;
    try {
      const up = project.manifest.up ?? [0, 1, 0];
      view = new View(
        canvas,
        canvas,
        document.createElement("div"),
        up,
        () => {},
        () => {},
      );
    } catch {
      return;
    }
    view.vivid = view.eyes = true;
    view.resize(WIDE, HIGH);
    const feed = feedOf(store);
    const pictures: Picture[] = cameras(project).map(({ id, name }) => {
      const picture = Object.assign(document.createElement("canvas"), { width: WIDE, height: HIGH });
      return { id, name, canvas: picture };
    });
    const scenes = new Map(cameras(project).map((c) => [c.id, c.scene]));
    const recorded = fill(view, project, shapes, meshes);
    let timer: number | undefined;
    const take = () => {
      timer = undefined;
      const { frame } = store.getState();
      view.work(feed.held ? undefined : frame?.readings);
      view.place({ ...recorded, ...(feed.held ?? frame?.places) }, false, true);
      show(view, project, frame, recorded);
      const seen = pictures.filter(({ id, canvas }) => {
        const drawn = view.see(id, scenes.get(id) ?? "office");
        if (drawn) canvas.getContext("2d")?.drawImage(drawn, 0, 0, WIDE, HIGH);
        return drawn;
      });
      feed.show(seen);
    };
    const soon = () => {
      timer ??= window.setTimeout(take, EVERY_ms);
    };
    take();
    const off = [store.onFrame(soon), feed.whenHeld(soon)];
    return () => {
      for (const stop of off) stop();
      window.clearTimeout(timer);
      feed.show([]);
      view.dispose();
    };
  }, [store, project, shapes, meshes]);
  return null;
}
