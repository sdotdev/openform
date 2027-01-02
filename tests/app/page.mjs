// What a person does on openform's screens, in one place.
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { projects } from "./running.mjs";

export const button = (name) => $(`button=${name}`);
export const brief = () => $("#brief");
export const closeProject = () => $('button[aria-label="Close project"]').click();

/** The tab that a view is under, when it is not a tab of its own. */
const UNDER = { Model: "3D model", Materials: "3D model", Parts: "Build", Buy: "Build" };

/** Shows a view the way a person would, and waits until it is the one in use. */
export async function tab(name) {
  const path = name === "Wiring" ? ["Circuit"] : UNDER[name] ? [UNDER[name], name] : [name];
  for (const next of path) {
    const it = $(`//*[@role="tab"][normalize-space()="${next}"]`);
    await it.waitForExist();
    // openform drops a press made just as the agent moved the view, so press again.
    await browser.waitUntil(async () => {
      await it.click();
      return (await it.getAttribute("aria-selected")) === "true";
    });
  }
}

/** A key that has a picture and no words. */
export const key = (name) => $(`button[aria-label="${name}"]`);

async function unfold(selector) {
  const it = $(selector);
  await it.waitForExist({ timeout: 60_000 });
  if ((await it.getAttribute("aria-expanded")) === "false") await it.click();
}

/** Opens what the run found, which starts closed: the one key of the run's bar that says it in words. */
export const results = () =>
  unfold('//*[@id="panel-run"]//button[@aria-expanded and not(@aria-label) and not(@role="combobox")]');

/** Chooses from one of openform's dropdowns, by the words of the option. */
export async function pick(selector, text) {
  await $(selector).click();
  // A list that was opened stays in the page, hidden, so only what shows counts.
  await browser.waitUntil(() =>
    browser.execute((text) => {
      const option = [...document.querySelectorAll('[role="option"]')].find(
        (o) => o.textContent.trim() === text && o.checkVisibility(),
      );
      // The driver's click comes with no press before it, which the list takes for a stray one.
      option?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      option?.click();
      return option !== undefined;
    }, text),
  );
  await browser.waitUntil(() =>
    browser.execute(() => [...document.querySelectorAll('[role="listbox"]')].every((l) => !l.checkVisibility())),
  );
}

/** Opens the list of pieces, which starts closed. */
export const pieces = () => unfold('//button[@aria-expanded and starts-with(normalize-space(),"Pieces")]');

/** Opens the words of a problem, which stand behind "More" on its card. */
export async function more(title) {
  const details = $(`//li[.//p[normalize-space()="${title}"]]//details`);
  await details.waitForExist({ timeout: 60_000 });
  if ((await details.getAttribute("open")) === null) await details.$("summary").click();
}

export async function ready() {
  // A first start on a computer with an AI program is a box, which asks who helps.
  const skip = $("#look-around");
  await browser.waitUntil(async () => (await skip.isExisting()) || (await $("#status").isExisting()));
  if (await skip.isExisting()) await skip.click();
  await expect($("#status")).toHaveText(expect.stringContaining("is ready."));
}

/** Makes a project through the first screen, and returns its folder. */
export async function createProject(name) {
  const folder = join(projects(), name.replaceAll(" ", "-"));
  await ready();
  await $("summary=Name and folder").click();
  await $("#name").setValue(name);
  await $("#new-folder").setValue(folder);
  await $('button[aria-label="Send message"]').click();
  await brief().waitForExist();
  return folder;
}

/** A brief that has words is read, and "Edit" puts them in the box. */
export async function editBrief() {
  await $("#panel-brief").$("button=Edit").click();
  await brief().waitForExist();
}

export async function openProject(folder) {
  await ready();
  // "Open a folder" shows the system's chooser, which no test can drive. So the folder
  // is put on the list of recent projects, and opened from there with the palette.
  const name = basename(folder);
  await browser.execute(
    (folder, name) => {
      const kept = JSON.parse(localStorage.getItem("openform.recent") ?? "[]");
      const rest = kept.filter((x) => x.folder !== folder);
      localStorage.setItem("openform.recent", JSON.stringify([{ folder, name }, ...rest].slice(0, 5)));
    },
    folder,
    name,
  );
  await $('button[aria-keyshortcuts="Control+K Meta+K"]').click();
  await $(`//*[@role="option"][normalize-space()="Open ${name}"]`).click();
  // The app comes back to the tab it was on last, which need not be the brief.
  await $('//*[@role="tab"][normalize-space()="3D model"]').waitForExist();
}

/** Sends the first request, which starts the agent. Send is off until openform knows which programs there are. */
export async function firstRequest(text) {
  await $("#prompt").waitForDisplayed();
  await $("#prompt").setValue(text);
  await $('button[aria-label="Send message"]').waitForEnabled();
  await $('button[aria-label="Send message"]').click();
}

export const onDisk = (folder, file = "brief.md") => readFileSync(join(folder, file), "utf8");
export const changeOnDisk = (folder, text, file = "brief.md") => writeFileSync(join(folder, file), text);

/**
 * Waits until the brief is on disk and the app has heard of it. The disk alone
 * is too early: until the reply comes, text typed on is kept as typed over the
 * revision before, and after a crash is then shown beside the saved text.
 */
export async function saved(folder, text) {
  try {
    await browser.waitUntil(() => onDisk(folder) === text);
    // The one at the head of the brief, as other things in the panel have a status too.
    const status = '//*[@id="panel-brief"]//article/header//*[@role="status"]';
    // It says nothing while the brief is only read, and that it is not saved until it is.
    await expect($(status)).toHaveText(/^(Saved)?$/);
  } catch (error) {
    const screen = await $("#panel-brief").getText();
    throw new Error(
      `The brief never became "${text}". On disk: "${onDisk(folder)}". The brief panel showed:\n${screen}`,
      { cause: error },
    );
  }
}
