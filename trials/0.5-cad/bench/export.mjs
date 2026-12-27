// Writes the edited parts to out/ with the sizes we expect, for verify/verify.py.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadKernel } from "../src/kernel.mjs";
import { baseVolume, lidVolume, makeBase, makeLid } from "../src/desk-arm.mjs";
import { findCylinders, findStretchPlane, resizeHole, stretch } from "../src/edit-imported.mjs";
import { importPart, measure, toSTEP, toSTL } from "../src/import-export.mjs";

await loadKernel();
const out = new URL("../out/parts/", import.meta.url), expected = {};
mkdirSync(out, { recursive: true });
const save = async (name, shape, volume) => {
  const step = await toSTEP(shape, name), stl = await toSTL(shape);
  writeFileSync(new URL(`${name}.step`, out), step); writeFileSync(new URL(`${name}.stl`, out), stl);
  expected[name] = { volume, size: measure(shape).size, stepBytes: step.length, stlBytes: stl.length };
};
await save("base", makeBase(), baseVolume());
await save("lid", makeLid(), lidVolume());
await save("base-100", makeBase({ width: 100 }), baseVolume({ width: 100 }));
await save("base-imported-widened", stretch((await importPart(await toSTEP(makeBase()))).shape, "X", 10, 10, { allowPockets: true }), baseVolume({ width: 100 }));
const part = await importPart(readFileSync(new URL("../fixtures/nist/nist_ctc_01_asme1_rd.stp", import.meta.url)));
const hole = findCylinders(part.shape).find((c) => c.hollow && c.complete && Math.abs(c.radius - 17.5) < 1e-6);
await save("ctc01-hole-20", resizeHole(part.shape, hole, 20), part.volume - Math.PI * (20 ** 2 - 17.5 ** 2) * 100);
const longer = stretch(part.shape, "X", findStretchPlane(part.shape, "X").at, 25);
await save("ctc01-longer-25", longer, measure(longer).volume);
writeFileSync(new URL("expected.json", out), JSON.stringify(expected, null, 1));
