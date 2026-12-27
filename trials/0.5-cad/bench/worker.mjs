// Runs the trial inside a browser worker, the way the app would, and reports timings and sizes.
import initOC from "replicad-opencascadejs";
import initManifold from "manifold-3d";
import * as replicad from "replicad";
import { baseVolume, makeBase, makeLid } from "../src/desk-arm.mjs";
import { findCylinders, resizeHole, stretch } from "../src/edit-imported.mjs";
import { importPart, measure, toSTEP, toSTL } from "../src/import-export.mjs";
import { overlap } from "../src/overlap.mjs";

const ms = {}, off = {};
const time = async (k, f) => { const t = performance.now(), r = await f(); ms[k] = Math.round(performance.now() - t); return r; };
onmessage = async () => {
  try {
    await time("load", async () => {
      const locateFile = (f) => `/${f.split("/").pop()}`;
      replicad.setOC(await initOC({ locateFile }));
      const m = await initManifold({ locateFile }); m.setup(); replicad.setManifold(m);
    });
    const base = await time("buildBase", () => makeBase()), lid = makeLid();
    off.base = measure(base).volume - baseVolume();
    off.closedLidOverlap = (await time("overlap", () => overlap(base, lid))).volume;
    const again = await time("importOwnStep", async () => importPart(await toSTEP(base)));
    const wide = await time("widenImported", () => stretch(again.shape, "X", 10, 10, { allowPockets: true }));
    off.widened = measure(wide).volume - baseVolume({ width: 100 });
    const nist = new Uint8Array(await (await fetch("/part.stp")).arrayBuffer());
    const part = await time("importNist", () => importPart(nist));
    const hole = findCylinders(part.shape).find((c) => c.hollow && c.complete && Math.abs(c.radius - 17.5) < 1e-6);
    const edited = await time("resizeHole", () => resizeHole(part.shape, hole, 20));
    const back = await time("exportAndReadBack", async () => { await toSTL(edited); return importPart(await toSTEP(edited)); });
    off.hole = back.volume - (part.volume - Math.PI * (20 ** 2 - 17.5 ** 2) * 100);
    postMessage({ ms, off });
  } catch (e) { postMessage({ ms, error: String(e?.message ?? e) }); }
};
