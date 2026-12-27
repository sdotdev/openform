// How much room the drawn pieces take, along the product's own axes.
import { Box3, Mesh, type Object3D, type Quaternion, Vector3 } from "three";

/**
 * The box around every point of what is visible, in a frame where `upright`
 * turns y onto the product's up. Point by point, because a box round a turned
 * box is larger than the part: a disc would measure its diagonal.
 */
export function extent(objects: Iterable<Object3D>, upright: Quaternion): Box3 {
  const back = upright.clone().invert();
  const box = new Box3();
  const point = new Vector3();
  for (const object of objects) {
    if (!object.visible) continue;
    object.updateWorldMatrix(true, true);
    object.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const points = child.geometry.getAttribute("position");
      for (let at = 0; at < points.count; at += 1) {
        box.expandByPoint(point.fromBufferAttribute(points, at).applyMatrix4(child.matrixWorld).applyQuaternion(back));
      }
    });
  }
  return box;
}
