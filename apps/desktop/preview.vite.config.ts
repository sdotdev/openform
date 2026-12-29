// The screens in a plain browser, with the browser tests' stand-in core and the
// example desk arm. Nothing runs behind them. `pnpm preview:ui` serves it with
// reload on save; `pnpm preview:ui:build` writes dist-preview/.
import { execSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import { sampleEvents } from "../../packages/crew/demo/sample-events";
import { recordedChat } from "./preview.chat";
import { demo } from "./preview.demo";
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

const chat = process.env.OPENFORM_PREVIEW_CHAT === "1";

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
    // With OPENFORM_PREVIEW_CHAT=1 the chat starts empty, with a sample answer to play.
    // Without it, the story goes in without its sessions: it fills Team and leaves the chat to the recorded one.
    events: chat
      ? "live"
      : (sampleEvents.map(({ session_id, turn_id, ...event }) => event) as Partial<(typeof sampleEvents)[number]>[]),
    // The samples' own name has letters that test the text handling.
    change: (project) => ({ ...project, manifest: { ...project.manifest, name: "Desk arm" } }),
  });
  const recent = JSON.stringify([{ folder: "/work/desk-arm", name: "Desk arm" }]);
  const from = `${git("rev-parse --abbrev-ref HEAD")} ${git("rev-parse --short HEAD")}`;
  const text = `Preview of ${from} · sample data, nothing really runs`;
  return [
    `try { localStorage.setItem("openform.recent", ${JSON.stringify(recent)}) } catch {}`,
    script,
    `(${label})(${JSON.stringify(text)})`,
    chat ? `(${demo})(0)` : `(${recordedChat})(${sampleEvents.length})`,
  ]
    .join(";\n")
    .replaceAll("</", "<\\/");
}

const preview: Plugin = {
  name: "preview",
  async transformIndexHtml() {
    return [{ tag: "script", children: await standInCore(), injectTo: "head-prepend" }];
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
