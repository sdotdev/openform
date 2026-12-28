// openform's own script, run with the user's Node to serve a project's pages with
// the Vite that the project has installed.
//
// The project's config is loaded here, once, and Vite is told of no config file,
// so that a change to it never runs by itself. The change ends the server instead.
// One JSON line each tells openform what happened.
//
// This is no sandbox: the config and every plugin run with all of the user's rights.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// openform keeps the input open for as long as it wants the server, and sends one
// word first, which marks the lines of this script.
process.stdin.on("end", () => process.exit(0));
const word = await new Promise((done) => {
  let held = "";
  const hear = (data) => {
    held += data;
    const at = held.indexOf("\n");
    if (at < 0) return;
    process.stdin.off("data", hear);
    done(held.slice(0, at));
  };
  process.stdin.on("data", hear);
});
process.stdin.resume();

// On a line of its own, also after output of the project's that ended in none.
const say = (line) => process.stdout.write(`\nopenform-preview ${word} ${JSON.stringify(line)}\n`);
const end = async (line, server) => {
  say(line);
  // A server that does not close in a second is left to the end of the process.
  await Promise.race([server?.close(), new Promise((done) => setTimeout(done, 1000))]);
  process.exit("problem" in line ? 1 : 0);
};

/** Whether these settings serve this computer only. */
const local = (server) =>
  server.host === "127.0.0.1" &&
  !server.middlewareMode &&
  server.cors === false &&
  Array.isArray(server.allowedHosts) &&
  // Vite adds the address that it serves on.
  server.allowedHosts.every((host) => host === "127.0.0.1") &&
  [server.ws, server.hmr].every(
    (own) =>
      typeof own !== "object" ||
      (own.port === undefined && own.server === undefined && (own.host === undefined || own.host === "127.0.0.1")),
  );

const root = resolve(process.argv[2] ?? ".");
const entry = join(root, "node_modules", "vite", "dist", "node", "index.js");
if (!existsSync(entry)) await end({ problem: "no_vite" });

const CONFIGS = ["js", "mjs", "ts", "cjs", "mts", "cts"].map((type) => join(root, `vite.config.${type}`));

const read = (path) => {
  try {
    // As openform does before the start: an ordinary file of a modest size.
    const found = statSync(path);
    if (!found.isFile() || found.size > 4 << 20) return "not read";
    return readFileSync(path, "latin1");
  } catch {
    return undefined;
  }
};
// What the config files held before any of them ran.
const before = new Map(CONFIGS.map((path) => [path, read(path)]));

let open = false;
try {
  process.chdir(root);
  const vite = await import(pathToFileURL(entry).href);
  const env = { command: "serve", mode: "development", isSsrBuild: false, isPreview: false };
  const loaded = await vite.loadConfigFromFile(env, undefined, root);
  const config = loaded?.config ?? {};
  const asked = config.server ?? {};
  // Vite's own settings for who is served, whatever the project asks for.
  const check = {
    name: "openform-preview",
    enforce: "post",
    configResolved: {
      order: "post",
      handler(resolved) {
        // Looked at before any server is made, because a plugin can change them.
        open = !local(resolved.server);
        if (open) throw new Error("not on this computer only");
      },
    },
  };
  const server = await vite.createServer({
    ...config,
    configFile: false,
    root: config.root ? resolve(root, config.root) : root,
    plugins: [...(config.plugins ?? []), check],
    server: {
      ...asked,
      host: "127.0.0.1",
      port: 0,
      strictPort: false,
      open: false,
      https: undefined,
      middlewareMode: false,
      origin: undefined,
      // Updates go over the server itself, never over a port of their own.
      hmr: asked.hmr === false ? false : undefined,
      ws: asked.ws === false ? false : undefined,
      allowedHosts: [],
      cors: false,
      fs: { ...asked.fs, strict: true, allow: [root] },
    },
  });
  await server.listen();
  if (server.httpServer.address().address !== "127.0.0.1") await end({ problem: "network" }, server);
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
  await end(open ? { problem: "network" } : { problem: "failed", why: String(why?.message ?? why).slice(0, 500) });
}
