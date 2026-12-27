// slicer.mjs <base|lid|arm|dome> [settings as JSON, such as '{"walls":4}']: compares printedMass() with PrusaSlicer's own filament figure. Needs prusa-slicer on the PATH.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadKernel } from "../src/kernel.mjs";
import { makeArm, makeDome } from "../src/arm.mjs";
import { makeBase, makeLid } from "../src/desk-arm.mjs";
import { solidMass } from "../src/mass.mjs";
import { density } from "../src/materials.mjs";
import { PRINT, printedMass } from "../src/printed.mjs";
import { toSTL } from "../src/import-export.mjs";

await loadKernel();
const dir = mkdtempSync(join(tmpdir(), "slice-")), rho = density("pla").value;
const parts = { base: makeBase(), lid: makeLid().rotate(180, [0, 0, 0], [1, 0, 0]), arm: makeArm(), dome: makeDome() };
for (const [name, shape] of Object.entries(parts)) {
  if (process.argv[2] && process.argv[2] !== name) continue;
  const stl = join(dir, `${name}.stl`), solid = solidMass(shape, rho).mass;
  writeFileSync(stl, await toSTL(shape));
  for (const [pattern, levels] of [["grid", [0, 10, 15, 20, 40, 60, 80, 100]], ["gyroid", [10, 20, 40]]]) for (const pct of levels) {
    const out = join(dir, "x.gcode"), p = { ...PRINT, ...JSON.parse(process.argv[3] ?? "{}") };
    execFileSync("prusa-slicer", ["--export-gcode", stl, "-o", out, "--nozzle-diameter", "0.4", "--filament-diameter", "1.75",
      "--filament-density", `${rho * 1000}`, "--layer-height", `${p.layer}`, "--first-layer-height", `${p.layer}`,
      ...["extrusion", "first-layer-extrusion", "perimeter-extrusion", "external-perimeter-extrusion", "infill-extrusion", "solid-infill-extrusion", "top-infill-extrusion"].flatMap((w) => [`--${w}-width`, `${p.lineWidth}`]),
      "--perimeters", `${p.walls}`, "--top-solid-layers", `${p.top}`, "--bottom-solid-layers", `${p.bottom}`, "--skirts", "0", "--brim-width", "0",
      "--solid-infill-below-area", `${p.solidBelow}`, "--fill-density", `${pct}%`, "--fill-pattern", pct === 100 ? "rectilinear" : pattern], { stdio: "pipe" });
    const slicer = +readFileSync(out, "utf8").match(/filament used \[g\] = ([\d.]+)/)[1];
    const t = performance.now(), ours = printedMass(shape, rho, { ...p, infill: pct / 100 }).mass, err = (x) => +(100 * (x / slicer - 1)).toFixed(1);
    console.error(JSON.stringify({ part: name, pattern, infill: pct, slicerG: slicer, oursG: +ours.toFixed(2), estimateMs: Math.round(performance.now() - t), errorPct: err(ours), solidTimesInfillPct: pct ? err(solid * pct / 100) : null }));
  }
}
