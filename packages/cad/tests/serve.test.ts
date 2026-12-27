import { expect, test, vi } from "vitest";
import type { Engine } from "../src/engine.ts";
import { Keep } from "../src/keep.ts";
import { Refused } from "../src/refused.ts";
import { serve } from "../src/serve.ts";
import type { FromCad } from "../src/wire.ts";

const never = () => Promise.reject(new Error("Not needed."));

test("an answer is not trusted once the engine ran out of memory, even if it looks fine", async () => {
  let full = false;
  // The engine can swallow such an error and carry on without some of the part.
  const nothing = { delete() {} };
  const solid = {
    wrapped: { Located: () => nothing },
    boundingBox: {
      bounds: [
        [0, 0, 0],
        [1, 1, 1],
      ],
    },
  };
  class Reader {
    delete() {}
    ReadFile = () => "IFSelect_RetDone";
    TransferRoots = () => {
      full = true;
    };
    OneShape = () => ({ ...nothing, IsNull: () => false });
    StepModel = () => ({ ...nothing, NbEntities: () => 0 });
    More = () => false;
  }
  const engine = {
    oc: {
      FS: { writeFile() {}, unlink() {} },
      STEPControl_Reader: Reader,
      Message_ProgressRange: Reader,
      TopLoc_Location: Reader,
      TopExp_Explorer: Reader,
      ReplicadShapeHasher: { HashCode: () => 1 },
    },
    cad: { cast: () => ({ solids: [solid] }), measureVolume: () => 1 },
    keep: new Keep(),
    most_mb: 7,
    mb: () => 7,
    full: () => full,
  } as unknown as Engine;
  const said = await new Promise<FromCad>((done) => {
    const take = serve({
      load: async () => engine,
      manifold: never,
      quick: never,
      send: (message) => "engine_mb" in message && done(message),
    });
    take({ job: "open", bytes: new TextEncoder().encode("ISO-10303-21;"), id: 1 });
  });
  expect(said).toMatchObject({ say: "failed", broken: true, message: expect.stringContaining("more than 7 MB") });
});

test("an engine that cannot load says so, and is tried again with the next job", async () => {
  const said: FromCad[] = [];
  const load = () => Promise.reject(new Error("the file is gone"));
  const take = serve({ load, manifold: never, quick: never, send: (message) => said.push(message) });
  for (const id of [1, 2]) take({ job: "open", bytes: new TextEncoder().encode("ISO-10303-21;"), id });
  await vi.waitFor(() => expect(said).toHaveLength(6));
  expect(said.map((s) => s.say)).toEqual(["started", "loading", "failed", "started", "loading", "failed"]);
  expect(said[2]).toMatchObject({ broken: true, message: "The CAD engine could not be loaded: the file is gone" });
});

test("an engine that ran into a fault is not used again, and what went wrong is still said", async () => {
  const quick = () => Promise.reject(new Refused("Line 2 did not work.", true));
  const said: FromCad[] = [];
  const take = serve({
    load: async () => ({ keep: new Keep(), mb: () => 7, full: () => false }) as unknown as Engine,
    manifold: never,
    quick,
    send: (message) => said.push(message),
  });
  take({ job: "build", code: "", date: "2026-12-27", id: 1 });
  await vi.waitFor(() => expect(said.at(-1)?.say).toBe("failed"));
  expect(said.at(-1)).toMatchObject({ broken: true, message: "Line 2 did not work." });
});
