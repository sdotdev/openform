// A concept sketch, shown as a picture and nothing else: an image runs no code and
// fetches nothing, and an agent may have drawn it. A file in the folder can hold one
// longer than any agent may hand over, so that is not drawn at all.
import { MOST_SKETCH } from "../../guide/blocks";

export function Picture({ svg, name, className }: { svg: string; name: string; className?: string }) {
  if (svg.length > MOST_SKETCH + 100) return null;
  return (
    <img
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
      alt={`Concept sketch: ${name}`}
      className={`sketch-paper w-full rounded-2xl object-contain p-3 ${className ?? ""}`}
    />
  );
}
