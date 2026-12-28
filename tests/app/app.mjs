// Starts the real app for a test, keeps what it prints, and ends it.
import { spawn } from "node:child_process";
import { copyFileSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { root } from "../../scripts/run.mjs";

export const binary = join(root, "target/debug", process.platform === "win32" ? "openform.exe" : "openform");

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const exe = (name) => (process.platform === "win32" ? `${name}.exe` : name);

/**
 * A folder for one test's app: its data, what its web view keeps, projects, and in
 * `bin` the fake agent, where the app finds it as the user's OpenCode. OpenCode is
 * only started where there is a ripgrep, which the fake agent never uses.
 */
export function newProfile() {
  const profile = mkdtempSync(join(tmpdir(), "openform-e2e-"));
  mkdirSync(join(profile, "bin"));
  const fake = join(root, "target/debug", exe("openform-fake-agent"));
  for (const name of ["opencode", "rg"]) {
    copyFileSync(fake, join(profile, "bin", exe(name)));
  }
  return profile;
}

// Windows lets go of files a little after the process has gone.
export const removeProfile = (profile) =>
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** Keeps the app, and what its web view stores, out of the user's own folders. */
function environment(profile, port) {
  const web = join(profile, "web");
  // Windows calls it "Path", and one name must not come twice.
  const { PATH, Path, ...others } = process.env;
  return {
    ...others,
    PATH: [join(profile, "bin"), PATH ?? Path].join(delimiter),
    OPENFORM_TEST_DATA: join(profile, "data"),
    // The tests fetch nothing: a download finds no one at this address.
    HTTPS_PROXY: "http://127.0.0.1:9",
    https_proxy: "http://127.0.0.1:9",
    TAURI_WEBDRIVER_PORT: String(port),
    RUST_BACKTRACE: "1",
    XDG_DATA_HOME: web,
    XDG_CONFIG_HOME: web,
    XDG_CACHE_HOME: web,
    // macOS has no switch for this; the test build has a store of its own.
    WEBVIEW2_USER_DATA_FOLDER: web,
  };
}

/** Whether a session can be made, which takes a window. The session is ended again. */
async function hasWindow(port) {
  const sessions = `http://127.0.0.1:${port}/session`;
  const reply = await fetch(sessions, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ capabilities: {} }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!reply.ok) return false;
  const { value } = await reply.json();
  await fetch(`${sessions}/${value.sessionId}`, { method: "DELETE", signal: AbortSignal.timeout(5000) });
  return true;
}

/**
 * Opens the app with its WebDriver server on `port`, on a profile of its own,
 * never the user's. What it prints goes to `log`. Stopping it kills it, and
 * removes the profile only if it was made here.
 */
export async function startApp(port, log, { program = binary, args = [], limitMs = 90_000, profile } = {}) {
  const own = profile ?? newProfile();
  const child = spawn(program, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: environment(own, port),
  });
  const out = createWriteStream(log, { flags: "a" });
  child.stdout.pipe(out, { end: false });
  child.stderr.pipe(out, { end: false });
  let ended;
  const gone = new Promise((resolve) => {
    const over = (why) => {
      ended = why;
      resolve();
    };
    child.once("error", (error) => over(`could not start: ${error.message}`));
    child.once("close", (code, signal) => over(`ended with ${signal ?? code}`));
  });
  // A test run that dies must not leave a window behind.
  const orphan = () => child.kill("SIGKILL");
  process.once("exit", orphan);

  async function stop() {
    process.removeListener("exit", orphan);
    if (ended === undefined) child.kill("SIGKILL");
    await gone;
    await new Promise((resolve) => out.end(resolve));
    if (!profile) removeProfile(own);
  }

  const until = Date.now() + limitMs;
  while (Date.now() < until && ended === undefined) {
    try {
      const reply = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1000) });
      // The server answers before there is a window, and gives up on a session
      // after ten seconds without one, which a first start on Windows can pass.
      if (reply.ok && (await hasWindow(port))) return { stop, gone };
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const why = ended ?? `did not answer within ${limitMs / 1000} s`;
  await stop();
  throw new Error(`The app ${why}. What it printed:\n${readFileSync(log, "utf8").slice(-4000)}`);
}
