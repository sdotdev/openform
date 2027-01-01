// The app a spec is driving, so that a test can quit it and start it again.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { freePort, newProfile, removeProfile, startApp } from "./app.mjs";

let app;
let profile;
let port;
let log;

/** Where a spec makes its projects. Removed with the profile. */
export const projects = () => join(profile, "projects");

/** Where the app itself makes a project when nobody says where. */
export const projectsFolder = () => join(profile, "home", "openform");

export async function start(logFile) {
  // These specs connect it on the screen themselves.
  profile = newProfile({ connected: !/(connections|first-chat|first-launch)\.spec/.test(logFile) });
  mkdirSync(projects());
  port = await freePort();
  log = logFile;
  app = await startApp(port, log, { profile, emptyStorage: true });
  return port;
}

export async function end() {
  await app?.stop();
  if (profile) removeProfile(profile);
}

async function startAgain() {
  app = await startApp(port, log, { profile });
  await browser.reloadSession();
}

/** Ends the app the hard way, as a crash or a forced quit does, and starts it again. */
export async function killAndRestart() {
  await app.stop();
  await startAgain();
}

/** Closes the window as a person would, waits for the app to end, and starts it again. */
export async function closeAndRestart() {
  try {
    await browser.closeWindow();
  } catch (error) {
    // WebdriverIO says so when the last window goes, which is what was asked.
    if (!error.message.includes("window handles")) throw error;
  }
  const late = new Promise((_, reject) => setTimeout(() => reject(new Error("The app stayed open.")), 20_000).unref());
  await Promise.race([app.gone, late]);
  await app.stop();
  await startAgain();
}
