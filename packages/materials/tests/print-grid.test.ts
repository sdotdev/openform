import { describe } from "vitest";
import { compared } from "./slicer-rows";

// Ten shapes sliced after the rules were fixed, at 36 settings each. All 360 take
// minutes, so one in 11 runs here: `node tools/compare.mjs grid` does the rest.
describe("against PrusaSlicer 2.7.2, on fresh shapes across ordinary settings", () => {
  compared("grid", 11, 36);
});
describe("against PrusaSlicer 2.7.2, at the edges of what is offered", () => {
  compared("edge", 7, 8);
});
