import { describe } from "vitest";
import { compared } from "./slicer-rows";

// Apart from the first file only so that the two run side by side.
describe("against PrusaSlicer 2.7.2, on shapes chosen to test the fix for thin walls", () => {
  compared("thin");
});
describe("against PrusaSlicer 2.7.2, with supports, on the shapes they were settled on", () => {
  compared("hanging");
});
describe("against PrusaSlicer 2.7.2, with supports, on shapes chosen afterwards", () => {
  compared("held");
});
