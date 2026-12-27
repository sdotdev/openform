import { brief, button, changeOnDisk, createProject, onDisk, openProject } from "../page.mjs";

describe("a project made by a newer openform", () => {
  it("opens read only, says why, and changes nothing", async () => {
    const folder = await createProject("From later");
    await button("Close project").click();
    const manifest = JSON.stringify({ ...JSON.parse(onDisk(folder, "openform.json")), surprise: 1 }, null, 2);
    changeOnDisk(folder, manifest, "openform.json");

    await openProject(folder);
    await expect($("p*=does not know")).toHaveText(expect.stringContaining("surprise"));
    await expect(brief()).toHaveAttribute("readonly");
    await brief().addValue("This must not be kept.");
    await expect(brief()).toHaveValue("");
    expect(onDisk(folder, "openform.json")).toBe(manifest);
  });
});
