// What a project with parts draws. Running it is run.spec.mjs.
import { cpSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { openProject } from "../page.mjs";
import { projects } from "../running.mjs";

describe("a project with parts", () => {
  before(async () => {
    const folder = join(projects(), "arm");
    cpSync(join(root, "tests/fixtures/projects/v2"), folder, { recursive: true });
    await openProject(folder);
  });

  it("has a Model panel with something to draw on, and no error", async () => {
    await $('[role="tab"][aria-label="Model"]').click();
    await expect($("#panel-view3d canvas")).toBeDisplayed();
    await expect($("#panel-view3d [role=alert]")).not.toBeDisplayed();
  });
});
