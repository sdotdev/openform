// openform's own script, run with the user's Node to serve a project's pages with
// the Vite that the project has installed.
//
// The project's config is loaded here, once, and Vite is told of no config file,
// so that a change to it never runs by itself. The change ends the server instead.
// One JSON line each tells openform what happened.
//
// This is no sandbox: the config and every plugin run with all of the user's rights.

import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const say = (line) => process.stdout.write(`openform-preview ${JSON.stringify(line)}\n`);
const end = async (line, server) => {
  say(line);
  // A server that does not close in a second is left to the end of the process.
  await Promise.race([server?.close(), new Promise((done) => setTimeout(done, 1000))]);
  process.exit("problem" in line ? 1 : 0);
};

// openform keeps this open for as long as it wants the server.
process.stdin.on("end", () => process.exit(0)).resume();

const root = resolve(process.argv[2] ?? ".");
const entry = join(root, "node_modules", "vite", "dist", "node", "index.js");
if (!existsSync(entry)) await end({ problem: "no_vite" });

const CONFIGS = ["js", "mjs", "ts", "cjs", "mts", "cts"].map((type) => join(root, `vite.config.${type}`));

const read = (path) => {
  try {
    return readFileSync(path, "latin1");
  } catch {
    return undefined;
  }
};
// What the config files held before any of them ran.
const before = new Map(CONFIGS.map((path) => [path, read(path)]));

try {
  process.chdir(root);
  const vite = await import(pathToFileURL(entry).href);
  const env = { command: "serve", mode: "development", isSsrBuild: false, isPreview: false };
  const loaded = await vite.loadConfigFromFile(env, undefined, root);
  const config = loaded?.config ?? {};
  const server = await vite.createServer({
    ...config,
    configFile: false,
    root: config.root ? resolve(root, config.root) : root,
    server: { ...config.server, host: "127.0.0.1", port: 0, strictPort: false, open: false, https: undefined },
  });
  await server.listen();
  // What was run to make the config, and any config file that appears later. They
  // are looked at again and again, because a watcher can miss the first moments.
  for (const dependency of loaded?.dependencies ?? []) {
    const path = resolve(root, dependency);
    if (!before.has(path)) before.set(path, read(path));
  }
  const look = setInterval(() => {
    for (const [path, held] of before) {
      if (read(path) === held) continue;
      clearInterval(look);
      void end({ changed: relative(root, path).replaceAll("\\", "/") }, server);
      return;
    }
  }, 250);
  say({ port: server.httpServer.address().port });
} catch (why) {
  await end({ problem: "failed", why: String(why?.message ?? why).slice(0, 500) });
}
