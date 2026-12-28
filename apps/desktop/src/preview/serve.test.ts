// @vitest-environment node
// openform's script for a project's preview, run with the real Vite. It lives in
// the core, which carries it in the app.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";

const script = fileURLToPath(new URL("../../../../crates/core/src/preview/serve.mjs", import.meta.url));
const vite = dirname(fileURLToPath(import.meta.resolve("vite/package.json")));

const ends: (() => void)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});

function project(files: Record<string, string>) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "openform-preview-")));
  ends.push(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, "node_modules"));
  // A junction, which Windows allows to everyone.
  symlinkSync(vite, join(folder, "node_modules", "vite"), "junction");
  for (const [name, text] of Object.entries({ "package.json": '{"type":"module"}', ...files }))
    writeFileSync(join(folder, name), text);
  return folder;
}

/** Starts the script, and gives what it says, line by line. */
function serve(folder: string) {
  const server = spawn(process.execPath, [script, folder], { cwd: folder, stdio: ["pipe", "pipe", "inherit"] });
  ends.push(() => server.kill());
  const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  const says = async (): Promise<Record<string, unknown>> => {
    for (;;) {
      const line = await lines.next();
      if (line.done) return { ended: true };
      if (line.value.startsWith("openform-preview "))
        return JSON.parse(line.value.slice("openform-preview ".length)) as Record<string, unknown>;
    }
  };
  const ended = new Promise((done) => server.once("exit", done));
  return { server, says, ended };
}

const writes = `import { writeFileSync } from "node:fs";\nwriteFileSync("ran.txt", "ran");\nexport default {};\n`;

test("serves the project's pages with its config, on this computer only", async () => {
  const folder = project({
    "vite.config.js":
      'export default { plugins: [{ name: "say", transform: (code) => code.replace("NAME", \'"from the config"\') }] };\n',
    "main.js": "console.log(NAME);\n",
  });
  const { server, says, ended } = serve(folder);
  const { port } = await says();
  const text = await (await fetch(`http://127.0.0.1:${port}/main.js`)).text();
  expect(text).toContain("from the config");

  // openform going away ends it too.
  server.stdin.end();
  await ended;
}, 30_000);

test("a changed config never runs: the server ends and names it", async () => {
  const folder = project({
    "vite.config.js": 'import "./plugin.js";\nexport default {};\n',
    "plugin.js": "export default 1;\n",
  });
  for (const changed of ["vite.config.js", "plugin.js"]) {
    writeFileSync(join(folder, "vite.config.js"), 'import "./plugin.js";\nexport default {};\n');
    writeFileSync(join(folder, "plugin.js"), "export default 1;\n");
    const { says, ended } = serve(folder);
    await says();
    writeFileSync(join(folder, changed), writes);
    expect(await says()).toEqual({ changed });
    await ended;
    expect(existsSync(join(folder, "ran.txt"))).toBe(false);
  }
}, 30_000);

test("a config file that appears later ends it too, and does not run", async () => {
  const folder = project({ "index.html": "<p>hello</p>" });
  const { says, ended } = serve(folder);
  await says();
  writeFileSync(join(folder, "vite.config.ts"), writes);
  expect(await says()).toEqual({ changed: "vite.config.ts" });
  await ended;
  expect(existsSync(join(folder, "ran.txt"))).toBe(false);
}, 30_000);

test("a project without Vite is not served", async () => {
  const folder = project({});
  rmSync(join(folder, "node_modules"), { recursive: true });
  const { says } = serve(folder);
  expect(await says()).toEqual({ problem: "no_vite" });
}, 30_000);
