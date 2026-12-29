import { Box3, PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "vitest";
import { distance } from "./studio";

test.each([
  ["tall and thin", [2, 400, 2]],
  ["flat and wide", [400, 2, 50]],
  ["deep", [20, 20, 400]],
])("all of a %s product is in the picture, and fills much of it", (_, [w, h, d]) => {
  const half = new Vector3(w, h, d).multiplyScalar(0.5);
  const box = new Box3(half.clone().negate(), half);
  const camera = new PerspectiveCamera(28, 1.6, 0.1, 100_000);
  const from = new Vector3(0.65, 0.5, 1).normalize();
  camera.position.copy(from).multiplyScalar(distance(box, from, camera));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  let most = 0;
  for (const x of [-half.x, half.x])
    for (const y of [-half.y, half.y])
      for (const z of [-half.z, half.z]) {
        const seen = new Vector3(x, y, z).project(camera);
        most = Math.max(most, Math.abs(seen.x), Math.abs(seen.y));
      }
  expect(most).toBeLessThan(1);
  expect(most).toBeGreaterThan(0.6);
});
