import { BoxGeometry, CylinderGeometry, Mesh, PerspectiveCamera, SphereGeometry } from "three";
import { expect, it, vi } from "vitest";
import type { Pt } from "../src/parts/geometry";
import { outermost, sceneSurface } from "../src/parts/three";

const camera = new PerspectiveCamera(26, 1.4, 10, 4000);
camera.position.set(-300, 300, 700);
camera.lookAt(0, 0, 0);

const area = (loop: readonly Pt[]) =>
  Math.abs(
    loop.reduce((sum, a, i) => {
      const b = loop[(i + 1) % loop.length] as Pt;
      return sum + a.x * b.y - b.x * a.y;
    }, 0) / 2,
  );
const outline = (mesh: Mesh) =>
  sceneSurface([{ id: "p", label: "P", object: mesh }], camera, 1100, 780).parts[0]?.outline ?? [];
/** The same shape in pieces small enough that every point counts. */
const exact = (mesh: Mesh) => {
  const at = mesh.geometry.getAttribute("position");
  const whole = new Mesh();
  for (let from = 0; from < at.count; from += 100) {
    const part = mesh.geometry.clone();
    part.setAttribute("position", at.clone());
    const few = part.getAttribute("position").array.slice(from * 3, (from + 100) * 3);
    part.setAttribute("position", new (at.constructor as typeof import("three").BufferAttribute)(few, 3));
    part.setIndex(null);
    whole.add(new Mesh(part));
  }
  return outline(whole);
};

it.each([
  ["a ball", new SphereGeometry(80, 60, 40), 0.03],
  ["a long thin rod", new CylinderGeometry(3, 3, 400, 90, 10), 0.03],
  ["a thin plate", new CylinderGeometry(150, 150, 1, 200, 4), 0.03],
  ["a box of many points", new BoxGeometry(100, 40, 60, 12, 12, 12), 0.001],
])("keeps the outline of %s with few of its points", (_, geometry, off) => {
  const mesh = new Mesh(geometry);
  const all = area(exact(mesh));
  expect(all).toBeGreaterThan(100);
  expect(area(outline(mesh)) / all).toBeGreaterThan(1 - off);
  expect(area(outline(mesh)) / all).toBeLessThan(1.0001);
  expect(outermost(geometry.getAttribute("position")).length).toBeLessThanOrEqual(128);
});

it("reads a large shape once, and again only when it changed", () => {
  const mesh = new Mesh(new SphereGeometry(80, 60, 40));
  const at = mesh.geometry.getAttribute("position");
  const reads = vi.spyOn(at, "getX");
  const before = area(outline(mesh));
  const once = reads.mock.calls.length;
  expect(once).toBeGreaterThanOrEqual(at.count);
  mesh.position.x = 5;
  outline(mesh);
  expect(reads).toHaveBeenCalledTimes(once);
  mesh.position.x = 0;
  at.array.forEach((n, i) => {
    at.array[i] = n / 2;
  });
  (at as import("three").BufferAttribute).needsUpdate = true;
  expect(area(outline(mesh))).toBeLessThan(before / 3);
});

it("keeps every point of a small shape", () => {
  const at = new BoxGeometry(1, 2, 3).getAttribute("position");
  expect(outermost(at)).toHaveLength(at.count);
});
