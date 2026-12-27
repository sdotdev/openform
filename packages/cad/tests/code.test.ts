import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { Bench, build as buildHere, FINDERS, FUNCTIONS, KINDS } from "../src/code.ts";
import { type Engine, loadEngine, loadQuick } from "../src/engine.ts";
import { CadClient, type CadProblem } from "../src/index.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());
const build = (code: string, sizes?: Record<string, number>) =>
  client.run({ job: "build", code, date: "2026-12-27", ...(sizes && { sizes }) });
const why = (code: string, sizes?: Record<string, number>) =>
  build(code, sizes).then(
    () => "It worked.",
    ({ kind, message }: CadProblem) => `${kind}: ${message}`,
  );

let engine: Engine;
beforeAll(async () => {
  engine = await loadEngine(1024, readFileSync(createRequire(import.meta.url).resolve("replicad-opencascadejs/wasm")));
}, 60_000);

const PLATE = `
const sizes = {
  width: { label: "Width", value: 40, min: 10, max: 100 },
  holes: { label: "Holes", value: 2, min: 1, max: 4, unit: "count" },
};
function main(cad, { width, holes }) {
  let plate = cad.drawRectangle(width, 20).sketchOnPlane("XY").extrude(5);
  for (let i = 0; i < holes; i++) plate = plate.cut(cad.makeCylinder(2, 20, [10 * (i - (holes - 1) / 2), 0, -5]));
  return { shape: plate, name: "Plate", colour: "#ff8811" };
}`;
const holes = (n: number) => n * Math.PI * 4 * 5;

test("a part made by code is built, changed by one size and built again", async () => {
  const first = await build(PLATE);
  expect(first.sizes).toEqual([
    { id: "width", label: "Width", value: 40, min: 10, max: 100, unit: "mm" },
    { id: "holes", label: "Holes", value: 2, min: 1, max: 4, unit: "count" },
  ]);
  expect(first.opened).toMatchObject({ unit: { name: "mm" }, not_read: [] });
  expect(first.opened.bodies).toMatchObject([{ part: "Plate", colours: ["#ff8811"], closed: true, faults: [] }]);
  expect(first.opened.bodies[0]?.volume_mm3).toBeCloseTo(40 * 20 * 5 - holes(2), 6);
  const second = await build(PLATE, { width: 60, holes: 3 });
  expect(second.sizes.map((s) => s.value)).toEqual([60, 3]);
  expect(second.opened.bodies[0]?.volume_mm3).toBeCloseTo(60 * 20 * 5 - holes(3), 6);
  // The same code and sizes give the same file, to the last byte.
  await new Promise((done) => setTimeout(done, 1100));
  expect((await build(PLATE)).step).toEqual(first.step);

  const made = await client.run({ job: "make", bytes: second.step, date: "2026-12-27" });
  expect(made.geometry.volume).toMatchObject({ state: "known", number: expect.closeTo(60 * 20 * 5 - holes(3), 6) });
  const { stl, triangles } = await client.run({ job: "to_stl", bytes: second.step, mesh_mm: 0.005 });
  const { bodies } = await client.run({ job: "open", bytes: stl, unit_mm: 1 });
  expect(stl).toHaveLength(84 + 50 * triangles);
  expect(bodies).toMatchObject([{ closed: true, faults: [], size_mm: [60, 20, 5] }]);
  expect((bodies[0]?.volume_mm3 ?? 0) / (60 * 20 * 5 - holes(3))).toBeCloseTo(1, 3);
});

test("sketches, filters, several bodies, and names that try to break the file", async () => {
  const { opened } = await build(`
    function main(cad) {
      const side = cad.draw([0, 0]).hLine(20).vLine(10).lineTo([0, 10]).close();
      const block = side.sketchOnPlane("XZ").extrude(10).fillet(2, (e) => e.inDirection("Z"));
      const cup = cad.makeBaseBox(10, 10, 10).shell(1, (f) => f.inPlane("XY", 10)).translate([50, 0, 0]);
      const odd = cad.makeBaseBox(5, 5, 5).chamfer(0.5, (e) => e.either([(x) => x.inDirection("X"), (x) => x.inDirection("Y")]));
      return [
        { shape: block, name: "a'); #1=PRODUCT('b" },
        { shape: cup, name: "Gehäuse \\n 2" },
        odd.translate(100, 0, 0),
      ];
    }`);
  expect(opened.bodies.map((b) => b.part)).toEqual(["a’); #1=PRODUCT(’b", "Gehäuse   2", "Part 3"]);
  expect(opened.bodies.every((b) => b.closed && !b.faults.length)).toBe(true);
  expect(opened.bodies[0]?.volume_mm3).toBeCloseTo(2000 - (4 - Math.PI) * 4 * 10, 6);
  expect(opened.bodies[1]?.size_mm?.[0]).toBeLessThan(13);
});

test("mistakes in the code are said with their line", async () => {
  expect(await why("const a = 1;\nconst b = ;")).toMatch(/^refused: .* error in line 2: SyntaxError/);
  expect(await why("function main(cad) {\n  return null.x;\n}")).toMatch(/line 2: TypeError/);
  expect(await why("function main(cad) {\n  return cad.makeBaseBox(1, 1, 1).fillet(5);\n}")).toMatch(
    /line 2: `fillet` did not work/,
  );
  expect(await why("function main(cad) {\n  return cad.makeBaseBox(1, 1).explode();\n}")).toMatch(/line 2/);
  expect(await why("const x = 1;")).toMatch(/no function `main/);
  expect(await why("function main(cad) { return cad.drawCircle(3); }")).toMatch(/has to return a solid/);
  for (const nothing of ["", "return", "return []", "return 5", "return {}", "return [null]"]) {
    expect(await why(`function main() { ${nothing} }`)).toMatch(/^refused: /);
  }
  expect(await why('function main(cad) { return { shape: cad.makeBaseBox(1,1,1), colour: "red" }; }')).toMatch(
    /#ff8800/,
  );
  expect(await why("function main() { return Math.random(); }")).toMatch(/fixed numbers/);
  expect(await why("function main() { return Date.now(); }")).toMatch(/Date/);
});

test("sizes that make no sense are refused", async () => {
  expect(await why(PLATE, { width: 101 })).toBe("refused: Width has to be between 10 and 100, and not 101.");
  expect(await why(PLATE, { width: Number.NaN })).toMatch(/between 10 and 100/);
  expect(await why(PLATE, { holes: 2.5 })).toMatch(/whole number/);
  expect(await why(PLATE, { depth: 1 })).toMatch(/no size "depth"/);
  for (const sizes of [
    "5",
    "[]",
    "{ a: 5 }",
    "{ a: { value: 1 } }",
    "{ a: { value: 1, min: 2, max: 3 } }",
    '{ "a b": { value: 1, min: 0, max: 3 } }',
    '{ a: { value: 1, min: 0, max: 3, unit: "inch" } }',
    '{ a: { value: 1, min: 0, max: 3, label: "" } }',
    "{ get a() { throw new Error('no') } }",
  ]) {
    expect(await why(`const sizes = ${sizes}; function main(cad) { return cad.makeBaseBox(1, 1, 1); }`), sizes).toMatch(
      /^refused: /,
    );
  }
});

describe("hostile code", () => {
  test("finds nothing to reach the outside with", async () => {
    const seen = await why("function main() { throw new Error(Object.getOwnPropertyNames(globalThis).join(' ')); }");
    expect(seen).toContain("Array");
    for (const name of [
      "fetch",
      "XMLHttpRequest",
      "WebSocket",
      "importScripts",
      "postMessage",
      "self",
      "window",
      "process",
      "require",
      "indexedDB",
      "caches",
      "navigator",
      "Worker",
      "setTimeout",
      "console",
      "WebAssembly",
      "send",
      "openform",
    ]) {
      expect(seen.split(/[ .]/), name).not.toContain(name);
    }
    // What its own `Function` and `eval` make stays inside as well.
    for (const code of [
      "return Function('return typeof fetch + typeof process + typeof self')()",
      "return (0, eval)('typeof fetch + typeof process + typeof self')",
      "return main.constructor('return typeof fetch + typeof process + typeof self')()",
      "return cad.makeBaseBox.constructor('return typeof fetch + typeof process + typeof self')()",
    ]) {
      const tell = code.replace("return ", "throw new Error(").concat(")");
      expect(await why(`function main(cad) { ${tell} }`)).toContain("undefinedundefinedundefined");
    }
    expect(await why('import x from "https://example.com/x.js"; function main() {}')).toMatch(/SyntaxError/);
    const later = 'function main(cad) { import("https://example.com/x.js"); return cad.makeBaseBox(1, 1, 1); }';
    expect(await why(later)).toMatch(/worked|^refused/);
  });

  test("cannot run for ever, or fill the memory", { timeout: 120_000 }, async () => {
    expect(await why("for (;;) {}")).toMatch(/^refused: .*more than 5 seconds/);
    expect(await why("function main() { try { for (;;) {} } catch { for (;;) {} } }")).toMatch(/5 seconds/);
    expect(await why("const a = []; for (;;) a.push(new Array(1e6).fill(1));")).toMatch(/^refused: .*memory/);
    expect(await why("const a = new Uint8Array(30e6);")).toMatch(/no function `main/);
    expect(await why("const a = new Uint8Array(80e6);")).toMatch(/^refused: .*64 MB of memory/);
    expect(await why("let s = 'x'; for (;;) s += s;")).toMatch(/^refused: /);
    expect(await why("function f() { f(); } f();")).toMatch(/^refused: .*(stack|recursion)/i);
    expect(await why(`/^(a+)+$/.test("${"a".repeat(40)}b")`)).toMatch(/^(refused|too_slow)/);
    expect(await why("function main(cad) { for (;;) { try { cad.drawCircle(1); } catch {} } }")).toMatch(/^refused: /);
    // And the next part is built as if nothing had happened.
    expect((await build(PLATE)).opened.bodies).toHaveLength(1);
  });

  test("a step that never ends in the CAD engine ends the worker", { timeout: 60_000 }, async () => {
    const own = new CadClient(() => thread());
    const code = `function main(cad) {
      let shape = cad.makeSphere(10);
      for (let i = 1; i < 500; i++) shape = shape.fuse(cad.makeSphere(10).translate([i * 0.37, i * 0.11, 0]));
      return shape;
    }`;
    const error = await own.run({ job: "build", code, date: "2026-12-27" }, 3).catch((e: CadProblem) => e);
    expect(error).toMatchObject({ kind: "too_slow" });
    expect((await own.run({ job: "build", code: PLATE, date: "2026-12-27" })).opened.bodies).toHaveLength(1);
    own.close();
  });

  test("changing JavaScript inside the box changes nothing outside", async () => {
    const code = `
      const real = JSON.stringify;
      JSON.stringify = () => real([0, "constructor", []]);
      Object.prototype.polluted = "yes";
      Array.prototype.map = () => ["__proto__"];
      Object.entries = () => [["__proto__", { is: 1 }]];
      function main(cad) { return cad.makeBaseBox(1, 1, 1); }`;
    expect(await why(code)).toMatch(/^refused|worked/);
    const after = await build(PLATE);
    expect(after.opened.bodies[0]?.volume_mm3).toBeCloseTo(4000 - holes(2), 6);
    // It also cannot reach the numbers of shapes from another part.
    expect(await why("function main() { return { shape: { ref: 1 } }; }")).toMatch(/has to return a solid/);
  });

  test("only the listed names can be called, however the message is made", () => {
    const bench = new Bench(engine);
    const say = (message: unknown) =>
      JSON.parse(bench.take(typeof message === "string" ? message : JSON.stringify(message)));
    const box = say([0, "makeBaseBox", [{ is: 1 }, { is: 1 }, { is: 1 }]]);
    expect(box).toEqual({ ref: 1, kind: "shape" });
    for (const name of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
      "wrapped",
      "_wrapped",
      "oc",
      "delete",
      "blobSTEP",
      "mesh",
      "setOC",
      "getOC",
      "importSTEP",
      "loadFont",
      "exportSTEP",
      "",
    ]) {
      expect(say([0, name, []]).error, name).toMatch(/There is no/);
      expect(say([1, name, []]).error, name).toMatch(/There is no/);
    }
    for (const bad of [
      "",
      "null",
      "[]",
      "5",
      "{}",
      [0],
      [0, "drawCircle"],
      ["0", "drawCircle", []],
      [-1, "cut", []],
      [99, "cut", []],
      [1.5, "cut", []],
      [0, "drawCircle", [5]],
      [0, "drawCircle", [null]],
      [0, "drawCircle", [{}]],
      [0, "drawCircle", [{ is: 1e9 }]],
      [0, "drawCircle", [{ is: { a: 1 } }]],
      [0, "drawCircle", [{ ref: 99 }]],
      [0, "drawCircle", [{ ref: "constructor" }]],
      [1, "cut", [{ map: [["__proto__", { is: 1 }]] }]],
      [1, "cut", [{ map: [["constructor", { is: 1 }]] }]],
      [1, "fillet", [{ is: 0.1 }, { find: [["constructor", []]] }]],
      [1, "fillet", [{ is: 0.1 }, { find: [["shouldKeep", []]] }]],
      [1, "fillet", [{ is: 0.1 }, { find: [5] }]],
      [1, "cut", [{ is: "x".repeat(200) }]],
    ]) {
      expect(typeof say(bad).error, JSON.stringify(bad)).toBe("string");
    }
    let deep: unknown = { is: 1 };
    for (let i = 0; i < 1000; i++) deep = { list: [deep] };
    expect(say([0, "drawCircle", [deep]]).error).toMatch(/could not be read/);
    expect(say(`[0,"drawCircle",[{"is":"${"x".repeat(1_000_001)}"}]]`).error).toMatch(/too much/);
    expect(({} as { polluted?: string }).polluted).toBeUndefined();
    // Good steps still work after all of that, until there have been too many.
    expect(say([0, "measureVolume", [{ ref: 1 }]]).is).toBeCloseTo(1, 9);
    let last: { error?: string } = {};
    for (let i = 0; i < 50_001; i++) last = say([0, "nothing", []]);
    expect(last.error).toMatch(/more than 50000 steps/);
  });
});

test("every name in the lists exists in replicad", () => {
  const { cad } = engine;
  for (const name of FUNCTIONS) expect(cad[name as "drawCircle"], name).toBeTypeOf("function");
  const drawing = cad.drawRectangle(5, 5);
  const some = { drawing, pen: cad.draw(), sketch: drawing.sketchOnPlane("XY"), shape: cad.makeBaseBox(1, 1, 1) };
  for (const [kind, names] of Object.entries(KINDS)) {
    for (const name of names)
      expect((some[kind as "pen"] as unknown as Record<string, unknown>)[name], `${kind}.${name}`).toBeTypeOf(
        "function",
      );
  }
  const finders: Record<string, unknown>[] = [new cad.EdgeFinder(), new cad.FaceFinder()] as never;
  drawing.fillet(1, (corner) => {
    finders.push(corner as never);
    return corner;
  });
  for (const name of FINDERS)
    expect(
      finders.some((f) => typeof f[name] === "function"),
      name,
    ).toBe(true);
});

test("the time limit is for the code alone, not for the work of the CAD engine", async () => {
  // A clock that moves only while a box is made.
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const cad = Object.assign(Object.create(engine.cad), {
    makeBaseBox: (...sides: [number, number, number]) => {
      now += 60_000;
      return engine.cad.makeBaseBox(...sides);
    },
  });
  const code =
    "function main(cad) { const box = cad.makeBaseBox(1, 2, 3); for (let i = 0; i < 1e5; i++); return box; }";
  const built = await buildHere({ ...engine, cad }, loadQuick, { code, date: "2026-12-27" });
  clock.mockRestore();
  expect(now).toBe(60_000);
  expect(new TextDecoder().decode(built.step)).toContain("'2026-12-27T00:00:00'");
});
