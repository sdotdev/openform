import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadEngine } from "../src/engine.ts";
import { CadClient, type CadProblem } from "../src/index.ts";
import { thread } from "./thread.ts";

const file = (name: string) => new Uint8Array(readFileSync(new URL(`./files/${name}`, import.meta.url)));
const nist = file("nist_ctc_03_asme1_rc.stp");
const open = (bytes: Uint8Array) => ({ job: "open_step", bytes }) as const;
const empty = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('','',(''),(''),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
ENDSEC;
END-ISO-10303-21;
`;
const client = new CadClient(() => thread());
afterAll(() => client.close());
const problem = (promise: Promise<unknown>) =>
  promise.then(
    () => expect.fail("It worked."),
    (error: CadProblem) => error,
  );

/** STEP files with many drilled plates, made with the engine itself. */
let plates: Uint8Array;
let crowd: Uint8Array;
/** One flat face, with nothing inside. */
let loose: Uint8Array;
beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve("replicad-opencascadejs/wasm");
  const { cad } = await loadEngine(1024, readFileSync(wasm));
  let plate: InstanceType<typeof cad.Solid> = cad.makeBaseBox(40, 40, 10);
  for (let k = 0; k < 9; k++) {
    const hole = cad.makeCylinder(2, 20, [-13 + 13 * (k % 3), -13 + 13 * Math.floor(k / 3), -1]);
    plate = plate.cut(hole) as typeof plate;
  }
  const many = async (count: number) => {
    const parts = Array.from({ length: count }, (_, i) => ({
      // Each a little different, or the file holds one and says where the copies are.
      shape: plate.fillet(1 + i / 1000, (e) => e.inDirection("Z")).translate([50 * i, 0, 0]),
      name: `Plate ${i}`,
    }));
    return new Uint8Array(await cad.exportSTEP(parts, { unit: "MM" }).arrayBuffer());
  };
  plates = await many(60);
  crowd = await many(200);
  const [face] = cad.makeBaseBox(20, 10, 5).faces;
  loose = new Uint8Array(await (face ?? expect.fail("no face")).blobSTEP().arrayBuffer());
}, 60_000);

test("a STEP file is measured in a real worker, and its bytes stay as they were", async () => {
  const before = nist.slice();
  const { bodies } = await client.run(open(nist));
  expect(bodies).toHaveLength(1);
  // CadQuery, which has its own full build of OpenCascade, says the same (trial 0.5).
  expect(bodies[0]?.volume_mm3).toBeCloseTo(331_938.272, 2);
  expect(bodies[0]?.size_mm[1]).toBeCloseTo(485.4448, 3);
  expect(nist).toEqual(before);
  const named = await client.run(open(file("assembly-named.step")));
  expect(named.bodies.map((b) => Math.round(b.volume_mm3))).toEqual([1000, 512]);
});

test("the engine works where text may not be turned into code, as in the app", () => {
  const run = (code: string) =>
    execFileSync(process.execPath, ["--disallow-code-generation-from-strings", "--input-type=module", "-e", code], {
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      encoding: "utf8",
    });
  const forbidden =
    'let said = "allowed"; try { new Function("return 1") } catch { said = "forbidden" } console.log(said);';
  expect(run(forbidden).trim()).toBe("forbidden");
  const said = run(`
    import { readFileSync } from "node:fs";
    import { CadClient } from "../src/index.ts";
    import { thread } from "./thread.ts";
    const client = new CadClient(() => thread());
    const { bodies } = await client.run({ job: "open_step", bytes: readFileSync("files/nist_ctc_03_asme1_rc.stp") });
    console.log(Math.round(bodies[0].volume_mm3));
    client.close();
  `);
  expect(said.trim()).toBe("331938");
});

test("files that are not STEP, are cut off, or hold nothing are refused in plain words", async () => {
  const text = (s: string) => new TextEncoder().encode(s);
  for (const bytes of [
    new Uint8Array(0),
    text("hello"),
    text("ISO-10303-21;"),
    crypto.getRandomValues(new Uint8Array(5000)),
  ]) {
    const error = await problem(client.run(open(bytes)));
    expect(error.message).toMatch(/STEP file/);
    expect(error.kind).toBe("refused");
  }
  const half = await problem(client.run(open(nist.slice(0, nist.length / 2))));
  expect(half.message).toMatch(/STEP file|damaged/);
  const nothing = await problem(client.run(open(text(empty))));
  expect(nothing).toMatchObject({ kind: "refused", message: "This STEP file has no shapes in it." });
  const flat = await problem(client.run(open(loose)));
  expect(flat).toMatchObject({ kind: "refused", message: expect.stringContaining("only loose surfaces") });
  // And it goes on.
  expect((await client.run(open(nist))).bodies).toHaveLength(1);
});

test("everything a job makes is freed", { timeout: 120_000 }, async () => {
  const own = new CadClient(() => thread(), { keep_mb: 4000 });
  const seen: number[] = [];
  for (let i = 0; i < 16; i++) {
    expect((await own.run(open(plates))).bodies).toHaveLength(60);
    seen.push(own.engine_mb);
  }
  // It begins with 100 MB. Without the clean-up it grew past 350 MB here.
  expect(new Set(seen)).toEqual(new Set([100]));
  own.close();
});

test("a part that needs too much memory ends the worker, not the app", { timeout: 120_000 }, async () => {
  const workers: ReturnType<typeof thread>[] = [];
  const own = new CadClient(() => {
    // The first may not grow at all, and the second is as in the app.
    const worker = thread(workers.length ? undefined : 100);
    workers.push(worker);
    return worker;
  });
  const error = await problem(own.run(open(crowd)));
  expect(error.kind).toBe("crashed");
  expect(error.message).toContain("MB of memory");
  expect((await own.run(open(nist))).bodies).toHaveLength(1);
  expect(workers).toHaveLength(2);
  own.close();
});

test("a job that takes too long really ends its thread", async () => {
  const workers: ReturnType<typeof thread>[] = [];
  const own = new CadClient(() => {
    const worker = thread();
    workers.push(worker);
    return worker;
  });
  const error = await problem(own.run(open(plates), 0.05));
  expect(error.kind).toBe("too_slow");
  await workers[0]?.exited;
  own.close();
});
