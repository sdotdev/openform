// A concept sketch, shown as a picture and nothing else: an image runs no code and
// fetches nothing, and an agent may have drawn it.
export function Picture({ svg, name, className }: { svg: string; name: string; className?: string }) {
  return (
    <img
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
      alt={`Concept sketch: ${name}`}
      className={`sketch-paper w-full rounded-2xl object-contain p-3 ${className ?? ""}`}
    />
  );
}
