import { useEffect, useState } from "react";
import { useCad, useCadState } from "./context";
import type { Mesh } from "./files";

const none: Record<string, Mesh> = {};
/** What was last read, so that a view that comes back draws it at once. */
const last = new WeakMap<object, Record<string, Mesh>>();

/** The triangles of every part whose shape could be read. One that cannot be drawn is told of in the Parts panel. */
export function useMeshes(): Record<string, Mesh> {
  const cad = useCad();
  const shapes = useCadState(cad)?.shapes;
  const [meshes, setMeshes] = useState(() => (cad && last.get(cad)) || none);
  useEffect(() => {
    if (!cad || !shapes) return;
    let current = true;
    const ready = Object.entries(shapes).flatMap(([id, s]) => (s.read === "done" ? [id] : []));
    void Promise.all(
      ready.map((id) =>
        cad.mesh(id).then(
          (mesh) => (mesh ? [[id, mesh] as const] : []),
          () => [],
        ),
      ),
    ).then((read) => {
      if (!current) return;
      const next = Object.fromEntries(read.flat());
      last.set(cad, next);
      // The same shapes again must not draw the view anew.
      setMeshes((now) => {
        const ids = Object.keys(next);
        const same = ids.length === Object.keys(now).length && ids.every((id) => next[id] === now[id]);
        return same ? now : next;
      });
    });
    return () => {
      current = false;
    };
  }, [cad, shapes]);
  return meshes;
}
