// The screens in a plain browser, with the browser tests' stand-in core and the
// example desk arm. Nothing runs behind them. `pnpm preview:ui` serves it with
// reload on save; `pnpm preview:ui:build` writes dist-preview/.
import { execSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import { deskArm } from "./tests/e2e/desk-arm";
import { fakeCore } from "./tests/e2e/fake-core";
import app from "./vite.config";

const git = (args: string) => execSync(`git ${args}`, { encoding: "utf8" }).trim();

// Runs in the page before the app does.
const label = (text: string) => {
  addEventListener("DOMContentLoaded", () => {
    const note = document.createElement("button");
    note.textContent = text;
    note.title = "Click to hide";
    note.style.cssText =
      "position:fixed;left:50%;top:8px;transform:translateX(-50%);white-space:nowrap;z-index:99999;font:12px system-ui;padding:4px 10px;border:0;border-radius:99px;background:Canvas;color:CanvasText;box-shadow:0 0 0 1px GrayText;opacity:.85;cursor:pointer";
    note.onclick = () => note.remove();
    document.body.append(note);
  });
};

/** The script that the tests would add to the page, as text. */
async function standInCore(): Promise<string> {
  let script = "";
  const page = {
    addInitScript: async (run: (given: unknown) => void, given: unknown) => {
      script = `(${run})(${JSON.stringify(given)})`;
    },
  } as unknown as Page;
  await fakeCore(page, {
    example: true,
    extra: deskArm(),
    events: "all",
    // The samples' own name has letters that test the text handling.
    change: (project) => ({ ...project, manifest: { ...project.manifest, name: "Desk arm" } }),
  });
  const recent = JSON.stringify([{ folder: "/work/desk-arm", name: "Desk arm" }]);
  const from = `${git("rev-parse --abbrev-ref HEAD")} ${git("rev-parse --short HEAD")}`;
  const text = `Preview of ${from} · sample data, nothing really runs`;
  // Made-up numbers, to show the graphs. The dialog says that they are samples.
  const ramp = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => Math.round(from + ((to - from) * i) / (n - 1) + (i % 3 === 0 ? 2 : 0)));
  const days = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue"];
  const usage = {
    sample: true,
    limits: [
      {
        name: "Claude",
        resets: "Resets Tue",
        past: 40,
        days,
        left: [...ramp(48, 22, 14), ...ramp(96, 54, 26), ...ramp(53, 24, 26)],
      },
      {
        name: "Codex",
        resets: "Resets Wed",
        past: 40,
        days,
        left: [...ramp(92, 70, 22), ...ramp(69, 41, 18), ...ramp(40, 8, 26)],
      },
    ],
  };
  return [
    `window.__openformUsage = ${JSON.stringify(usage)}`,
    `try { localStorage.setItem("openform.recent", ${JSON.stringify(recent)}) } catch {}`,
    script,
    `(${label})(${JSON.stringify(text)})`,
  ]
    .join(";\n")
    .replaceAll("</", "<\\/");
}

const preview: Plugin = {
  name: "preview",
  async transformIndexHtml() {
    return [
      // First, because the script is long and the browser looks for this near the top.
      { tag: "meta", attrs: { charset: "utf-8" }, injectTo: "head-prepend" },
      { tag: "script", children: await standInCore(), injectTo: "head-prepend" },
    ];
  },
};

export default defineConfig(async (env) =>
  mergeConfig(await app(env), {
    base: "./",
    plugins: [preview],
    server: { port: 5190, strictPort: false, open: true },
    // Few files, so that the build is quick to put online.
    build: { outDir: "dist-preview", rolldownOptions: { output: { codeSplitting: false } } },
  }),
);
