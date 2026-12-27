import { expect, test } from "vitest";
import type { Engine } from "../src/engine.ts";
import { Keep } from "../src/keep.ts";
import { serve } from "../src/serve.ts";
import type { FromCad } from "../src/wire.ts";

test("an answer is not trusted once the engine ran out of memory, even if it looks fine", async () => {
  let full = false;
  // The engine can swallow such an error and carry on without some of the part.
  const solid = {
    boundingBox: {
      bounds: [
        [0, 0, 0],
        [1, 1, 1],
      ],
    },
  };
  const nothing = { delete() {} };
  class Reader {
    delete() {}
    ReadFile = () => "IFSelect_RetDone";
    TransferRoots = () => {
      full = true;
    };
    OneShape = () => ({ ...nothing, IsNull: () => false });
  }
  const engine = {
    oc: { FS: { writeFile() {}, unlink() {} }, STEPControl_Reader: Reader, Message_ProgressRange: Reader },
    cad: { cast: () => ({ solids: [solid] }), measureVolume: () => 1 },
    keep: new Keep(),
    most_mb: 7,
    mb: () => 7,
    full: () => full,
  } as unknown as Engine;
  const said = await new Promise<FromCad>((done) => {
    const take = serve({ load: async () => engine, send: (message) => message.say !== "started" && done(message) });
    take({ job: "open_step", bytes: new Uint8Array(1), id: 1 });
  });
  expect(said).toMatchObject({ say: "failed", broken: true, message: expect.stringContaining("more than 7 MB") });
});
