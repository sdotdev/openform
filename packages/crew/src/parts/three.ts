import {
  type BufferAttribute,
  type Camera,
  type InterleavedBufferAttribute,
  type Mesh,
  type Object3D,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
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

/** Spread evenly over a sphere, by turning each on by the golden angle. */
const directions = Array.from({ length: 128 }, (_, i) => {
  const z = 1 - (2 * i + 1) / 128;
  const flat = Math.sqrt(1 - z * z);
  const turn = i * Math.PI * (3 - Math.sqrt(5));
  return [Math.cos(turn) * flat, Math.sin(turn) * flat, z] as const;
});

type Positions = BufferAttribute | InterleavedBufferAttribute;
const kept = new WeakMap<Positions, { version: number; points: readonly Vector3[] }>();

/**
 * The points of a shape that its outline can go through. An imported part can
 * have hundreds of thousands of points, and the outline is made anew for every
 * drawing. So of a large shape it keeps the furthest point in each of 128
 * directions, worked out once. That can miss the edge of a round part by about
 * 2 percent of its size, and a shape of few points is always exact.
 */
export function outermost(at: Positions): readonly Vector3[] {
  const version = "data" in at ? at.data.version : at.version;
  const known = kept.get(at);
  if (known?.version === version) return known.points;
  const points: Vector3[] = [];
  if (at.count <= directions.length) {
    for (let i = 0; i < at.count; i++) points.push(new Vector3().fromBufferAttribute(at, i));
  } else {
    const low = new Vector3(Infinity, Infinity, Infinity);
    const high = new Vector3(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < at.count; i++) {
      v.fromBufferAttribute(at, i);
      low.min(v);
      high.max(v);
    }
    // As if it were as long as it is wide, so that a thin part keeps its round ends.
    const size = high.sub(low);
    const [sx, sy, sz] = [1 / (size.x || 1), 1 / (size.y || 1), 1 / (size.z || 1)];
    const best = new Float64Array(directions.length).fill(-Infinity);
    const which = new Uint32Array(directions.length);
    const flat = new Float64Array(directions.flat());
    for (let i = 0; i < at.count; i++) {
      const x = (at.getX(i) - low.x) * sx;
      const y = (at.getY(i) - low.y) * sy;
      const z = (at.getZ(i) - low.z) * sz;
      for (let d = 0, f = 0; d < best.length; d++, f += 3) {
        const far = x * (flat[f] as number) + y * (flat[f + 1] as number) + z * (flat[f + 2] as number);
        if (far > (best[d] as number)) {
          best[d] = far;
          which[d] = i;
        }
      }
    }
    for (const i of new Set(which)) points.push(new Vector3().fromBufferAttribute(at, i));
  }
  kept.set(at, { version, points });
  return points;
}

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
        if (at) for (const p of outermost(at)) points.push(toPixels(v.copy(p).applyMatrix4(o.matrixWorld)));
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
