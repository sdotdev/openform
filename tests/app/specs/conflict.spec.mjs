import { brief, button, changeOnDisk, createProject, onDisk, saved } from "../page.mjs";

describe("a brief changed outside while it is being typed", () => {
  let folder;
  const conflict = () => $("p*=changed in the folder while you were typing");

  before(async () => {
    folder = await createProject("Two writers");
    await brief().setValue("Mine, first.");
    await saved(folder, "Mine, first.");
  });

  it("is not overwritten, and both texts are kept", async () => {
    changeOnDisk(folder, "Theirs.");
    await brief().setValue("Mine, second.");
    await expect(conflict()).toBeDisplayed();
    expect(onDisk(folder)).toBe("Theirs.");
    await expect(brief()).toHaveValue("Mine, second.");
  });

  it("takes my text when I keep it", async () => {
    await button("Keep my text").click();
    await saved(folder, "Mine, second.");
    await expect(conflict()).not.toExist();
  });

  it("takes the folder's text when I use that", async () => {
    changeOnDisk(folder, "Theirs, again.");
    await brief().setValue("Mine, third.");
    await button("Use the folder's text").click();
    await expect(brief()).toHaveValue("Theirs, again.");
    expect(onDisk(folder)).toBe("Theirs, again.");
  });
});
