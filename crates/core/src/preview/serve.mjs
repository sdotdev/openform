// openform's own script, run with the user's Node to serve a project's pages with
// the Vite that the project has installed. A project without Vite can have plain
// pages in its folder "app", which are served as they are and run nothing here.
//
// The project's config is loaded here, once, and Vite is told of no config file,
// so that a change to it never runs by itself. The change ends the server instead.
// One JSON line each tells openform what happened.
//
// This is no sandbox: the config and every plugin run with all of the user's rights.

import { existsSync, readFileSync, realpathSync, statSync, watch } from "node:fs";
import { createServer } from "node:http";
import { extname, join, relative, resolve, sep } from "node:path";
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
// After it, each line turns picking on or off, or says something to the page's serial port.
let picking = false;
let tellPages = () => {};
let tellSerial = () => {};
let openAt = 0;
let after = "";
process.stdin.on("data", (data) => {
  after += data;
  const lines = after.split("\n");
  after = lines.pop() ?? "";
  for (const line of lines) {
    if (line.startsWith("serial ")) {
      try {
        tellSerial(JSON.parse(line.slice(7)));
      } catch {}
      continue;
    }
    if (line !== "pick on" && line !== "pick off") continue;
    picking = line === "pick on";
    tellPages();
  }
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
const pages = join(root, "app");
// openform says which it asked the user about. Plain pages never run Vite.
const plain = process.argv[3] === "plain";
if (plain ? !existsSync(join(pages, "index.html")) : !existsSync(entry)) await end({ problem: "no_vite" });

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

// Picking. In development, React's compiler hands the source of each element to
// `jsxDEV`, which React 19 no longer keeps. A module of openform's own stands in
// its place for the project's files, and puts the source on the element. The
// files of the project do not change.
const JSX = "\0openform:jsx";
const PICK = "openform:pick";
const SERIAL = "openform:serial-port";

const jsxModule = `
import * as real from "react/jsx-dev-runtime";
import "${PICK}";
export const Fragment = real.Fragment;
// Only what the browser draws. Other renderers have elements of their own, such
// as a 3D scene's, which fail on a property that they do not know.
const drawn = new Set(("a abbr address area article aside audio b bdi bdo blockquote body br button canvas caption cite code col " +
  "colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 " +
  "header hgroup hr i iframe img input ins kbd label legend li main map mark menu meter nav ol optgroup option output p picture " +
  "pre progress q rp rt ruby s samp search section select small span strong sub summary sup svg table tbody td textarea tfoot th " +
  "thead time tr u ul var video g path rect circle ellipse polygon polyline text tspan use image").split(" "));
export const jsxDEV = (type, props, key, isStatic, source, self) =>
  real.jsxDEV(
    type,
    typeof type === "string" && (drawn.has(type) || type.includes("-")) && source && source.fileName
      ? { ...props, "data-openform-source": source.lineNumber + ":" + source.fileName }
      : props,
    key,
    isStatic,
    source,
    self,
  );
`;

// What runs in the page. The page is the project's own, so nothing that comes from
// here is trusted: openform checks the file and the line.
const pickModule = `
let on = false;
let box;
const marked = (at) => at instanceof Element ? at.closest("[data-openform-source]") : null;
const draw = (at) => {
  if (!box) return;
  const seen = marked(at) ?? (at instanceof Element ? at : null);
  if (!seen) return void (box.style.display = "none");
  const r = seen.getBoundingClientRect();
  Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
};
const set = (to) => {
  on = to;
  box?.remove();
  box = undefined;
  if (!on) return;
  box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:fixed;display:none;pointer-events:none;z-index:2147483647;box-sizing:border-box;border:2px solid #2b59c3;border-radius:4px;background:rgba(43,89,195,.14)";
  document.documentElement.append(box);
};
const picked = (at) => {
  const mark = marked(at)?.getAttribute("data-openform-source") ?? "";
  const colon = mark.indexOf(":");
  const file = colon > 0 ? mark.slice(colon + 1) : null;
  import.meta.hot.send("openform:picked", { file, line: Number(mark.slice(0, colon)) || null });
  set(false);
};
// Taken before the page sees it, so that picking a button does not press it.
const hold = (event) => {
  if (!on) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
};
for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "submit"])
  addEventListener(type, hold, true);
addEventListener("click", (event) => hold(event) && picked(event.target), true);
addEventListener("pointermove", (event) => on && draw(event.target), true);
addEventListener("focusin", (event) => on && draw(event.target), true);
addEventListener("keydown", (event) => {
  if (!on) return;
  if (event.key === "Escape" && hold(event)) {
    set(false);
    import.meta.hot.send("openform:pick-ended", {});
  } else if ((event.key === "Enter" || event.key === " ") && hold(event)) picked(document.activeElement);
}, true);
if (import.meta.hot) {
  import.meta.hot.on("openform:pick", (data) => set(data.on === true));
  // A page that loads while picking is on is told so.
  import.meta.hot.send("openform:ready", {});
}
`;

// Gives the page the Web Serial API, joined to the board that openform has, real
// or simulated. The page needs no change. Text only: bytes that are not UTF-8 are lost.
const serialModule = `
const hot = import.meta.hot;
const info = { usbVendorId: 0x2341, usbProductId: 0x0043 };
let port;
let baud = 0;
let incoming = null;
let reader = null;
let readable = null;
let writable = null;
const say = () => hot.send("openform:serial-open", { baud });
class Port extends EventTarget {
  getInfo() { return { ...info }; }
  async open(options) {
    if (baud) throw new DOMException("The port is already open.", "InvalidStateError");
    baud = Number(options?.baudRate) || 0;
    if (!baud) throw new TypeError("open needs a baudRate.");
    say();
  }
  async close() {
    baud = 0;
    try { reader?.close(); } catch {}
    reader = readable = writable = null;
    say();
  }
  async forget() { await this.close(); }
  async setSignals() {}
  async getSignals() {
    return { clearToSend: true, dataCarrierDetect: true, dataSetReady: true, ringIndicator: false };
  }
  get readable() {
    if (!baud) return null;
    readable ??= new ReadableStream({
      start(controller) { reader = controller; },
      cancel() { reader = readable = null; },
    });
    return readable;
  }
  get writable() {
    if (!baud) return null;
    if (!writable) {
      const words = new TextDecoder();
      writable = new WritableStream({
        write(chunk) {
          const text = words.decode(chunk, { stream: true });
          if (text) hot.send("openform:serial", { text });
        },
        close() { writable = null; },
        abort() { writable = null; },
      });
    }
    return writable;
  }
}
if (hot) {
  port = new Port();
  const serial = Object.assign(new EventTarget(), {
    requestPort: async () => port,
    getPorts: async () => [port],
  });
  Object.defineProperty(Navigator.prototype, "serial", { configurable: true, get: () => serial });
  hot.on("openform:serial", ({ text }) => {
    if (!baud) return;
    port.readable;
    incoming ??= new TextEncoder();
    reader?.enqueue(incoming.encode(text));
  });
  // A page that loads again has its port closed.
  say();
}
`;

// The files that openform marked, as Vite names them.
const markedFiles = new Set();
const slashed = (path) => path.replaceAll("\\", "/");

/**
 * The file that the page names, from the project's folder. Only a marked one is
 * looked up, so that a page cannot have openform look anywhere. Real paths are
 * compared, as Vite gives them and the folder may be opened through a link.
 */
const fromProject = (root, file) => {
  if (typeof file !== "string" || !markedFiles.has(slashed(file))) return null;
  try {
    return slashed(relative(realpathSync.native(root), realpathSync.native(file)));
  } catch {
    return null;
  }
};

// The preview's window shows the pages inside the outline of a phone or a computer. The page
// says which it is made for with <meta name="openform-device" content="phone">.
const DEVICE = "/@openform/device";
const devicePage = `<!doctype html>
<meta charset="utf-8">
<title>Preview</title>
<style>
:root { color-scheme: light dark; --back: #fafafa; --body: #18181b; --edge: #66666e; --text: #18181b; --on: #1e40af; }
@media (prefers-color-scheme: dark) { :root { --back: #0b0b0c; --body: #2a2a2e; --edge: #4a4a50; --text: #f4f4f5; --on: #2b59c3; } }
body { margin: 0; height: 100vh; display: flex; flex-direction: column; align-items: center; background: var(--back); color: var(--text); font: 13px system-ui, sans-serif; }
nav { display: flex; gap: 4px; padding: 8px; }
button { font: inherit; color: inherit; background: none; border: 0; border-radius: 99px; padding: 4px 12px; cursor: pointer; }
button[aria-pressed="true"] { background: var(--on); color: #fff; }
main { flex: 1; align-self: stretch; position: relative; overflow: hidden; }
#device { position: absolute; left: 50%; top: 50%; }
#screen { position: relative; background: #fff; overflow: hidden; }
iframe { display: block; border: 0; width: 100%; height: 100%; }
.phone { padding: 12px; background: var(--body); border: 2px solid var(--edge); border-radius: 56px; }
.phone #screen { width: 390px; height: 800px; padding-top: 44px; border-radius: 44px; }
.phone #screen::before { content: ""; position: absolute; top: 10px; left: 50%; translate: -50%; width: 110px; height: 30px; border-radius: 99px; background: #000; }
.phone iframe { height: 756px; }
.computer #screen { width: 1280px; height: 800px; border: 16px solid var(--body); border-radius: 20px 20px 0 0; }
.computer::after { content: ""; display: block; height: 28px; margin: 0 -72px; background: var(--edge); border-radius: 4px 4px 24px 24px; }
.computer { margin: 0 72px; }
</style>
<nav aria-label="Show as"><button data-as="phone">Phone</button><button data-as="computer">Computer</button></nav>
<main><div id="device"><div id="screen"><iframe src="/" title="The project's page"></iframe></div></div></main>
<script>
const device = document.getElementById("device");
const room = device.parentElement;
let chosen = sessionStorage.getItem("openform-device");
const fit = () => {
  const by = Math.min(1, (room.clientWidth - 24) / (device.offsetWidth + (device.className === "computer" ? 144 : 0)), (room.clientHeight - 24) / device.offsetHeight);
  device.style.transform = "translate(-50%, -50%) scale(" + by + ")";
  device.style.margin = "0";
};
const show = (as) => {
  device.className = as;
  for (const b of document.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.as === as));
  fit();
};
for (const b of document.querySelectorAll("button"))
  b.onclick = () => { chosen = b.dataset.as; sessionStorage.setItem("openform-device", chosen); show(chosen); };
document.querySelector("iframe").onload = (event) => {
  const said = event.target.contentDocument?.querySelector('meta[name="openform-device"]')?.content;
  show(chosen ?? (said === "phone" ? "phone" : "computer"));
};
addEventListener("resize", fit);
show(chosen ?? "computer");
</script>
`;
const sendDevice = (response) =>
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(devicePage);

const picker = (root) => ({
  name: "openform-pick",
  enforce: "pre",
  apply: "serve",
  resolveId(source, importer) {
    if (source === PICK) return "\0" + PICK;
    if (source === SERIAL) return "\0" + SERIAL;
    if (source !== "react/jsx-dev-runtime" || !importer || importer === JSX) return;
    // Only the project's own files are marked, not those of its packages.
    if (slashed(importer).includes("/node_modules/")) return;
    markedFiles.add(slashed(importer).split("?")[0]);
    return JSX;
  },
  load(id) {
    if (id === JSX) return jsxModule;
    if (id === "\0" + PICK) return pickModule;
    if (id === "\0" + SERIAL) return serialModule;
  },
  // Also on a page without React, to say that openform cannot tell its source.
  transformIndexHtml: () => [
    // First, so that it is there when the page's own scripts run.
    { tag: "script", attrs: { type: "module", src: "/@id/__x00__" + SERIAL }, injectTo: "head-prepend" },
    { tag: "script", attrs: { type: "module", src: "/@id/__x00__" + PICK }, injectTo: "body" },
  ],
  configureServer(server) {
    server.middlewares?.use(DEVICE, (request, response, next) =>
      request.method === "GET" ? sendDevice(response) : next(),
    );
    tellPages = () => server.ws.send("openform:pick", { on: picking });
    tellSerial = (text) => server.ws.send("openform:serial", { text });
    server.ws.on("openform:serial-open", (data) => {
      const baud = Number.isInteger(data?.baud) && data.baud > 0 && data.baud < 2 ** 31 ? data.baud : 0;
      // Only a change is said, so that a page that loads says nothing.
      if (baud === openAt) return;
      openAt = baud;
      say({ app_open: baud });
    });
    server.ws.on("openform:serial", (data) => {
      if (typeof data?.text !== "string") return;
      // In pieces that fit a line, none of which cuts a character in two. More than
      // openform keeps is dropped there.
      for (const piece of data.text.slice(0, 65536).match(/[\s\S]{1,512}/gu) ?? []) say({ app: piece });
    });
    server.ws.on("openform:ready", (_, client) => client.send("openform:pick", { on: picking }));
    server.ws.on("openform:picked", (data) => {
      if (!picking) return;
      picking = false;
      tellPages();
      const file = fromProject(root, data?.file);
      const line = Number.isInteger(data?.line) && data.line > 0 && data.line < 2 ** 31 ? data.line : null;
      say({ picked: { file, line } });
    });
    server.ws.on("openform:pick-ended", () => {
      if (!picking) return;
      picking = false;
      tellPages();
      say({ pick_ended: {} });
    });
  },
});

// What the scripts use in place of Vite's own link to the server. What the page
// says is sent one after the other, so that it arrives in order.
const hotScript = `
{
const events = new EventSource("/@openform/events");
events.addEventListener("openform:reload", () => location.reload());
let last = Promise.resolve();
window.openformHot = {
  on: (name, hear) => events.addEventListener(name, (event) => hear(JSON.parse(event.data))),
  send: (event, data) => {
    last = last.then(() => fetch("/@openform/say", { method: "POST", body: JSON.stringify({ event, data }) })).catch(() => {});
  },
};
}
`;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

/** The file that an address names, only from inside the pages' folder and never a hidden one. */
const page = (path) => {
  try {
    const parts = decodeURIComponent(path).split(/[/\\]/).filter(Boolean);
    if (parts.some((part) => part.startsWith("."))) return null;
    const folder = realpathSync(pages);
    let file = realpathSync(join(folder, ...parts));
    if (statSync(file).isDirectory()) file = realpathSync(join(file, "index.html"));
    return file.startsWith(folder + sep) ? file : null;
  } catch {
    return null;
  }
};

const servePlain = async () => {
  const clients = new Set();
  const heard = new Map();
  const tell = (to, name, data) => to.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  const ws = {
    on: (name, hear) => heard.set(name, hear),
    send: (name, data) => {
      for (const client of clients) tell(client, name, data);
    },
  };
  // Ordinary scripts and no modules, so that the port is there before any script
  // of the page's runs, of either kind.
  const classic = (code) =>
    `{\nconst hot = window.openformHot;\n${code.replace("const hot = import.meta.hot;", "").replaceAll("import.meta.hot", "hot")}\n}`;
  const scripts = {
    "/@openform/hot.js": hotScript,
    "/@openform/serial.js": classic(serialModule),
    "/@openform/pick.js": classic(pickModule),
  };
  let here = "";
  const server = createServer((request, response) => {
    const send = (status, type, body) =>
      response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
    const no = (status) => send(status, "text/plain", "Not here.");
    // Another site's name that points at this computer is not served.
    if (request.headers.host !== here) return no(403);
    const path = (request.url ?? "/").split("?")[0];
    if (request.method === "POST" && path === "/@openform/say") {
      // Only the page itself speaks, not another site that is open in a browser.
      if (request.headers.origin !== `http://${here}`) return no(403);
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (data) => {
        body += data;
        if (body.length > 1 << 20) request.destroy();
      });
      request.on("end", () => {
        try {
          const { event, data } = JSON.parse(body);
          // "ready" is answered to every page: this one listens by now, and may not have
          // when its stream was opened.
          heard.get(event)?.(data, ws);
        } catch {}
        response.writeHead(204).end();
      });
      return;
    }
    if (request.method !== "GET") return no(405);
    if (path === "/@openform/events") {
      response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      response.write("\n");
      clients.add(response);
      response.on("close", () => clients.delete(response));
      // A page that loads while picking is on is told so.
      heard.get("openform:ready")?.({}, { send: (name, data) => tell(response, name, data) });
      return;
    }
    if (path === DEVICE) return sendDevice(response);
    if (Object.hasOwn(scripts, path)) return send(200, TYPES[".js"], scripts[path]);
    const file = page(path);
    if (!file) return no(404);
    let body;
    try {
      body = readFileSync(file);
    } catch {
      return no(404);
    }
    if (extname(file) === ".html") {
      // First, so that the port is there when the page's own modules run.
      const added = ["hot", "serial", "pick"].map((name) => `<script src="/@openform/${name}.js"></script>`).join("");
      const text = body.toString("utf8");
      const head = /<head[^>]*>|<!doctype[^>]*>/i.exec(text);
      const at = head ? head.index + head[0].length : 0;
      body = text.slice(0, at) + added + text.slice(at);
    }
    send(200, TYPES[extname(file)] ?? "application/octet-stream", body);
  });
  picker(root).configureServer({ ws });
  await new Promise((done, failed) => server.once("error", failed).listen(0, "127.0.0.1", done));
  here = `127.0.0.1:${server.address().port}`;
  // A change to the pages shows at once.
  let soon;
  watch(pages, { recursive: true }, () => {
    clearTimeout(soon);
    soon = setTimeout(() => ws.send("openform:reload", {}), 200);
  }).on("error", () => {});
  say({ port: server.address().port });
};

let open = false;
const serveVite = async () => {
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
    // Files are named from the project's folder, also when Vite serves one inside it.
    plugins: [picker(root), ...(config.plugins ?? []), check],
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
};

try {
  if (plain) await servePlain();
  else await serveVite();
} catch (why) {
  await end(open ? { problem: "network" } : { problem: "failed", why: String(why?.message ?? why).slice(0, 500) });
}
