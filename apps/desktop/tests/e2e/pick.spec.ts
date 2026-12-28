// Picking in a preview's page, with openform's script, the real Vite and React.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const script = fileURLToPath(new URL("../../../../crates/core/src/preview/serve.mjs", import.meta.url));

const files = {
  "package.json": '{"type":"module"}',
  "index.html": '<div id="root"></div><p>Not React</p><script type="module" src="/src/main.jsx"></script>',
  "src/main.jsx":
    'import { createRoot } from "react-dom/client";\nimport { App } from "./App.jsx";\ncreateRoot(document.getElementById("root")).render(<App />);\n',
  "src/App.jsx":
    'export function App() {\n  return (\n    <main>\n      <button type="button" onClick={() => { document.title = "pressed"; }}>Buy</button>\n      <mesh />\n    </main>\n  );\n}\n',
};

// Also with Vite serving a folder inside the project, and with a project opened
// through a link: the file is named from the project's folder.
for (const { inside, linked } of [
  { inside: "", linked: false },
  { inside: "web/", linked: false },
  { inside: "", linked: true },
])
  test(`a click while picking names ${inside}src/App.jsx and its line${linked ? ", through a link" : ""}`, async ({
    page,
  }) => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "openform-pick-")));
    mkdirSync(join(folder, "node_modules"));
    // A junction, which Windows allows to everyone.
    for (const name of ["vite", "react", "react-dom"])
      symlinkSync(
        dirname(fileURLToPath(import.meta.resolve(`${name}/package.json`))),
        join(folder, "node_modules", name),
        "junction",
      );
    mkdirSync(join(folder, inside, "src"), { recursive: true });
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(folder, name === "package.json" ? "" : inside, name), text);
    if (inside) writeFileSync(join(folder, "vite.config.js"), 'export default { root: "web" };\n');

    const opened = linked ? `${folder}-link` : folder;
    if (linked) symlinkSync(folder, opened, "junction");
    const server = spawn(process.execPath, [script, opened], { cwd: opened, stdio: ["pipe", "pipe", "inherit"] });
    const ended = new Promise((done) => server.once("exit", done));
    try {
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
      const { port } = await says();
      await page.goto(`http://127.0.0.1:${port}/`);
      const button = page.getByRole("button", { name: "Buy" });
      await expect(button).toHaveAttribute("data-openform-source", /^4:.*App\.jsx$/);

      // A renderer's own element is left as it is.
      await expect(page.locator("mesh")).not.toHaveAttribute("data-openform-source");
      const outline = page.locator("div[aria-hidden=true]");
      const pick = async () => {
        server.stdin.write("pick on\n");
        await outline.waitFor({ state: "attached" });
      };
      await pick();
      await button.click();
      expect(await says()).toEqual({ picked: { file: `${inside}src/App.jsx`, line: 4 } });
      expect(await page.title()).toBe("");
      await outline.waitFor({ state: "detached" });
      // Once picked, a click is the page's own again.
      await button.click();
      await expect.poll(() => page.title()).toBe("pressed");

      // By keyboard.
      await pick();
      await button.focus();
      await page.keyboard.press("Enter");
      expect(await says()).toEqual({ picked: { file: `${inside}src/App.jsx`, line: 4 } });
      // What React did not draw has no file.
      await pick();
      await page.getByText("Not React").click();
      expect(await says()).toEqual({ picked: { file: null, line: null } });
      // Given up.
      await pick();
      await page.keyboard.press("Escape");
      expect(await says()).toEqual({ pick_ended: {} });
    } finally {
      server.kill();
      await ended;
      if (linked) rmSync(opened, { force: true });
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  });
