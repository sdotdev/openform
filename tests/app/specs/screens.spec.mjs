import { createProject, ready } from "../page.mjs";
import { matchesScreen } from "../screen.mjs";

describe("the screens", () => {
  before(async () => {
    await ready();
    // macOS keeps this between runs (in the test build's own store, see main.rs),
    // and it lists the projects opened lately.
    await browser.execute(() => localStorage.clear());
    await browser.refresh();
    await ready();
    await browser.setWindowSize(1100, 800);
  });

  it("first screen", async () => {
    await matchesScreen("first");
  });

  const theme = async (name) => {
    await $("button=View").click();
    await $(`//*[@role="menuitemradio"][contains(., "${name}")]`).click();
  };

  it("first screen, light", async () => {
    await theme("Light theme");
    try {
      await matchesScreen("first-light");
    } finally {
      // So that one changed screen does not fail the next.
      await theme("Dark theme");
    }
  });

  it("new project", async () => {
    await createProject("Flag arm");
    await expect($('button[aria-label="Close project"]')).toBeDisplayed();
    // The chat is loaded after the project, and takes longer on some computers.
    await $("p*=No session yet").waitForDisplayed();
    // The chat's corner changes with each step of the agent work, and the browser
    // tests read its words.
    await matchesScreen("new-project", { without: ["#panel-session"] });
  });
});
