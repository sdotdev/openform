// The robot arm of "Surprise me": the remote's sticks move it, and its geared jaws meet.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { clashes } from "../src/clash.ts";
import { loadContact, type Setup, Twin } from "../src/index.ts";

beforeAll(loadContact);

const ROOT = new URL("../../../crates/core/src/example/robot-arm/", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));
const all = (folder: string) => readdirSync(new URL(folder, ROOT)).map((name) => read(`${folder}/${name}`));

function setup(): Setup {
  const parts = all("parts");
  const shapes: NonNullable<Setup["shapes"]> = {};
  const closeness: NonNullable<Setup["closeness"]> = {};
  for (const { id } of parts) {
    if (!existsSync(new URL(`artifacts/${id}-shape.json`, ROOT))) continue;
    const files: { path: string; sha256: string }[] = read(`artifacts/${id}-shape.json`).latest.files;
    const made = read(`artifacts/files/${files.find((f) => f.path.endsWith("part.solids.json"))?.sha256}`);
    shapes[id] = made.solids;
    closeness[id] = { past_mm: made.past_mm, mesh_mm: made.mesh_mm };
  }
  const manifest = read("openform.json");
  const project = { manifest, parts, instances: all("instances"), joints: all("joints"), wires: all("wires") };
  const firmware = read("artifacts/firmware.json").latest.files[0].sha256;
  return {
    project: project as unknown as Setup["project"],
    simulation: read("simulations/press.json"),
    firmware: { board: readFileSync(new URL(`artifacts/files/${firmware}`, ROOT), "utf8") },
    shapes,
    closeness,
  };
}

it("each push of a stick moves its joint, and nothing clashes on the way", () => {
  const made = setup();
  const twin = new Twin(made);
  const seen: Record<string, number[]> = {};
  const clashed = new Set<string>();
  for (let at = 0.5; at <= made.simulation.seconds; at += 0.1) {
    twin.runTo(at);
    const frame = twin.frame();
    for (const [id, joint] of Object.entries(frame.joints)) {
      seen[id] = [...(seen[id] ?? []), joint.position];
    }
    for (const c of clashes(made.project, frame))
      clashed.add(`${JSON.stringify(c.pieces ?? c)} at ${Math.round((frame.joints.grip?.position ?? 0) / 5) * 5}`);
  }
  for (const id of ["waist", "shoulder", "elbow", "grip"]) {
    expect(Math.max(...(seen[id] ?? [])), id).toBeGreaterThan(20);
    expect(Math.min(...(seen[id] ?? [])), id).toBeLessThan(5);
  }
  expect([...clashed]).toEqual([]);
  expect(twin.frame().problems.map((p) => p.text)).toEqual([]);
}, 60_000);
