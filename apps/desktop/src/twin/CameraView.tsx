// What the product's cameras see in the simulation, one small picture each.

import { useEffect, useRef, useSyncExternalStore } from "react";
import { feedOf, type Picture } from "./camera";
import type { TwinStore } from "./store";

export function CameraView({ store }: { store: TwinStore }) {
  const feed = feedOf(store);
  useSyncExternalStore(feed.watch, () => feed.pictures.map((p) => p.id).join(" "));
  if (feed.pictures.length === 0) return null;
  return (
    <div className="pointer-events-none absolute bottom-10 left-2 flex gap-2">
      {feed.pictures.map((picture) => (
        <Seen key={picture.id} store={store} picture={picture} />
      ))}
    </div>
  );
}

function Seen({ store, picture: { id, name } }: { store: TwinStore; picture: Picture }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const feed = feedOf(store);
    const copy = () => {
      const from = feed.pictures.find((p) => p.id === id)?.canvas;
      if (from) canvas.current?.getContext("2d")?.drawImage(from, 0, 0, 320, 240);
    };
    copy();
    return feed.watch(copy);
  }, [store, id]);
  return (
    <figure className="w-40 rounded-2xl bg-card p-1">
      <canvas
        ref={canvas}
        width={320}
        height={240}
        role="img"
        aria-label={`What ${name} sees in the simulation`}
        className="w-full rounded-xl"
      />
      <figcaption className="truncate px-1 text-muted-foreground text-xs">{name} view, simulated</figcaption>
    </figure>
  );
}
