import assert from "node:assert/strict";
import { test } from "node:test";
import { affected } from "./affected.mjs";

test("documents and trials run nothing", () => {
  const files = ["docs/build-plan.md", "trials/0.1/x.rs", "README.md", "LICENSE", ".github/workflows/trial-0.7.yml"];
  assert.deepEqual(affected(files), { packages: false, screen: false, code: false, rust: false });
});

test("a change to the screen alone leaves the Rust tests out", () => {
  const files = [
    "apps/desktop/src/main.ts",
    "apps/desktop/tests/e2e/twin.spec.ts",
    "apps/desktop/vite.config.ts",
    "packages/ui/button.tsx",
    "docs/README.md",
  ];
  assert.deepEqual(affected(files), { packages: true, screen: true, code: true, rust: false });
});

test("Rust, lockfiles, fixtures and workflows run everything", () => {
  for (const file of [
    "crates/core/src/handler.rs",
    "crates/contracts/ts/generated.ts",
    "apps/desktop/src-tauri/src/main.rs",
    "tests/fixtures/projects/v1/openform.json",
    "tests/fixtures/projects/v1/brief.md",
    "Cargo.lock",
    "pnpm-lock.yaml",
    ".github/workflows/check.yml",
  ]) {
    const screen = /contracts|pnpm-lock|check\.yml/.test(file);
    assert.deepEqual(affected([file]), { packages: file === "pnpm-lock.yaml", screen, code: true, rust: true }, file);
  }
});

test("a path nobody listed counts as affecting everything", () => {
  assert.deepEqual(affected(["something/new.txt"]), { packages: false, screen: false, code: true, rust: true });
});

test("the browser tests also run for what they read from outside the screen", () => {
  for (const file of ["apps/desktop/src-tauri/tauri.conf.json", "tests/fixtures/projects/v3/firmware/arm.hex"]) {
    assert.equal(affected([file]).screen, true, file);
  }
});
