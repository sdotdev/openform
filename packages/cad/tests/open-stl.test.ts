import { expect, test } from "vitest";
import { CadClient, type CadProblem, type Point } from "../src/index.ts";
import { isStl, openStl } from "../src/open-stl.ts";
import { thread } from "./thread.ts";

type Triangle = [Point, Point, Point];
/** A box, with its faces to the outside or, for a hollow, to the inside. */
function box(size: Point, at: Point = [0, 0, 0], hollow = false): Triangle[] {
  const p = (x: number, y: number, z: number): Point => [at[0] + x * size[0], at[1] + y * size[1], at[2] + z * size[2]];
  const sides: [Point, Point, Point, Point][] = [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
    [p(1, 1, 0), p(0, 1, 0), p(0, 1, 1), p(1, 1, 1)],
    [p(0, 1, 0), p(0, 0, 0), p(0, 0, 1), p(0, 1, 1)],
  ];
  return sides.flatMap(([a, b, c, d]): Triangle[] =>
    hollow
      ? [
          [a, c, b],
          [a, d, c],
        ]
      : [
          [a, b, c],
          [a, c, d],
        ],
  );
}

function binary(triangles: Triangle[], head = "", marks = 0): Uint8Array {
  const view = new DataView(new ArrayBuffer(84 + 50 * triangles.length));
  new TextEncoder().encodeInto(head, new Uint8Array(view.buffer));
  view.setUint32(80, triangles.length, true);
  triangles.forEach((t, i) => {
    t.flat().forEach((x, k) => {
      view.setFloat32(84 + 50 * i + 12 + 4 * k, x, true);
    });
    view.setUint16(84 + 50 * i + 48, marks, true);
  });
  return new Uint8Array(view.buffer);
}

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (triangles: Triangle[], name = "arm bracket") =>
  bytes(
    `solid ${name}\n${triangles
      .map(
        (t) => `facet normal 0 0 0\nouter loop\n${t.map((p) => `vertex ${p.join(" ")}`).join("\n")}\nendloop\nendfacet`,
      )
      .join("\n")}\nendsolid ${name}\n`,
  );

const block = box([10, 20, 30], [5, 5, 5]);

test.each([
  ["binary", binary(block)],
  ["binary that begins like text", binary(block, "solid made by a program")],
  ["text", text(block)],
  ["text with Windows line ends", bytes(new TextDecoder().decode(text(block)).replaceAll("\n", "\r\n").toUpperCase())],
])("%s: the unit is asked for, and then sizes follow", (_, file) => {
  expect(isStl(file)).toBe(true);
  const asked = openStl(file, undefined);
  expect(asked).toMatchObject({ format: "STL", unit: null, size: [10, 20, 30] });
  expect(asked.bodies).toMatchObject([{ size_mm: null, volume_mm3: null, closed: true, faults: [] }]);
  const inches = openStl(file, 25.4);
  expect(inches.unit?.mm).toBe(25.4);
  expect(inches.bodies[0]?.volume_mm3).toBeCloseTo(6000 * 25.4 ** 3, 0);
  expect(inches.bodies[0]?.size_mm?.[2]).toBeCloseTo(762, 6);
});

test("a text file can have a name, and marks on triangles are not taken for colours", () => {
  expect(openStl(text(block), 1).bodies[0]?.name).toBe("arm bracket");
  const marked = openStl(binary(block, "", 0x801f), 1);
  expect(marked.bodies[0]?.colours).toEqual([]);
  expect(marked.not_read.join()).toContain("Extra marks");
  expect(openStl(binary(block), 1).not_read).toEqual([]);
});

test("lumps that do not touch are bodies, and a hollow belongs to the body around it", () => {
  const parts = [
    ...box([20, 20, 20]),
    ...box([5, 5, 5], [2, 2, 2], true),
    ...box([5, 5, 5], [12, 12, 12], true),
    ...box([1, 2, 3], [40, 0, 0]),
  ];
  const { bodies } = openStl(binary(parts), 1);
  expect(bodies.map((b) => Math.round(b.volume_mm3 ?? 0))).toEqual([8000 - 250, 6]);
  // The same hollow, but beside the body.
  const beside = openStl(binary([...box([20, 20, 20]), ...box([5, 5, 5], [30, 2, 2], true)]), 1);
  expect(beside.bodies[0]?.volume_mm3).toBeCloseTo(8000, 6);
  expect(beside.bodies[1]?.volume_mm3).toBeNull();
  expect(beside.bodies[1]?.faults.join()).toContain("inside out");
});

test("a surface with a gap, or a triangle turned round, has no volume", () => {
  const gap = openStl(binary(block.slice(1)), 1).bodies[0];
  expect(gap).toMatchObject({ closed: false, volume_mm3: null, faults: [expect.stringContaining("gaps")] });
  const [[a, b, c], ...rest] = block as [Triangle, ...Triangle[]];
  const turned = openStl(binary([[a, c, b], ...rest]), 1).bodies[0];
  expect(turned).toMatchObject({ volume_mm3: null, faults: [expect.stringContaining("wrong way")] });
  // Some programs write zero as -0 here and there.
  const signs = binary(box([1, 1, 1]).map((t, i) => (i % 2 ? t : (t.map((p) => p.map((x) => x || -0)) as Triangle))));
  expect(openStl(signs, 1).bodies).toMatchObject([{ closed: true, faults: [] }]);
  // A triangle with no surface does no harm.
  expect(openStl(binary([...block, [a, a, b]]), 1).bodies).toMatchObject([{ closed: true, faults: [] }]);
});

test("a surface that is there twice has no volume, but bodies may touch", () => {
  const other = block.map((_, i) => {
    const [[a, b, c], [, , d]] = [block[i - (i % 2)], block[i - (i % 2) + 1]] as [Triangle, Triangle];
    return (i % 2 ? [b, c, d] : [a, b, d]) as Triangle;
  });
  expect(openStl(binary(other), 1).bodies[0]?.volume_mm3).toBeCloseTo(6000, 6);
  // Twice the same triangles, or the same faces cut the other way.
  for (const again of [block, other]) {
    const { bodies } = openStl(binary([...block, ...again]), 1);
    expect(bodies).toMatchObject([{ closed: true, volume_mm3: null, faults: [expect.stringContaining("twice")] }]);
  }
  // A hollow that is there twice is not taken off twice.
  const hollow = box([2, 2, 2], [6, 6, 6], true);
  const { bodies } = openStl(binary([...block, ...hollow, ...hollow]), 1);
  expect(bodies.map((b) => b.volume_mm3 && Math.round(b.volume_mm3))).toEqual([6000, null]);
  const [edge, wall] = [box([10, 20, 5], [15, 25, 0]), box([10, 20, 30], [15, 5, 5])];
  for (const [beside, volume] of [
    [box([10, 20, 30], [15, 25, 5]), 12000],
    [wall, 12000],
    [edge, 7000],
  ] as const) {
    const { bodies } = openStl(binary([...block, ...beside]), 1);
    expect(bodies.flatMap((b) => b.faults)).toEqual([]);
    expect(bodies.reduce((sum, b) => sum + (b.volume_mm3 ?? 0), 0)).toBeCloseTo(volume, 6);
  }
});

test("a name can be any words, and a file can be one line", () => {
  for (const name of ["facet", "vertex of a solid", "endsolid facet vertex 1", "Größe 5"]) {
    const { bodies } = openStl(text(block, name), 1);
    expect(bodies).toMatchObject([{ name, volume_mm3: expect.closeTo(6000, 6) }]);
  }
  const line = new TextDecoder().decode(text(block, "a facet")).replaceAll("\n", " ");
  expect(openStl(bytes(line), 1).bodies).toMatchObject([{ name: "a facet", volume_mm3: expect.closeTo(6000, 6) }]);
  const start = performance.now();
  expect(() => openStl(bytes(`solid a\n${"\r".repeat(300_000)}`), 1)).toThrow("no end");
  expect(performance.now() - start).toBeLessThan(2000);
  const marked = new Uint8Array([0xef, 0xbb, 0xbf, ...text(block)]);
  expect(isStl(marked)).toBe(true);
  expect(openStl(marked, 1).bodies).toMatchObject([{ name: "arm bracket", faults: [] }]);
});

test("damaged files are refused in plain words", () => {
  const whole = new TextDecoder().decode(text(block));
  const cases: [Uint8Array, string][] = [
    [bytes(whole.replace("vertex 5 5 5", "vertex 5 5 five")), "a corner has no place"],
    [bytes(whole.replace("vertex 5 5 5\n", "")), "three corners"],
    [bytes(whole.slice(0, whole.lastIndexOf("endsolid"))), "it has no end"],
    [bytes("solid nothing\nendsolid nothing"), "no triangles"],
    [binary([]), "no triangles"],
    [
      binary([
        [
          [0, 0, Number.NaN],
          [1, 0, 0],
          [0, 1, 0],
        ],
      ]),
      "a corner has no place",
    ],
    [binary(Array.from({ length: 1200 }, (_, i) => box([1, 1, 1], [3 * i, 0, 0])).flat()), "1200 pieces"],
  ];
  for (const [file, why] of cases) expect(() => openStl(file, 1), why).toThrow(why);
  // Cut off, a binary file cannot be told from anything else.
  expect(isStl(binary(block).slice(0, -20))).toBe(false);
  expect(isStl(bytes("solid gold is expensive"))).toBe(false);
});

test("STL never loads the engine, and other files are refused by what they are", async () => {
  const client = new CadClient(() => thread());
  const file = binary(block);
  const opened = await client.run({ job: "open", bytes: file, unit_mm: 1 });
  expect(opened.bodies[0]?.volume_mm3).toBeCloseTo(6000, 6);
  expect(client.engine_mb).toBe(0);
  expect(file).toEqual(binary(block));
  const why = (bytes: Uint8Array, unit_mm = 1) =>
    client.run({ job: "open", bytes, unit_mm }).then(
      () => "opened",
      (error: CadProblem) => `${error.kind}: ${error.message}`,
    );
  expect(await why(bytes("PK\x03\x04 and more"))).toMatch(/^refused: This file is compressed/);
  expect(await why(bytes("hello"))).toMatch(/^refused: This is not a STEP or STL file/);
  expect(await why(new Uint8Array(0))).toBe("refused: This file is empty.");
  expect(await why(binary(block).slice(0, -20))).toMatch(/^refused: .*start or end is missing/);
  expect(await why(file, -1)).toMatch(/unit is not possible/);
  expect(await why(new Uint8Array(300 * 2 ** 20 + 1))).toMatch(/300 MB/);
  client.close();
});

test("a million triangles take seconds, and more than two million are refused", { timeout: 60_000 }, () => {
  const at = (x: number, y: number, z: number): Point => [x, y, z];
  // A thin plate whose top is a grid, open at its edge.
  const plate = (side: number) => {
    const triangles: Triangle[] = [];
    for (let x = 0; x < side; x++) {
      for (let y = 0; y < side; y++) {
        triangles.push(
          [at(x, y, 1), at(x + 1, y, 1), at(x, y + 1, 1)],
          [at(x + 1, y, 1), at(x + 1, y + 1, 1), at(x, y + 1, 1)],
        );
      }
    }
    return binary(triangles);
  };
  const seconds = (file: Uint8Array) => {
    const start = performance.now();
    const { bodies } = openStl(file, 1);
    const took = (performance.now() - start) / 1000;
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.closed).toBe(false);
    return took;
  };
  // Measured against a smaller one on the same machine, because a shared one can be
  // slow. Work that grew with the square would take 16 times as long.
  const small = seconds(plate(350));
  expect(seconds(plate(700))).toBeLessThan(Math.max(5, 10 * small));
  const many = new Uint8Array(84 + 50 * 2_000_001);
  new DataView(many.buffer).setUint32(80, 2_000_001, true);
  expect(() => openStl(many, 1)).toThrow("2 million");
});
