import { BoxGeometry, Group, Mesh, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { clearest, wireWays } from "./wire-path";

const block = (size: [number, number, number], at: [number, number, number]) => {
  const group = new Group().add(new Mesh(new BoxGeometry(...size)));
  group.position.set(...at);
  group.updateMatrixWorld();
  return group;
};
const up = new Vector3(0, 0, 1);
const left = block([10, 10, 4], [0, 0, 2]);
const right = block([10, 10, 4], [60, 0, 2]);
const a = { pin: new Vector3(0, 0, 4), piece: left };
const b = { pin: new Vector3(60, 0, 4), piece: right };

describe("a wire with no way of its own", () => {
  it("arcs from pin to pin where nothing is between them", () => {
    const pieces = [left, right];
    expect(clearest(wireWays(a, b, up, pieces), a, b, pieces)).toBe(0);
  });

  it("goes round a part that stands between them", () => {
    const pieces = [left, right, block([10, 30, 60], [30, 0, 30])];
    const ways = wireWays(a, b, up, pieces);
    const at = clearest(ways, a, b, pieces);
    expect(at).toBeGreaterThan(0);
    expect(Math.max(...ways[at]!.map((p) => p.z))).toBeGreaterThan(60);
  });

  it("leaves a pin that is under its part by the side of it", () => {
    const tall = block([10, 10, 40], [0, 0, 20]);
    const under = { pin: new Vector3(0, 0, 0), piece: tall };
    const pieces = [tall, right];
    const ways = wireWays(under, b, up, pieces);
    const way = ways[clearest(ways, under, b, pieces)]!;
    expect(way.some((p) => Math.abs(p.x) > 5 || Math.abs(p.y) > 5)).toBe(true);
  });

  it("goes no higher than what is between its ends, whatever stands taller elsewhere", () => {
    const pieces = [left, right, block([10, 30, 20], [30, 0, 10]), block([10, 10, 200], [0, 100, 100])];
    const ways = wireWays(a, b, up, pieces);
    const way = ways[clearest(ways, a, b, pieces)]!;
    expect(Math.max(...way.map((p) => p.z))).toBeLessThan(30);
  });
});
