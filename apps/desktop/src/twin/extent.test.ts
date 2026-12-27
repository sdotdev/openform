import { Group, Mesh, Quaternion, Vector3 } from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { describe, expect, it } from "vitest";
import { extent } from "./extent";

/** A 40 mm disc, 4 mm thick, lying flat when y is up. */
function disc() {
  const points = Array.from({ length: 360 }, (_, degree) => {
    const a = (degree * Math.PI) / 180;
    return [-2, 2].map((y) => new Vector3(20 * Math.cos(a), y, 20 * Math.sin(a)));
  }).flat();
  const group = new Group();
  group.add(new Mesh(new ConvexGeometry(points)));
  return group;
}

const Y_UP = new Quaternion();
const sizes = (group: Group, upright = Y_UP) =>
  extent([group], upright)
    .getSize(new Vector3())
    .toArray()
    .map((n) => Number(n.toFixed(2)));

describe("extent", () => {
  it("measures a turned round part by its points", () => {
    const group = disc();
    group.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
    expect(sizes(group)).toEqual([40, 4, 40]);
  });

  it("gives width, height and depth along the product's up", () => {
    const group = disc();
    const upright = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(0, 0, 1));
    group.quaternion.copy(upright);
    expect(sizes(group, upright)).toEqual([40, 4, 40]);
  });

  it("leaves out what is not drawn", () => {
    const group = disc();
    group.visible = false;
    expect(extent([group], Y_UP).isEmpty()).toBe(true);
  });
});
