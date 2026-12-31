// Writes the folders of the examples that are products of their own, from ../examples.
// It only runs when asked: MAKE_EXAMPLES=1 npx vitest run packages/cad/tests/make-examples
// The firmware comes from trials/0.3-uno/scripts/build-firmware.ts, which this runs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { madeFiles } from "../../../apps/desktop/src/cad/files.ts";
import { known, recordOf } from "../../library/src/index.ts";
import { car } from "../examples/car.ts";
import { CadClient } from "../src/index.ts";
import { thread } from "./thread.ts";

type Point = [number, number, number];
type Turn = [number, number, number, number];
export type Definition = {
  key: string;
  name: string;
  tagline: string;
  summary: string;
  brand: { tagline: string; shape: string; letters: string; ink: string; paper: string };
  brief: string;
  chassis: { name: string; code: string };
  pieces: [id: string, entry: string, name: string, at: Point, turn?: Turn][];
  wheels: { id: string; motor: string; wheel: string; about: Point }[];
  places: Record<string, Record<string, Point>>;
  wires: [from: string, to: string, colour: string][];
  sketch: string;
  run: { name: string; press: string; seconds: number };
};

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DATE = "2026-12-31";
const AT = `${DATE}T12:00:00Z`;
const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const chosen = { supplied_by: "openform", obtained: "estimate", source: "Chosen for this example.", date: DATE };
const nobody = { state: "unknown", reason: "Not measured yet." };

async function write(made: Definition, client: CadClient) {
  const folder = join(ROOT, "crates/core/src/example", made.key);
  rmSync(folder, { recursive: true, force: true });
  const files: string[] = [];
  // Git must not change what results hold, which are known by their hashes.
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, ".gitattributes"), "artifacts/files/* -text\n");
  const put = (path: string, data: unknown) => {
    const to = join(folder, path);
    mkdirSync(dirname(to), { recursive: true });
    const raw = typeof data === "string" || data instanceof Uint8Array;
    writeFileSync(to, raw ? (data as string | Uint8Array) : `${JSON.stringify(data, null, 2)}\n`);
    files.push(path);
  };
  const artifact = (
    id: string,
    name: string,
    kind: string,
    about: object | undefined,
    more: object,
    contents: [string, Uint8Array | string][],
  ) => {
    const listed = contents.map(([path, data]) => {
      const bytes = Buffer.from(data);
      if (!files.includes(`artifacts/files/${sha(bytes)}`)) put(`artifacts/files/${sha(bytes)}`, bytes);
      return { path, bytes: bytes.length, sha256: sha(bytes) };
    });
    const latest = { version: 1, made_at: AT, made_by: { who: "openform" }, sources: [], ...more, files: listed };
    put(`artifacts/${id}.json`, { id, name, kind, ...(about && { about }), latest });
    return listed;
  };
  const from = (artifact_id: string, contents: { path: string; sha256: string }[]) => ({
    source: { from: "artifact", artifact_id },
    revision: sha(contents.map((f) => `${f.sha256} ${f.path}\n`).join("")),
  });

  const shape = async (id: string, name: string, code: string) => {
    const at = `cad/${name}`;
    const listed = artifact(`${id}-code`, `${name}, the file`, "shape", { record: "part", id }, {}, [
      [`${at}/${name}.js`, code],
      [`${at}/source.json`, '{"format":1}\n'],
    ]);
    const { step, sizes } = await client.run({ job: "build", code, date: DATE });
    const out = await client.run({ job: "make", bytes: step, date: DATE });
    const contents = madeFiles(at, out, { step, sizes }).map(({ path, content }): [string, Buffer] => [
      path,
      Buffer.from(content.content, content.as === "base64" ? "base64" : "utf8"),
    ]);
    artifact(
      `${id}-shape`,
      `${name}, the shape`,
      "shape",
      { record: "part", id },
      { tool: { name: "openform CAD", version: "1" }, sources: [from(`${id}-code`, listed)] },
      contents,
    );
    return out.geometry;
  };

  put("openform.json", { schema_version: 4, id: made.key, name: made.name, created_at: AT, up: [0, 0, 1] });
  put("brief.md", `${made.brief}\n`);
  put("brand.json", { format: 1, name: made.name, ...made.brand, gap_mm: 4, card_um: 500 });
  put("dossier.json", {
    tagline: made.tagline,
    summary: made.summary,
    concepts: [],
    areas: [],
    constraints: [],
    assumptions: [],
    questions: [],
    by: "openform, for this example",
  });
  put(
    "materials/pla.json",
    JSON.parse(readFileSync(join(ROOT, "crates/core/src/example/desk-arm/materials/pla.json"), "utf8")),
  );

  const geometry = await shape("chassis", made.chassis.name, made.chassis.code);
  put("parts/chassis.json", {
    id: "chassis",
    name: made.chassis.name,
    count: 1,
    mass: { from: "calculated", material_id: "pla", process: { process: "solid" }, geometry, masses: [] },
    pins: [],
    joined_pins: [],
    shared_limits: [],
    settings: {},
  });
  const place = (id: string, part_id: string, name: string, at_mm: Point, turn: Turn, held: boolean) =>
    put(`instances/${id}.json`, { id, part_id, name, place: { state: "known", at_mm, turn }, held });
  place("chassis", "chassis", made.chassis.name, [0, 0, 0], [0, 0, 0, 1], true);

  // Pieces made from the same entry share one part.
  const parts = new Map<string, string>();
  for (const [id, entry, name, at, turn = [0, 0, 0, 1] as Turn] of made.pieces) {
    let part = parts.get(entry);
    if (!part) {
      const found = known(entry);
      if (!found?.shape) throw new Error(`no shape for ${entry}`);
      const count = made.pieces.filter((p) => p[1] === entry).length;
      part = count > 1 ? (id.split("-")[0] as string) : id;
      parts.set(entry, part);
      const record = recordOf(found, part, count > 1 ? found.name : name, count);
      for (const pin of record.pins) {
        const at_mm = made.places[part]?.[pin.id];
        if (at_mm)
          pin.place = {
            state: "known",
            at_mm,
            evidence: { ...chosen, source: "Read off the simple shape drawn for this example." },
          } as typeof pin.place;
      }
      put(`parts/${part}.json`, record);
      await shape(part, found.name, found.shape);
    }
    place(id, part, name, at, turn, false);
    const wheel = made.wheels.find((w) => w.wheel === id);
    if (!wheel) {
      put(`joints/${id}-on-chassis.json`, {
        id: `${id}-on-chassis`,
        name: `${name} on chassis`,
        parent: "chassis",
        child: id,
        moves: { motion: "fixed" },
      });
    }
  }
  for (const w of made.wheels) {
    put(`joints/${w.id}-axle.json`, {
      id: `${w.id}-axle`,
      name: `${w.id[0]?.toUpperCase()}${w.id.slice(1)} axle`,
      parent: w.motor,
      child: w.wheel,
      moves: {
        motion: "turns",
        about_mm: w.about,
        axis: [0, 1, 0],
        lowest: nobody,
        highest: nobody,
        friction: nobody,
        to_start: nobody,
      },
      driven_by: {
        motor: w.motor,
        ratio: 1,
        offset: 0,
        efficiency: { state: "known", number: 1, unit: "1", evidence: chosen },
      },
    });
  }
  for (const [a, b, colour] of made.wires) {
    const end = (text: string) => ({ instance_id: text.split(".")[0], pin_id: text.split(".")[1] });
    const id = `${a}-to-${b}`.replace(/\./g, "-");
    put(`wires/${id}.json`, { id, from: end(a), to: end(b), colour });
  }

  const ino = join(ROOT, "trials/0.3-uno/build", `${made.key}.ino`);
  mkdirSync(dirname(ino), { recursive: true });
  writeFileSync(ino, made.sketch);
  const built = spawnSync(process.execPath, ["scripts/build-firmware.ts", ino], {
    cwd: join(ROOT, "trials/0.3-uno"),
    encoding: "utf8",
  });
  if (built.status !== 0) throw new Error(built.stdout + built.stderr);
  const sketch = artifact("sketch", `${made.name} sketch`, "sketch", undefined, {}, [
    [`firmware/${made.key}.ino`, made.sketch],
  ]);
  artifact(
    "firmware",
    `${made.name} firmware`,
    "firmware",
    undefined,
    { tool: { name: "arduino:avr", version: "1.8.6" }, sources: [from("sketch", sketch)] },
    [[`firmware/${made.key}.hex`, readFileSync(ino.replace(/ino$/, "hex"))]],
  );
  put("simulations/drive.json", {
    id: "drive",
    name: made.run.name,
    boards: [{ instance_id: "board", firmware: { artifact_id: "firmware", version: 1 } }],
    start: made.wheels.map((w) => ({ joint_id: `${w.id}-axle`, position: 0 })),
    contact: "is_reported",
    inputs: [
      { at_seconds: 0.5, input: { input: "press", instance_id: made.run.press } },
      { at_seconds: 0.8, input: { input: "let_go", instance_id: made.run.press } },
    ],
    seconds: made.run.seconds,
  });
  const list = files.sort().map((f) => `    "${f}",`);
  writeFileSync(
    join(ROOT, "crates/core/src", `example_${made.key}.rs`),
    `// Written by packages/cad/tests/make-examples.test.ts.\nfiles![\n    "${made.key}",\n${list.join("\n")}\n]\n`,
  );
}

test.runIf(process.env.MAKE_EXAMPLES)(
  "writes the examples",
  async () => {
    const client = new CadClient(() => thread());
    try {
      for (const made of [car]) await write(made, client);
    } finally {
      client.close();
    }
  },
  600_000,
);
