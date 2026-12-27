import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const read = (path) => JSON.parse(readFileSync(join(import.meta.dirname, "..", path), "utf8"));

test("the development label changes the window title and nothing else about the window", () => {
  const app = read("apps/desktop/src-tauri/tauri.conf.json").app.windows;
  const labelled = read("packaging/tauri.dev.json").app.windows;
  assert.deepEqual(
    labelled,
    app.map((window) => ({ ...window, title: `${window.title} (development build)` })),
  );
});
