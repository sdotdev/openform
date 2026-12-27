// The Run panel is not here: the app cannot read firmware yet (package 2.7), so it
// has no such panel to drive.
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

  it("has a 3D panel with something to draw on, and no error", async () => {
    // 3D is in the Build stage.
    await $(`//nav[@aria-label="Stages"]//button[contains(., "Build")]`).click();
    await expect($("#panel-view3d canvas")).toBeDisplayed();
    await expect($("#panel-view3d [role=alert]")).not.toBeDisplayed();
  });
});
