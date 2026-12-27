import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { geometryOf } from "@openform/materials/solid";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type Engine, loadEngine } from "../src/engine.ts";
import { CadClient, type Made, type MakeOptions, type Point } from "../src/index.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());
const file = (name: string) => new Uint8Array(readFileSync(new URL(`./files/${name}`, import.meta.url)));
const make = (bytes: Uint8Array, options: Partial<MakeOptions> & { unit_mm?: number } = {}) =>
  client.run({ job: "make", bytes, date: "2026-12-27", ...options });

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
        shapes.map((shape, i) => ({ shape, name: `Part ${i}` })),
        { unit: "MM" },
      )
      .arrayBuffer(),
  );
const stlOf = async (shape: Shape) =>
  new Uint8Array(await shape.blobSTL({ tolerance: 0.01, angularTolerance: 0.1, binary: true }).arrayBuffer());

const known = ({ geometry: { volume, centre, volume_inertia } }: Made) => {
  if (volume.state !== "known" || centre.state !== "known" || volume_inertia.state !== "known")
    return expect.fail("unknown");
  return { volume, centre: centre.at_mm, moments: volume_inertia.moments, products: volume_inertia.products };
};
const near = (got: Point, want: Point, share: number) => {
  const most = Math.max(...want.map(Math.abs));
  got.forEach((x, k) => {
    expect(Math.abs(x - (want[k] as number))).toBeLessThan(share * most);
  });
};

test("a cylinder has the figures of the formulas, not of its triangles", async () => {
  const [r, h] = [10, 30];
  const made = await make(await stepOf(cad.makeCylinder(r, h, [5, 6, 7]) as Shape));
  const { volume, centre, moments, products } = known(made);
  const v = Math.PI * r * r * h;
  expect(volume.number / v).toBeCloseTo(1, 10);
  expect(volume.range).toBeUndefined();
  near(centre, [5, 6, 22], 1e-9);
  near(moments, [(v * (3 * r * r + h * h)) / 12, (v * (3 * r * r + h * h)) / 12, (v * r * r) / 2], 1e-9);
  expect(Math.max(...products.map(Math.abs))).toBeLessThan(1e-6 * moments[0]);
});

test("products have the sign that the records want, for a turned part in inches too", async () => {
  const bar = cad.makeBaseBox(30, 6, 4).rotate(35, [0, 0, 0], [1, 2, 3]).translate([50, -20, 9]) as Shape;
  const step = await stepOf(bar);
  const made = known(await make(step));
  // The same from triangles, which are exact for a bar, by code that shares nothing with the engine.
  const { vertices, triangles } = bar.mesh({ tolerance: 0.01, angularTolerance: 0.1 });
  const other = geometryOf({ positions: vertices, triangles }, 0, "2026-12-27");
  if (other.centre.state !== "known" || other.volume_inertia.state !== "known") return expect.fail("unknown");
  near(made.centre, other.centre.at_mm, 1e-6);
  near(made.moments, other.volume_inertia.moments, 1e-6);
  near(made.products, other.volume_inertia.products, 1e-6);
  expect(Math.min(...made.products.map(Math.abs))).toBeGreaterThan(100);

  const none = new TextDecoder()
    .decode(step)
    .replace(
      /LENGTH_UNIT\(\)\s*NAMED_UNIT\(\*\)\s*SI_UNIT\(\.MILLI\.,\.METRE\.\)/g,
      "NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.)",
    );
  const bytes = new TextEncoder().encode(none);
  await expect(make(bytes)).rejects.toThrow("which unit");
  const inches = await make(bytes, { unit_mm: 25.4 });
  const big = known(inches);
  expect(big.volume.number / (720 * 25.4 ** 3)).toBeCloseTo(1, 8);
  near(big.centre, made.centre.map((x) => x * 25.4) as Point, 1e-8);
  near(big.moments, made.moments.map((x) => x * 25.4 ** 5) as Point, 1e-8);
  const low = Math.min(...inches.view.positions.filter((_, i) => i % 3 === 0));
  const high = Math.max(...inches.view.positions.filter((_, i) => i % 3 === 0));
  expect((high - low) / bar.boundingBox.width / 25.4).toBeCloseTo(1, 4);
  expect(inches.from.unit_mm).toBe(25.4);
});

test("the shape to draw has colours by face, normals, and stays near the surface", async () => {
  const text = new TextDecoder().decode(file("assembly-named.step"));
  const [, face] = /CLOSED_SHELL\('',\(#(\d+)/.exec(text) ?? [];
  const extra = `#9001=STYLED_ITEM('',(#9002),#${face});#9002=PRESENTATION_STYLE_ASSIGNMENT((#9003));
#9003=SURFACE_STYLE_USAGE(.BOTH.,#9004);#9004=SURFACE_SIDE_STYLE('',(#9005));
#9005=SURFACE_STYLE_FILL_AREA(#9006);#9006=FILL_AREA_STYLE('',(#9007));
#9007=FILL_AREA_STYLE_COLOUR('',#9008);#9008=COLOUR_RGB('',0.,1.,0.);
`;
  const { view } = await make(new TextEncoder().encode(text.replace(/ENDSEC;\s*END-ISO/, `${extra}ENDSEC;\nEND-ISO`)));
  expect(new Map(view.colours.map((c) => [c.colour, c.triangles]))).toEqual(
    new Map([
      ["#ff0000", 10],
      ["#00ff00", 2],
      ["#0000ff", 12],
    ]),
  );
  expect(view.triangles).toHaveLength(72);
  expect(view.normals).toHaveLength(view.positions.length);
  // The green face lies flat, so its three normals point one way.
  const at = view.colours.findIndex((c) => c.colour === "#00ff00");
  const from = 3 * view.colours.slice(0, at).reduce((sum, c) => sum + c.triangles, 0);
  const ways = [...view.triangles.slice(from, from + 6)].map((c) =>
    [...(view.normals ?? []).slice(3 * c, 3 * c + 3)].join(),
  );
  expect(new Set(ways).size).toBe(1);
});

test("a face without a colour does not get that of another face", async () => {
  const plain = new TextDecoder().decode(await stepOf(cad.makeBaseBox(1, 2, 3) as Shape));
  const [, face] = /CLOSED_SHELL\('',\(#(\d+)/.exec(plain) ?? [];
  const green = plain.replace(/#\d+ = (OVER_RIDING_)?STYLED_ITEM[^;]*;/g, "").replace(
    /ENDSEC;\s*END-ISO/,
    `#9001=STYLED_ITEM('',(#9002),#${face});#9002=PRESENTATION_STYLE_ASSIGNMENT((#9003));
#9003=SURFACE_STYLE_USAGE(.BOTH.,#9004);#9004=SURFACE_SIDE_STYLE('',(#9005));
#9005=SURFACE_STYLE_FILL_AREA(#9006);#9006=FILL_AREA_STYLE('',(#9007));
#9007=FILL_AREA_STYLE_COLOUR('',#9008);#9008=COLOUR_RGB('',0.,1.,0.);
ENDSEC;\nEND-ISO`,
  );
  const { view } = await make(new TextEncoder().encode(green));
  expect(new Map(view.colours.map((c) => [c.colour, c.triangles]))).toEqual(
    new Map([
      ["#00ff00", 2],
      [null, 10],
    ]),
  );
});

test("what was not read from the file is said with the part", async () => {
  const text = new TextDecoder().decode(file("assembly-named.step"));
  const [, first] = /CLOSED_SHELL\('',\((#\d+,)/.exec(text) ?? [];
  const made = await make(new TextEncoder().encode(text.replace(`('',(${first}`, "('',(")));
  expect(made.notes.join(" ")).toMatch(/Not read from the file: 1 body that could not be made solid.*servo_bracket/);
});

test("triangles are never further from the surface than stated, also where it curves two ways", {
  timeout: 30_000,
}, async () => {
  const ball = await stepOf(cad.makeSphere(20) as Shape);
  for (const mesh_mm of [0.5, 0.05]) {
    const { positions, triangles } = (await make(ball, { view: { mesh_mm, turn: 1 }, contact: { most: 1 } })).view;
    let furthest = 0;
    for (let t = 0; t < triangles.length; t += 3) {
      for (const shares of [
        [1 / 3, 1 / 3, 1 / 3],
        [0.5, 0.5, 0],
        [0, 0.5, 0.5],
        [0.5, 0, 0.5],
      ]) {
        const at = [0, 1, 2].map((k) =>
          shares.reduce((sum, s, c) => sum + s * (positions[3 * (triangles[t + c] as number) + k] as number), 0),
        );
        furthest = Math.max(furthest, 20 - Math.hypot(...at));
      }
    }
    expect(furthest).toBeLessThan(mesh_mm);
    expect(furthest).toBeGreaterThan(mesh_mm / 10);
  }
});

test("fine triangles for one shape do not get into the other", async () => {
  const ball = await stepOf(cad.makeSphere(20) as Shape);
  const triangles = async (view: number, contact: number) => {
    const made = await make(ball, { view: { mesh_mm: view, turn: 1 }, contact: { mesh_mm: contact, most: 1 } });
    return made.view.triangles.length / 3;
  };
  const coarse = await triangles(1, 1);
  expect(await triangles(1, 0.02)).toBe(coarse);
  expect(await triangles(0.02, 1)).toBeGreaterThan(10 * coarse);
});

test("one body of a file, or all of them, make a part", async () => {
  const bytes = file("assembly-named.step");
  expect(known(await make(bytes)).volume.number).toBeCloseTo(1512, 6);
  const one = await make(bytes, { bodies: [1] });
  expect(known(one).volume.number).toBeCloseTo(512, 6);
  expect(one.view.colours).toEqual([{ colour: "#0000ff", triangles: 12 }]);
  expect(one.contact).toMatchObject({ solids: [{ solid: "hull", points_mm: expect.anything() }] });
  expect(one.from).toMatchObject({
    sha256: createHash("sha256").update(bytes).digest("hex"),
    options: { bodies: [1], date: "2026-12-27", contact: { most: 200 } },
  });
  for (const bodies of [[], [2], [-1], [0.5]]) await expect(make(bytes, { bodies })).rejects.toThrow("not in the file");
  expect(await make(bytes)).toEqual(await make(bytes));
});

test("bodies that overlap have no weight and no contact, and the reason is given", async () => {
  const made = await make(
    await stepOf(cad.makeBaseBox(10, 10, 10), cad.makeBaseBox(10, 10, 10).translate([5, 0, 0]) as Shape),
  );
  expect(made.geometry.volume).toMatchObject({ state: "unknown", reason: expect.stringContaining("overlap") });
  expect(made.contact).toEqual({ solids: [], why_none: expect.stringMatching(/overlap/) });
  expect(made.view.triangles.length).toBe(72);
});

test("STL makes the same part, and says that its triangles are all there is", async () => {
  const shape = cad.makeBaseBox(20, 20, 10).cut(cad.makeCylinder(4, 30, [2, 1, -5])) as Shape;
  const [step, stl] = [await make(await stepOf(shape)), await make(await stlOf(shape), { unit_mm: 1 })];
  const [a, b] = [known(step), known(stl)];
  expect(b.volume.number / a.volume.number).toBeCloseTo(1, 3);
  near(b.centre, a.centre, 1e-3);
  near(b.moments, a.moments, 1e-3);
  expect(stl.view).toMatchObject({ normals: null, mesh_mm: null });
  expect(stl.notes.join()).toContain("flat triangles");
  expect(step.contact).toMatchObject({ mesh_mm: 0.02 });
  expect(stl.contact).toMatchObject({ mesh_mm: 0 });
  const marked = await stlOf(shape);
  marked[84 + 48] = 1;
  expect((await make(marked, { unit_mm: 1 })).notes.join()).toContain("Not read from the file: Extra marks");
  await expect(make(await stlOf(shape))).rejects.toThrow("which unit");
  const open = (await stlOf(shape)).slice(0, -50);
  new DataView(open.buffer).setUint32(80, (open.length - 84) / 50, true);
  await expect(make(open, { unit_mm: 1 })).rejects.toThrow("gaps");
});

test("a bearing with round rims is close enough to trust its contacts", { timeout: 120_000 }, async () => {
  const ring = cad
    .makeCylinder(11, 7)
    .cut(cad.makeCylinder(4, 9, [0, 0, -1]))
    .fillet(0.3) as Shape;
  const { contact, notes } = await make(await stepOf(ring));
  expect("past_mm" in contact && contact.past_mm).toBeLessThan(0.12);
  expect(notes).toEqual([]);
});

test("a part with much detail says how early contact can seem", { timeout: 120_000 }, async () => {
  const made = await make(file("nist_ctc_03_asme1_rc.stp"));
  // Finer triangles than these only got to 11 mm.
  expect(made.contact).toMatchObject({ mesh_mm: 0.1 });
  expect("past_mm" in made.contact && made.contact.past_mm).toBeLessThan(8);
  expect(made.notes.join()).toMatch(/up to 7\.\d+ mm too early/);
  for (const bad of [0, -1, Number.NaN]) {
    await expect(make(file("assembly-named.step"), { view: { mesh_mm: bad, turn: 0.3 } })).rejects.toThrow("above 0");
  }
});
