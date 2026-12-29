import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type Engine, loadEngine } from "../src/engine.ts";
import { faithful, same } from "../src/export.ts";
import { CadClient, type Exported, type Format, type Point } from "../src/index.ts";
import {
  glbTriangles,
  measure,
  placer,
  stlTriangles,
  threeMfTriangles,
  trianglesOf,
  write3mf,
  writeGlb,
  writeStl,
} from "../src/mesh-files.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());
let cad: Engine["cad"];
beforeAll(async () => {
  ({ cad } = await loadEngine(
    1024,
    readFileSync(createRequire(import.meta.url).resolve("replicad-opencascadejs/wasm")),
  ));
}, 60_000);
type Shape = InstanceType<typeof cad.Solid>;
const stepOf = async (...shapes: Shape[]) =>
  new Uint8Array(
    await cad
      .exportSTEP(
        shapes.map((shape, i) => ({ shape, name: `Body ${i}`, color: "#336699" })),
        { unit: "MM" },
      )
      .arrayBuffer(),
  );
/** Without a name or a colour. */
const bare = async (shape: Shape) => new Uint8Array(await shape.blobSTEP().arrayBuffer());
const STILL = [0, 0, 0, 1];
/** A quarter turn around z. */
const QUARTER = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
const FORMATS: Format[] = ["step", "stl", "3mf", "glb"];

/** A plate of 40 × 20 × 5 with a hole of 8, away from zero. */
const plate = () =>
  (cad.makeBaseBox(40, 20, 5) as Shape).cut(cad.makeCylinder(4, 5) as Shape).translate([3, 4, 5]) as Shape;
const PLATE = 40 * 20 * 5 - Math.PI * 16 * 5;
const pin = () => cad.makeCylinder(4, 30) as Shape;
const PIN = Math.PI * 16 * 30;

const run = (format: Format, parts: { name: string; bytes: Uint8Array; colour?: string }[], up?: Point) =>
  client.run({
    job: "export",
    format,
    parts,
    pieces: parts.map(({ name }, part) => ({ name, part, at_mm: [0, 0, 0], turn: STILL })),
    ...(up && { up }),
  });
const near = (got: number, want: number, room: number) => expect(Math.abs(got - want)).toBeLessThan(room);

test("one part comes back from each kind of file with its size and volume", async () => {
  const parts = [{ name: "Plate", bytes: await stepOf(plate()) }];
  for (const format of FORMATS) {
    const made = await run(format, parts);
    const [x, y, z] = [40, 20, 5] as const;
    near(made.size_mm[0], x, 1e-3);
    near(made.size_mm[1], y, 1e-3);
    near(made.size_mm[2], z, 1e-3);
    // The wall of the hole is 126 mm², so the triangles can be off by this much.
    near(made.volume_mm3, PLATE, format === "step" ? 1e-3 : 126 * (made.mesh_mm ?? 0));
    expect(made.left_out).toEqual([]);
    expect(made.triangles === null).toBe(format === "step");
  }
});

test("the program that opens the file sees the sizes too, by other readers", async () => {
  const parts = [{ name: "Plate", bytes: await stepOf(plate()) }];
  const [step, stl] = [await run("step", parts), await run("stl", parts)];
  const opened = await client.run({ job: "open", bytes: step.bytes });
  expect(opened.unit?.mm).toBe(1);
  expect(opened.bodies.map((b) => b.part ?? b.name)).toEqual(["Plate"]);
  expect(opened.size.map((v) => Number(v.toFixed(3)))).toEqual([40, 20, 5]);
  const flat = await client.run({ job: "open", bytes: stl.bytes, unit_mm: 1 });
  expect(flat.bodies).toHaveLength(1);
  expect(flat.bodies[0]?.faults).toEqual([]);
  expect(flat.size.map((v) => Number(v.toFixed(3)))).toEqual([40, 20, 5]);
});

/** Two pieces of one pin, the second turned and moved, and a plate. */
async function product(format: Format, up?: Point): Promise<Exported> {
  return client.run({
    job: "export",
    format,
    parts: [
      { name: 'Pin <1> & "co"', bytes: await bare(pin()), colour: "#ff8000" },
      { name: "Plate", bytes: await stepOf(plate()) },
    ],
    pieces: [
      { name: "Left", part: 0, at_mm: [-50, 0, 0], turn: STILL },
      { name: "Down", part: 0, at_mm: [0, 100, 2], turn: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
      { name: "Plate", part: 1, at_mm: [10, 0, 0], turn: QUARTER },
    ],
    ...(up && { up }),
  });
}

test("a product keeps the place and the turn of each piece", async () => {
  // Left: x -54..-46, y ±4, z 0..30. Down: its z axis points to -y, so x ±4, y 70..100, z -2..6.
  // Plate: turned a quarter, x = 10 - (4 ± 10) up to 16, y = 3 ± 20, z 5..10. So y goes from -17.
  const size = [16 + 54, 100 + 17, 30 + 2];
  for (const format of FORMATS) {
    // The product has z up, so z becomes y in a GLB file, and y becomes -z.
    const made = await product(format, [0, 0, 1]);
    const [x, y, z] = format === "glb" ? [size[0], size[2], size[1]] : size;
    near(made.size_mm[0], x as number, 0.05);
    near(made.size_mm[1], y as number, 0.05);
    near(made.size_mm[2], z as number, 0.05);
    near(made.volume_mm3, 2 * PIN + PLATE, format === "step" ? 1e-3 : 2500 * (made.mesh_mm ?? 0));
  }
});

test("names and colours are in the files, and each part is there once", async () => {
  const step = await client.run({ job: "open", bytes: (await product("step")).bytes });
  expect(step.bodies.map((b) => b.name ?? b.part)).toEqual(["Left", "Down", "Plate"]);
  expect(step.bodies[0]?.colours).toEqual(["#ff8000"]);
  const own = step.bodies[2]?.colours[0]?.toUpperCase();
  expect(own).toMatch(/^#[0-9A-F]{6}$/);

  const zip = unzipSync((await product("3mf")).bytes);
  expect(Object.keys(zip)).toEqual(["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"]);
  const model = strFromU8(zip["3D/3dmodel.model"] as Uint8Array);
  expect(model.match(/<object /g)).toHaveLength(2);
  expect(model.match(/<item /g)).toHaveLength(3);
  expect(model).toContain('name="Pin &#60;1&#62; &#38; &#34;co&#34;"');
  expect(model).toContain('displaycolor="#FF8000"');
  expect(model).toContain(`displaycolor="${own}"`);
  expect(model).not.toMatch(/="[^"]*\de[-+]?\d/);

  const glb = (await product("glb")).bytes;
  const words = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
  const said = JSON.parse(strFromU8(glb.subarray(20, 20 + words)));
  expect(said.meshes).toHaveLength(2);
  expect(said.nodes.map((n: { name: string }) => n.name).slice(1)).toEqual(["Left", "Down", "Plate"]);
  expect(said.materials).toHaveLength(2);
  expect((20 + words) % 4).toBe(0);
});

test("the same parts give the same 3MF file on another day", async () => {
  // Where a zip has the time and the date: midnight on the first day that it knows.
  expect([...(await product("3mf")).bytes.subarray(10, 14)]).toEqual([0, 0, 0x21, 0]);
});

test("corners that faces share are one in a 3MF file, so it is closed", async () => {
  const model = strFromU8(unzipSync((await product("3mf")).bytes)["3D/3dmodel.model"] as Uint8Array);
  for (const [, body = ""] of model.matchAll(/<object [^>]*>([\s\S]*?)<\/object>/g)) {
    const edges = new Map<string, number>();
    for (const [, ...ends] of body.matchAll(/v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)) {
      const [a, b, c] = ends as [string, string, string];
      for (const [p, q] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        const key = Number(p) < Number(q) ? `${p} ${q}` : `${q} ${p}`;
        edges.set(key, (edges.get(key) ?? 0) + (Number(p) < Number(q) ? 1 : -1));
      }
    }
    expect(edges.size).toBeGreaterThan(20);
    expect([...edges.values()].every((n) => n === 0)).toBe(true);
  }
});

test("a part that is only triangles is left out of STEP with its name, and is in the others", async () => {
  const { stl } = await client.run({ job: "to_stl", bytes: await stepOf(plate()) });
  const parts = [
    { name: "Mesh", bytes: stl, unit_mm: 1 },
    { name: "Pin", bytes: await stepOf(pin()) },
  ];
  const step = await run("step", parts);
  expect(step.left_out).toEqual([{ piece: "Mesh", why: expect.stringContaining("triangles") }]);
  near(step.volume_mm3, PIN, 1e-3);
  for (const format of ["stl", "3mf", "glb"] as const) {
    const made = await run(format, parts);
    expect(made.left_out).toEqual([]);
    near(made.volume_mm3, PIN + PLATE, 2500 * 0.1);
  }
  await expect(run("step", parts.slice(0, 1))).rejects.toThrow("STEP needs its true surfaces");
});

test("a part of more than one body, used twice, is in every kind of file", async () => {
  const bytes = await stepOf(plate(), pin());
  for (const format of FORMATS) {
    const { size_mm, volume_mm3, left_out } = await client.run({
      job: "export",
      format,
      parts: [{ name: "Both", bytes }],
      pieces: [0, 100].map((x) => ({ name: `At ${x}`, part: 0, at_mm: [x, 0, 0], turn: STILL })),
    });
    expect(left_out).toEqual([]);
    expect(size_mm[0]).toBeCloseTo(140, 2);
    near(volume_mm3, 2 * (PLATE + PIN), 30);
  }
});

test("a place that is not possible is refused", async () => {
  const parts = [{ name: "Pin", bytes: await stepOf(pin()) }];
  for (const turn of [
    [0, 0, 0, 0],
    [0, 0, 0, Number.NaN],
  ]) {
    const pieces = [{ name: "Pin", part: 0, at_mm: [0, 0, 0] as Point, turn }];
    await expect(client.run({ job: "export", format: "stl", parts, pieces })).rejects.toThrow("not possible");
  }
});

test("a part with many faces and colours", async () => {
  const bytes = new Uint8Array(readFileSync(new URL("./files/nist_ctc_03_asme1_rc.stp", import.meta.url)));
  const sizes = new Map<Format, Point>();
  for (const format of FORMATS) sizes.set(format, (await run(format, [{ name: "NIST", bytes }], [0, 1, 0])).size_mm);
  const step = sizes.get("step") as Point;
  for (const size of sizes.values()) for (const i of [0, 1, 2]) near(size[i] as number, step[i] as number, 0.2);
}, 120_000);

const TETRA = {
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1),
  triangles: Uint32Array.of(0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2),
};
const HERE = [{ name: "a", part: 0, at_mm: [0, 0, 0] as Point, turn: STILL }];

test("a file with other sizes than the parts is not handed out", () => {
  const box = { min: [0, 0, 0] as Point, max: [10, 10, 10] as Point, volume: 1000 };
  expect(() => same(box, box, 1e-3)).not.toThrow();
  expect(() => same(box, { ...box, max: [10, 10, 10.0005] }, 1e-3)).not.toThrow();
  const bad = [
    { ...box, max: [10, 10, 10.01] as Point },
    { ...box, min: [0, -0.01, 0] as Point },
    { ...box, volume: 990 },
    { ...box, volume: Number.NaN },
    { min: [0, 0, 0] as Point, max: [0.01, 0.01, 0.01] as Point, volume: 1e-6 },
  ];
  for (const one of bad) expect(() => same(box, one, 1e-3)).toThrow("has other sizes than the parts");
  // Triangles that are not those of the shape.
  const box_at = (x: number) => [cad.makeBaseBox(1, 1, 1).translate([x, 0.5, 0]) as Shape];
  const part = { name: "Box", colour: null, mesh: () => TETRA, view: () => expect.fail() };
  const other = "The triangles of Box do not follow its shape";
  // The box around both is the same, and what is in it is not. Then the other way round.
  expect(() => faithful({ ...part, solids: box_at(0.5), volume: 1 }, TETRA, 0.02)).toThrow(other);
  expect(() => faithful({ ...part, solids: box_at(0.6), volume: 1 / 6 }, TETRA, 0.02)).toThrow(other);
  expect(() => faithful({ ...part, solids: box_at(0.5), volume: 1 / 6 }, TETRA, 0.02)).not.toThrow();
});

test("each colour of a part has its own triangles, and small numbers are written out", () => {
  const colours = [
    { triangles: 2, colour: "#ff0000" },
    { triangles: 2, colour: null },
  ];
  const view = { ...TETRA, normals: null, colours, mesh_mm: 0 };
  const made = measure(glbTriangles(writeGlb([{ name: "a", colour: "#00ff00", view }], HERE, [0, 1, 0])));
  expect(made.count).toBe(4);
  near(made.area * 1e6, 1.5 + Math.sqrt(3) / 2, 1e-6);
  const positions = TETRA.positions.map((v) => v || 1e-7);
  const text = strFromU8(
    unzipSync(write3mf([{ name: "a", colour: null, mesh: { ...TETRA, positions } }], HERE))[
      "3D/3dmodel.model"
    ] as Uint8Array,
  );
  expect(text).toContain('<vertex x="0" y="0" z="0"/>');
});

test("whichever way is up, it points up in a GLB file, and the readers notice a file that was cut", () => {
  const view = { ...TETRA, normals: null, colours: [{ triangles: 4, colour: null }], mesh_mm: 0 };
  const ups: Point[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0, -1, 0],
    [-1, 0, 0],
    [0, 0, -2],
    [1, 2, 3],
  ];
  for (const up of ups) {
    const length = Math.hypot(...up);
    // A long thin tip in the way that is up.
    const tip = up.map((v) => (v / length) * 100) as Point;
    const positions = Float32Array.from([...view.positions.subarray(0, 9), ...tip]);
    const glb = writeGlb([{ name: "a", colour: "#ffffff", view: { ...view, positions } }], HERE, up);
    near(measure(glbTriangles(glb)).max[1], 0.1, 0.001);
    expect(() => glbTriangles(glb.subarray(0, -4))(() => {})).toThrow("another length");
  }
  expect(() => stlTriangles(new Uint8Array(100))(() => {})).toThrow("another length");
  expect(() => threeMfTriangles(new Uint8Array(100))(() => {})).toThrow();
  expect(placer({ at_mm: [1, 2, 3], turn: QUARTER })([10, 0, 0]).map((v) => Number(v.toFixed(6)))).toEqual([1, 12, 3]);
});

test("a triangle with two corners in one place is not in the file", () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1.000001, 0, 0]);
  const mesh = { positions, triangles: new Uint32Array([0, 1, 2, 1, 3, 2]) };
  expect(measure(stlTriangles(writeStl(2, trianglesOf(mesh)))).count).toBe(1);
});
