// What a person does on openform's screens, in one place.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projects } from "./running.mjs";

export const button = (name) => $(`button=${name}`);
export const brief = () => $("#brief");

export async function ready() {
  await expect($("#status")).toHaveText(expect.stringContaining("is ready."));
}

/** Makes a project through the first screen, and returns its folder. */
export async function createProject(name) {
  const folder = join(projects(), name.replaceAll(" ", "-"));
  await ready();
  await $("summary=Name and folder").click();
  await $("#name").setValue(name);
  await $("#new-folder").setValue(folder);
  await button("Start making").click();
  await brief().waitForExist();
  return folder;
}

export async function openProject(folder) {
  await ready();
  await $("summary=Open a folder").click();
  await $("#folder").setValue(folder);
  await button("Open").click();
  await brief().waitForExist();
}

export const onDisk = (folder, file = "brief.md") => readFileSync(join(folder, file), "utf8");
export const changeOnDisk = (folder, text, file = "brief.md") => writeFileSync(join(folder, file), text);

export async function saved(folder, text) {
  await browser.waitUntil(() => onDisk(folder) === text, { timeoutMsg: `the brief on disk never became "${text}"` });
}
