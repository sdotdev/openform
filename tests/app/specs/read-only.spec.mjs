import { brief, changeOnDisk, closeProject, createProject, onDisk, openProject } from "../page.mjs";

describe("a project made by a newer openform", () => {
  it("opens read only, says why, and changes nothing", async () => {
    const folder = await createProject("From later");
    await closeProject();
    const manifest = JSON.stringify({ ...JSON.parse(onDisk(folder, "openform.json")), surprise: 1 }, null, 2);
    changeOnDisk(folder, manifest, "openform.json");

    await openProject(folder);
    await expect($("p*=does not know")).toHaveText(expect.stringContaining("surprise"));
    await expect($("#panel-brief")).toHaveText(expect.stringContaining("Read only"));
    await expect(brief()).not.toExist();
    await expect($("#panel-brief").$("button=Edit")).not.toExist();
    expect(onDisk(folder, "openform.json")).toBe(manifest);
  });
});
