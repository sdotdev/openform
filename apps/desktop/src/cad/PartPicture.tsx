// The picture of a known part beside its name, and a box for one of the user's own, both in pixels.
import type { Part } from "@openform/contracts";
import { Sprite } from "@openform/ui";
import { useEffect, useRef } from "react";
import { lookOf } from "../wiring/looks";
import { pictureOf } from "../wiring/pictures";

/** A picture drawn on few dots and shown large, so that each dot is a square. */
function Pixelated({ src }: { src: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const picture = new Image();
    picture.onload = () => {
      const canvas = ref.current;
      const paint = canvas?.getContext("2d");
      if (!canvas || !paint) return;
      const scale = Math.min(canvas.width / picture.width, canvas.height / picture.height);
      const [w, h] = [picture.width * scale, picture.height * scale];
      paint.clearRect(0, 0, canvas.width, canvas.height);
      paint.drawImage(picture, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    };
    picture.src = src;
  }, [src]);
  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas takes no focus.
    <canvas
      ref={ref}
      aria-hidden="true"
      width={28}
      height={22}
      className="h-8 w-10 shrink-0 [image-rendering:pixelated]"
    />
  );
}

export function PartPicture({ part }: { part: Part | undefined }) {
  const look = part && lookOf(part);
  return look ? (
    <Pixelated src={pictureOf(look.drawn, part)} />
  ) : (
    <Sprite name="cube" className="h-8 w-10 shrink-0 p-1 text-primary-ink" />
  );
}
