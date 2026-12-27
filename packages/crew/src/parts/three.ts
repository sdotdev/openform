import { type Camera, type Mesh, type Object3D, Raycaster, Vector2, Vector3 } from "three";
import type { Vec3 } from "../crew";
import { hull, type Pt } from "./geometry";
import type { PartsSurface } from "./surface";

export interface ScenePart {
  id: string;
  label: string;
  object: Object3D;
}

const ray = new Raycaster();
const v = new Vector3();

/** Lets the overlay work on a Three.js scene. Outlines are convex, so a part with a hollow gets a loop around the whole of it. */
export function sceneSurface(parts: readonly ScenePart[], camera: Camera, width: number, height: number): PartsSurface {
  camera.updateMatrixWorld();
  const toPixels = (world: Vector3): Pt => {
    world.project(camera);
    return { x: ((world.x + 1) / 2) * width, y: ((1 - world.y) / 2) * height };
  };
  const byId = new Map(parts.map((p) => [p.id, p]));
  return {
    width,
    height,
    parts: parts.map(({ id, label, object }) => {
      object.updateWorldMatrix(true, true);
      const points: Pt[] = [];
      object.traverse((o) => {
        const at = (o as Mesh).geometry?.getAttribute("position");
        if (at)
          for (let i = 0; i < at.count; i++)
            points.push(toPixels(v.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld)));
      });
      return { id, label, outline: hull(points) };
    }),
    project(partId, [x, y, z]) {
      const part = byId.get(partId);
      v.set(x, y, z);
      return toPixels(part ? part.object.localToWorld(v) : v);
    },
    lift(partId, at, near) {
      const part = byId.get(partId);
      if (!part) return near;
      const depth = part.object.localToWorld(new Vector3(...near)).project(camera).z;
      const p = part.object.worldToLocal(
        new Vector3((at.x / width) * 2 - 1, 1 - (at.y / height) * 2, depth).unproject(camera),
      );
      return [p.x, p.y, p.z];
    },
    pick({ x, y }) {
      ray.setFromCamera(new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), camera);
      const hit = ray.intersectObjects(
        parts.map((p) => p.object),
        true,
      )[0];
      const part =
        hit &&
        parts.find((p) => {
          let o: Object3D | null = hit.object;
          while (o && o !== p.object) o = o.parent;
          return !!o;
        });
      if (!hit || !part) return;
      const p = part.object.worldToLocal(hit.point.clone());
      return { partId: part.id, point: [p.x, p.y, p.z] as Vec3 };
    },
  };
}
