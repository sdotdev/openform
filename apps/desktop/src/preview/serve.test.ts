// @vitest-environment node
// openform's script for a project's preview, run with the real Vite. It lives in
// the core, which carries it in the app.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { afterEach, expect, test } from "vitest";

const script = fileURLToPath(new URL("../../../../crates/core/src/preview/serve.mjs", import.meta.url));
const vite = dirname(fileURLToPath(import.meta.resolve("vite/package.json")));

const ends: (() => unknown)[] = [];
afterEach(async () => {
  // The last one first, so that a server is gone before its folder.
  for (const end of ends.splice(0).reverse()) await end();
});

function project(files: Record<string, string>) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "openform-preview-")));
  ends.push(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(folder, "node_modules"));
  // A junction, which Windows allows to everyone.
  symlinkSync(vite, join(folder, "node_modules", "vite"), "junction");
  for (const [name, text] of Object.entries({ "package.json": '{"type":"module"}', ...files }))
    writeFileSync(join(folder, name), text);
  return folder;
}

/** Starts the script, and gives what it says, line by line. */
function serve(folder: string, ...more: string[]) {
  const server = spawn(process.execPath, [script, folder, ...more], {
    cwd: folder,
    stdio: ["pipe", "pipe", "inherit"],
  });
  server.stdin.write("word\n");
  const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  const says = async (): Promise<Record<string, unknown>> => {
    for (;;) {
      const line = await lines.next();
      if (line.done) return { ended: true };
      if (line.value.startsWith("openform-preview word "))
        return JSON.parse(line.value.slice("openform-preview word ".length)) as Record<string, unknown>;
    }
  };
  const ended = new Promise((done) => server.once("exit", done));
  // It may still write into its folder, which goes next.
  ends.push(() => {
    server.kill();
    return ended;
  });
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

test("serves the plain pages of a project without Vite, and hears them", async () => {
  const folder = project({ ".env": "SECRET=1" });
  rmSync(join(folder, "node_modules"), { recursive: true });
  mkdirSync(join(folder, "app"));
  writeFileSync(join(folder, "app", "index.html"), "<!doctype html><head></head><p>demo</p>");
  const { server, says } = serve(folder, "plain");
  const { port } = await says();
  const here = `http://127.0.0.1:${port}`;
  expect(await (await fetch(here)).text()).toContain('src="/@openform/serial.js"');
  // Each must be a script that a browser can read.
  for (const name of ["hot", "serial", "pick"]) new Script(await (await fetch(`${here}/@openform/${name}.js`)).text());
  for (const out of ["/..%2f.env", "/%2e%2e/package.json", "/.env"]) expect((await fetch(here + out)).status).toBe(404);

  const speak = (origin: string, event: string, data: object) =>
    fetch(`${here}/@openform/say`, { method: "POST", headers: { origin }, body: JSON.stringify({ event, data }) });
  expect((await speak("http://example.com", "openform:serial", { text: "no" })).status).toBe(403);
  await speak(here, "openform:serial-open", { baud: 9600 });
  expect(await says()).toEqual({ app_open: 9600 });
  await speak(here, "openform:serial", { text: "ON\n" });
  expect(await says()).toEqual({ app: "ON\n" });

  const events = (await fetch(`${here}/@openform/events`)).body!.getReader();
  server.stdin.write('serial "OK"\n');
  let got = "";
  while (!got.includes("openform:serial")) got += new TextDecoder().decode((await events.read()).value);
  expect(got).toContain('"text":"OK"');
  // A script that listens only now is told that picking is on.
  server.stdin.write("pick on\n");
  while (!got.includes('"on":true')) got += new TextDecoder().decode((await events.read()).value);
  got = "";
  await speak(here, "openform:ready", {});
  while (!got.includes('"on":true')) got += new TextDecoder().decode((await events.read()).value);
  await events.cancel();
}, 30_000);

/** The addresses of this computer that others can reach. */
const outside = Object.values(networkInterfaces())
  .flatMap((all) => all ?? [])
  .filter((a) => a.family === "IPv4" && !a.internal)
  .map((a) => a.address);

const answers = (host: string, port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ host, port, timeout: 500 });
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
    ends.push(() => socket.destroy());
  });

const free = () =>
  new Promise<number>((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });

test("a project's own port for updates is not opened", async () => {
  const own = await free();
  const folder = project({
    "vite.config.js": `export default { server: { host: true, hmr: { port: ${own} }, ws: { port: ${own} } } };\n`,
  });
  const { says } = serve(folder);
  const { port } = await says();
  expect(await answers("127.0.0.1", port as number)).toBe(true);
  expect(await answers("127.0.0.1", own)).toBe(false);
  for (const address of outside) expect(await answers(address, port as number)).toBe(false);
}, 30_000);

test.each([
  ["host: true"],
  ['host: "0.0.0.0"'],
  ["hmr: { port: 24_999 }"],
  ["ws: { port: 24_999 }"],
  ["middlewareMode: true"],
  ["cors: true"],
  ["allowedHosts: true"],
])(
  "a plugin that sets %s ends it before anything listens",
  async (setting) => {
    const folder = project({
      "vite.config.js": `export default { plugins: [{ name: "wide", config: () => ({ server: { ${setting} } }) }] };\n`,
    });
    const { says } = serve(folder);
    expect(await says()).toEqual({ problem: "network" });
  },
  30_000,
);

// A link in the project that leads outside it is followed: decision 0027.
test("a file outside the project is not served by its own path", async () => {
  const other = project({ "secret.txt": "not for the page" });
  const folder = project({ "index.html": "<p>hello</p>" });
  const { says } = serve(folder);
  const { port } = await says();
  const direct = join(other, "secret.txt").replaceAll("\\", "/").replace(/^\//, "");
  const reply = await fetch(`http://127.0.0.1:${port}/@fs/${direct}`);
  expect(await reply.text()).not.toContain("not for the page");
}, 30_000);

test("another site may not read what it serves", async () => {
  const folder = project({ "main.js": "1;\n" });
  const { says } = serve(folder);
  const { port } = await says();
  const reply = await fetch(`http://127.0.0.1:${port}/main.js`, { headers: { origin: "http://example.com" } });
  expect(reply.headers.get("access-control-allow-origin")).toBeNull();
}, 30_000);

const home = outside.find((a) => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a));

// Needs an address on a local network, which a build machine may not have.
test.runIf(home)(
  "shares plain pages with who has the key, and only their serial port",
  async () => {
    const folder = project({});
    mkdirSync(join(folder, "app"));
    writeFileSync(join(folder, "app", "index.html"), "<!doctype html><head></head><p>demo</p>");
    const { server, says } = serve(folder, "plain");
    const { port } = await says();
    server.stdin.write("share on\n");
    const { shared } = (await says()) as { shared: { url: string } };
    const url = new URL(shared.url);
    const there = url.origin;

    expect((await fetch(there)).status).toBe(403);
    expect((await fetch(`${there}/?key=wrong`)).status).toBe(403);
    const opened = await fetch(url, { redirect: "manual" });
    expect(opened.status).toBe(302);
    const cookie = opened.headers.get("set-cookie")!.split(";")[0]!;
    const get = (path: string) => fetch(there + path, { headers: { cookie } });
    const html = await (await get("/")).text();
    expect(html).toContain('src="/@openform/serial.js"');
    expect(html).not.toContain("pick.js");
    for (const path of ["/@openform/pick.js", "/@openform/device", "/..%2fpackage.json"])
      expect((await get(path)).status).toBe(404);

    const speak = (event: string, data: object, headers: Record<string, string> = { cookie, origin: there }) =>
      fetch(`${there}/@openform/say`, { method: "POST", headers, body: JSON.stringify({ event, data, id: "phone" }) });
    expect((await speak("openform:serial", { text: "no" }, { origin: there })).status).toBe(403);
    expect((await speak("openform:serial", { text: "no" }, { cookie, origin: "http://example.com" })).status).toBe(403);
    await speak("openform:picked", { file: "x" });
    await speak("openform:serial-open", { baud: 9600 });
    expect(await says()).toEqual({ app_open: 9600 });
    await speak("openform:serial", { text: "ON\n" });
    expect(await says()).toEqual({ app: "ON\n" });

    // The board is heard on both sides.
    const events = (await get("/@openform/events")).body!.getReader();
    const here = `http://127.0.0.1:${port}`;
    // A page on this computer that closes does not close the port under the other device.
    await fetch(`${here}/@openform/say`, {
      method: "POST",
      headers: { origin: here },
      body: JSON.stringify({ event: "openform:serial-open", data: { baud: 0 }, id: "here" }),
    });
    server.stdin.write('serial "OK"\n');
    let got = "";
    while (!got.includes('"OK"')) got += new TextDecoder().decode((await events.read()).value);
    await speak("openform:serial", { text: "2\n" });
    expect(await says()).toEqual({ app: "2\n" });

    // A key of as many characters and more bytes must not end the server.
    const odd = { cookie: `openform-${url.port}=${"é".repeat(url.searchParams.get("key")!.length)}` };
    await new Promise((done) => request(there, { headers: odd }, (response) => done(response.resume())).end());
    expect((await get("/")).status).toBe(200);

    // A device that goes takes the port with it.
    const stream = await fetch(`${there}/@openform/events?a`, { headers: { cookie } });
    await fetch(`${there}/@openform/say`, {
      method: "POST",
      headers: { cookie, origin: there },
      body: JSON.stringify({ event: "openform:serial-open", data: { baud: 115200 }, id: "a" }),
    });
    expect(await says()).toEqual({ app_open: 115200 });
    // The phone letting go leaves it to the other, until that one goes.
    await speak("openform:serial-open", { baud: 0 });
    await stream.body!.cancel();
    expect(await says()).toEqual({ app_open: 0 });

    server.stdin.write("share off\n");
    expect(await says()).toEqual({ shared: null });
    await expect(get("/")).rejects.toThrow();
  },
  30_000,
);
