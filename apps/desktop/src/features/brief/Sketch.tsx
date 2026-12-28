// A line drawing of the product from the front and from above, made from the
// shapes of its parts, with the overall sizes. Nothing is drawn that has no shape.
import { useMemo } from "react";
import { BufferAttribute, BufferGeometry, EdgesGeometry, Quaternion, Vector3 } from "three";
import { useMeshes } from "../../cad/use-meshes";
import { useProject } from "../../context";

type Point = [number, number, number];
/** Only edges where the faces meet at more than this many degrees are drawn. */
const SHARP = 30;

export default function Sketch() {
  const { project } = useProject().opened;
  const meshes = useMeshes();
  const drawn = useMemo(() => {
    const up = (project.manifest.up ?? [0, 1, 0]).map(Math.abs);
    const high = up.indexOf(Math.max(...up));
    const wide = high === 0 ? 1 : 0;
    const deep = 3 - high - wide;
    const lines: [Point, Point][] = [];
    let pieces = 0;
    for (const { part_id, place } of project.instances) {
      const mesh = meshes[part_id];
      if (!mesh || place.state !== "known") continue;
      pieces += 1;
      const flat = new BufferGeometry();
      flat.setAttribute("position", new BufferAttribute(mesh.positions, 3));
      flat.setIndex(new BufferAttribute(mesh.triangles, 1));
      const edges = new EdgesGeometry(flat, SHARP);
      const at = edges.getAttribute("position");
      const turn = new Quaternion(...place.turn);
      const point = (i: number) =>
        new Vector3()
          .fromBufferAttribute(at, i)
          .applyQuaternion(turn)
          .add(new Vector3(...place.at_mm))
          .toArray();
      for (let i = 0; i + 1 < at.count; i += 2) lines.push([point(i), point(i + 1)]);
      flat.dispose();
      edges.dispose();
    }
    if (!lines.length) return undefined;
    const view = (across: number, upward: number) => {
      const xs = lines.flatMap(([a, b]) => [a[across] as number, b[across] as number]);
      const ys = lines.flatMap(([a, b]) => [a[upward] as number, b[upward] as number]);
      // Not by spreading: a mesh can have more points than a call takes arguments.
      const least = (list: number[]) => list.reduce((m, n) => Math.min(m, n), Infinity);
      const most = (list: number[]) => list.reduce((m, n) => Math.max(m, n), -Infinity);
      const [left, right, low, top] = [least(xs), most(xs), least(ys), most(ys)];
      const path = lines
        .map(([a, b]) =>
          [a, b]
            .map(
              (p, i) =>
                `${i ? "L" : "M"}${((p[across] as number) - left).toFixed(1)} ${(top - (p[upward] as number)).toFixed(1)}`,
            )
            .join(""),
        )
        .join("");
      return { path, width: right - left, height: top - low };
    };
    return { front: view(wide, high), above: view(wide, deep), pieces };
  }, [project, meshes]);
  if (!drawn) return null;
  const without = project.instances.length - drawn.pieces;
  return (
    <figure className="dots rounded-2xl bg-card p-4">
      <p className="pb-3 text-xs text-muted-foreground">Engineering drawing, from the shapes of the parts</p>
      <div className="grid grid-cols-2 items-end gap-6 max-sm:grid-cols-1">
        {(
          [
            ["From the front", drawn.front],
            ["From above", drawn.above],
          ] as const
        ).map(([name, { path, width, height }]) => (
          <div key={name} className="grid justify-items-center gap-2">
            <svg
              role="img"
              aria-label={`${name}: ${Math.round(width)} by ${Math.round(height)} mm`}
              viewBox={`-2 -2 ${width + 4} ${height + 4}`}
              className="max-h-48 w-full"
            >
              <path d={path} fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            </svg>
            <span className="text-xs text-muted-foreground">
              {name} · {Math.round(width)} × {Math.round(height)} mm
            </span>
          </div>
        ))}
      </div>
      {without > 0 && (
        <figcaption className="mt-2 text-center text-xs text-muted-foreground">
          {without} of {project.instances.length} pieces have no shape or place yet.
        </figcaption>
      )}
    </figure>
  );
}
