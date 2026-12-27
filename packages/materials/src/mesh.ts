/** Triangles, as a CAD engine gives them. Every edge must join exactly two. */
export interface Mesh {
  /** x, y, z of each corner, in mm. */
  positions: ArrayLike<number>;
  /** Three corners for each triangle, seen anticlockwise from outside. */
  triangles: ArrayLike<number>;
}

/** x, y and z. */
export type Point = [number, number, number];
