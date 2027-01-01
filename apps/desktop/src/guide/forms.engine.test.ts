import { CadClient } from "@openform/cad";
import { expect, test } from "vitest";
import { thread } from "../../../../packages/cad/tests/thread";
import { againstSketch } from "./forms";

// The names that forms.ts looks for are the ones that the CAD engine really writes.
test("a solid from the CAD engine has the surfaces of its forms", { timeout: 120_000 }, async () => {
  const client = new CadClient(() => thread());
  const step = async (body: string) =>
    (await client.run({ job: "build", code: `function main(cad) { return ${body}; }`, date: "2027-01-01" }, 60)).step;
  const solids = new Map([
    ["box", await step("cad.makeBaseBox(10, 10, 10)")],
    ["can", await step("cad.makeCylinder(5, 10, [0, 0, 0])")],
    ["shade", await step('cad.drawCircle(20).sketchOnPlane("XY").loftWith(cad.drawCircle(8).sketchOnPlane("XY", 30))')],
    ["bulb", await step("cad.makeSphere(8)")],
  ]);
  const sketch = (form: string, part: string) => `<svg><g data-form="${form}" data-part="${part}"/></svg>`;
  const wrong = (form: string, part: string) => againstSketch([sketch(form, part)], solids, new Set()).wrong.length;
  expect([wrong("cylinder", "can"), wrong("cone", "shade"), wrong("ball", "bulb")]).toEqual([0, 0, 0]);
  expect([wrong("cylinder", "box"), wrong("cone", "box"), wrong("ball", "can"), wrong("curve", "box")]).toEqual([
    1, 1, 1, 1,
  ]);
  client.close();
});
