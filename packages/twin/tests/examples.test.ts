// The other examples of "Surprise me": the desk arm's records, with their own shapes over them.
// Unlike the desk arm, nothing in them is wrong on purpose.
import { existsSync, readFileSync } from "node:fs";
import { example } from "@openform/contracts/example";
import { beforeAll, expect, it } from "vitest";
import { clashes } from "../src/clash.ts";
import { loadContact, type Setup, Twin } from "../src/index.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const ROOT = new URL("../../../crates/core/src/example/", import.meta.url);

function setup(variant: string): Setup {
  const read = (path: string) => {
    const own = new URL(`${variant}/${path}`, ROOT);
    return JSON.parse(readFileSync(existsSync(own) ? own : new URL(`desk-arm/${path}`, ROOT), "utf8"));
  };
  const shapes: NonNullable<Setup["shapes"]> = {};
  const closeness: NonNullable<Setup["closeness"]> = {};
  for (const part of ["arm", "base", "lid", "board", "servo", "button", "light", "resistor"]) {
    const files: { path: string; sha256: string }[] = read(`artifacts/${part}-shape.json`).latest.files;
    const solids = files.find((f) => f.path.endsWith("part.solids.json"));
    const made = read(`artifacts/files/${solids?.sha256}`);
    shapes[part] = made.solids;
    closeness[part] = { past_mm: made.past_mm, mesh_mm: made.mesh_mm };
  }
  const project = {
    ...example,
    parts: example.parts.map(({ id }) => read(`parts/${id}.json`)),
    instances: example.instances.map(({ id }) => read(`instances/${id}.json`)),
  };
  return b.exampleSetup({ project, shapes, closeness });
}

it.each(["waving-cat"])("the %s moves all the way up and touches nothing", (variant) => {
  const made = setup(variant);
  const twin = new Twin(made);
  // While the button is still held, when the arm is at its highest.
  for (const at of [1.4, made.simulation.seconds]) {
    twin.runTo(at);
    expect(clashes(made.project, twin.frame())).toEqual([]);
  }
});

it("the cat's app raises its paw", () => {
  const own = (path: string) => readFileSync(new URL(`waving-cat/${path}`, ROOT), "utf8");
  const hex = own(`artifacts/files/${JSON.parse(own("artifacts/firmware.json")).latest.files[0].sha256}`);
  const twin = new Twin({ ...setup("waving-cat"), firmware: { board: hex } });
  twin.give({ input: "serial", instance_id: "board", text: "1" });
  twin.runTo(0.45);
  expect(twin.frame().joints["shoulder-turn"]?.position).toBeGreaterThan(30);
});
