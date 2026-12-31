import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { release } from "./release.mjs";

test("a release names each system's signed update, the two Macs apart", () => {
  const from = mkdtempSync(join(tmpdir(), "release-"));
  const builds = {
    "windows-x64": "nsis/openform_1.0.0_x64-setup.exe",
    "linux-x64": "appimage/openform_1.0.0_amd64.AppImage",
    "macos-apple-silicon": "macos/openform.app.tar.gz",
    "macos-intel": "macos/openform.app.tar.gz",
  };
  for (const [build, file] of Object.entries(builds)) {
    mkdirSync(join(from, build, file, ".."), { recursive: true });
    writeFileSync(join(from, build, file), build);
    writeFileSync(join(from, build, `${file}.sig`), `signed ${build}\n`);
  }
  const out = join(from, "out");
  release(from, out, "1.0.0", "https://example.invalid/v1.0.0");
  const { version, platforms } = JSON.parse(readFileSync(join(out, "latest.json"), "utf8"));
  assert.equal(version, "1.0.0");
  assert.equal(Object.keys(platforms).length, 4);
  for (const { url } of Object.values(platforms)) assert.ok(existsSync(join(out, url.split("/").at(-1))));
  assert.equal(platforms["darwin-x86_64"].signature, "signed macos-intel");
});
