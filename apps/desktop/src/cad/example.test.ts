// The shapes of the example desk arm, saved as openform saves them. After a change
// to the code of a part, or to the engine, this makes them again:
//   MAKE_EXAMPLE=1 pnpm exec vitest run src/cad/example.test.ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { CadClient, type Made } from "@openform/cad";
import type { Artifact, NewFile, Part } from "@openform/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { thread } from "../../../../packages/cad/tests/thread";
import { madeFiles, readShape, sourceFiles, unpackView } from "./files";

const root = fileURLToPath(new URL("../../../../tests/fixtures/projects/", import.meta.url));
const [plain, shapes] = [join(root, "v3"), join(root, "v3-shapes")];
const again = process.env.MAKE_EXAMPLE === "1";
/**
 * The part, its folder, and the day its shape was made. The arm's amount of material is
 * the one the plain project has, because the tests of the motion were worked out from it.
 */
const PARTS = [
  ["arm", "Arm", "2026-12-27"],
  ["base", "Base", "2026-12-28"],
  ["lid", "Lid", "2026-12-28"],
  ["board", "Uno", "2026-12-28"],
  ["servo", "Servo", "2026-12-28"],
] as const;

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const bytesOf = ({ content }: NewFile) => Buffer.from(content.content, content.as === "text" ? "utf8" : "base64");
const readJson = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
/** The record as the shapes have it, or else as the plain project has it. */
const partOf = (id: string) => {
  const own = join(shapes, `parts/${id}.json`);
  return readJson<Part>(existsSync(own) ? own : join(plain, `parts/${id}.json`));
};

const client = new CadClient(() => thread());
afterAll(() => client.close());

async function make(id: string, folder: string, date: string) {
  const code = readFileSync(join(shapes, `cad/${folder}/${folder}.js`));
  const { step, sizes } = await client.run({ job: "build", code: code.toString("utf8"), date });
  const made = await client.run({ job: "make", bytes: step, date });
  const { name } = partOf(id);
  const at = `${date}T12:00:00Z`;
  const artifact = (
    kind: "code" | "shape",
    files: NewFile[],
    rest: Pick<Artifact["latest"], "sources"> & { tool?: Made["from"]["tool"] },
  ): Artifact => ({
    id: `${id}-${kind}`,
    name: `${name}, the ${kind === "code" ? "file" : "shape"}`,
    kind: "shape",
    about: { record: "part", id },
    latest: {
      version: 1,
      made_at: at,
      made_by: { who: "user" },
      ...rest,
      files: files.map((file) => {
        const bytes = bytesOf(file);
        return { path: file.path, bytes: bytes.length, sha256: sha256(bytes) };
      }),
    },
  });
  const sources = sourceFiles(`cad/${folder}`, `${folder}.js`, code, { format: 1 });
  const source = artifact("code", sources, { sources: [] });
  // As the core works out what a result was made from.
  const revision = sha256(source.latest.files.map((file) => `${file.sha256} ${file.path}\n`).join(""));
  const results = madeFiles(`cad/${folder}/made`, made, { step, sizes });
  const shape = artifact("shape", results, {
    tool: made.from.tool,
    sources: [{ source: { from: "artifact", artifact_id: source.id }, revision }],
  });
  return { records: [source, shape], files: [...sources, ...results], made };
}

/** When it was made says nothing of what it is. */
const timeless = ({ latest: { made_at: _, ...latest }, ...artifact }: Artifact) => ({ ...artifact, latest });
const save = (path: string, bytes: string | Uint8Array) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
};

describe("the shapes of the example", () => {
  const used = new Set<string>();

  it.each(PARTS)("%s is saved as openform saves what its code gives", async (id, folder, date) => {
    const { records, files, made } = await make(id, folder, date);
    for (const file of files) used.add(sha256(bytesOf(file)));
    const part = partOf(id);
    if (again) {
      for (const file of files) {
        const bytes = bytesOf(file);
        save(join(shapes, file.path), bytes);
        save(join(shapes, `artifacts/files/${sha256(bytes)}`), bytes);
      }
      for (const record of records) {
        const path = join(shapes, `artifacts/${record.id}.json`);
        const same = existsSync(path) && isDeepStrictEqual(timeless(readJson(path)), timeless(record));
        if (!same) save(path, `${JSON.stringify(record, null, 2)}\n`);
      }
      if (part.mass.from === "calculated" && id !== "arm")
        save(
          join(shapes, `parts/${id}.json`),
          `${JSON.stringify({ ...part, mass: { ...part.mass, geometry: made.geometry } }, null, 2)}\n`,
        );
    }
    for (const file of files) {
      const bytes = bytesOf(file);
      expect(readFileSync(join(shapes, file.path)).equals(bytes), file.path).toBe(true);
      expect(readFileSync(join(shapes, `artifacts/files/${sha256(bytes)}`)).equals(bytes), file.path).toBe(true);
    }
    for (const record of records)
      expect(timeless(readJson(join(shapes, `artifacts/${record.id}.json`)))).toEqual(timeless(record));
    // The weight and the amount of material are worked out from the shape.
    const { mass } = partOf(id);
    if (mass.from === "calculated" && id !== "arm") expect(mass.geometry).toEqual(made.geometry);
  });

  it("has the Uno's pins at the top of its sockets, and none for a plug on a loose lead", () => {
    const { view } = readShape(readFileSync(join(shapes, "cad/Uno/made/shape.json"), "utf8"));
    const { positions, triangles } = unpackView(readFileSync(join(shapes, "cad/Uno/made/view.bin")), view);
    const corner = (i: number) => [0, 1, 2].map((k) => positions[3 * (triangles[i] ?? 0) + k] ?? Number.NaN);
    /** How high the highest surface is at this place, as seen from above. */
    const top = (x: number, z: number) => {
      let high = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < triangles.length; i += 3) {
        const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)] as [number[], number[], number[]];
        const side = (p: number[], q: number[]) =>
          ((q[0] ?? 0) - (p[0] ?? 0)) * (z - (p[2] ?? 0)) - ((q[2] ?? 0) - (p[2] ?? 0)) * (x - (p[0] ?? 0));
        const [w, u, v] = [side(a, b), side(b, c), side(c, a)];
        const all = w + u + v;
        // Upright ones have no area from above.
        if (Math.abs(all) < 1e-6 || Math.min(w / all, u / all, v / all) < 0) continue;
        high = Math.max(high, (u * (a[1] ?? 0) + v * (b[1] ?? 0) + w * (c[1] ?? 0)) / all);
      }
      return high;
    };
    const { pins } = partOf("board");
    expect(pins.length).toBeGreaterThan(5);
    const places = pins.map(({ id, place }) => {
      if (place.state !== "known") throw new Error(`${id} has no place.`);
      expect(place.evidence).toMatchObject({
        source: expect.stringContaining("KiCad footprint Module:Arduino_UNO_R3"),
        date: "2026-12-28",
      });
      const [x, y, z] = place.at_mm;
      expect(top(x, z), id).toBeCloseTo(y, 3);
      return `${x} ${z}`;
    });
    expect(new Set(places).size).toBe(pins.length);
    // The usual step between holes, and the wider one that an Uno is known for.
    const z = (id: string) =>
      pins.flatMap((p) => (p.id === id && p.place.state === "known" ? [p.place.at_mm[2]] : []))[0];
    expect((z("5v") ?? 0) - (z("gnd-1") ?? 0)).toBeCloseTo(2.54, 3);
    expect((z("d9") ?? 0) - (z("d2") ?? 0)).toBeCloseTo(7 * 2.54 + 1.52, 3);
    for (const { place } of partOf("servo").pins)
      expect(place).toEqual({ state: "unknown", reason: expect.stringContaining("loose lead") });
  });

  it("has no file that nothing names", () => {
    const folder = join(shapes, "artifacts/files");
    const left = readdirSync(folder).filter((name) => name !== ".gitattributes" && !used.has(name));
    if (again) for (const name of left) rmSync(join(folder, name));
    else expect(left).toEqual([]);
  });
});
