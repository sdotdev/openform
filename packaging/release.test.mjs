import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { manifest, stages } from "./release.mjs";

test("stages name a share and a time with its zone", () => {
  const now = new Date("2027-01-01T00:00:00Z");
  expect(stages("10 now, 100 2027-01-05T10:00+01:00", now)).toEqual([
    { at: "2027-01-01T00:00:00.000Z", percent: 10 },
    { at: "2027-01-05T09:00:00.000Z", percent: 100 },
  ]);
  for (const bad of ["", "101 now", "10 tomorrow", "10 2027-01-05T09:00", "10", "10 now extra"]) {
    expect(() => stages(bad), bad).toThrow();
  }
});

test("a manifest names every system's installer and its signature", () => {
  const folder = mkdtempSync(join(tmpdir(), "release-"));
  const ends = [
    "windows-x64-setup.exe",
    "macos-apple-silicon.app.tar.gz",
    "macos-intel.app.tar.gz",
    "linux-x64.AppImage",
  ];
  expect(() => manifest(folder, "1.0.0", [], "u")).toThrow();
  for (const end of ends) {
    writeFileSync(join(folder, `openform-1.0.0-${end}`), "");
    writeFileSync(join(folder, `openform-1.0.0-${end}.sig`), end);
  }
  const made = manifest(folder, "1.0.0", [], "u");
  expect(made.platforms["linux-x86_64"]).toEqual({
    url: "u/openform-1.0.0-linux-x64.AppImage",
    signature: "linux-x64.AppImage",
  });
  expect(Object.keys(made.platforms)).toHaveLength(4);
  rmSync(folder, { recursive: true });
});
