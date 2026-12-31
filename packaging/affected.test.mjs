import assert from "node:assert/strict";
import { test } from "node:test";
import { affected } from "./affected.mjs";

test("documents and trials run nothing", () => {
  const files = ["docs/build-plan.md", "trials/0.1/x.rs", "README.md", "LICENSE", ".github/workflows/trial-0.7.yml"];
  assert.deepEqual(affected(files), { crew: false, tests: "", screen: false, code: false, rust: false });
});

test("a change to the screen alone leaves the Rust tests out", () => {
  const files = [
    "apps/desktop/src/main.ts",
    "apps/desktop/tests/e2e/twin.spec.ts",
    "apps/desktop/vite.config.ts",
    "packages/ui/button.tsx",
    "docs/README.md",
  ];
  const tests = "--filter ...@openform/desktop --filter ...@openform/ui";
  assert.deepEqual(affected(files), { crew: true, tests, screen: true, code: true, rust: false });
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
    const { code, rust, screen } = affected([file]);
    assert.deepEqual(
      { code, rust, screen },
      { code: true, rust: true, screen: /contracts|pnpm-lock|check\.yml/.test(file) },
      file,
    );
  }
});

test("only the TypeScript tests that a change can reach run", () => {
  const of = (file) => affected([file]).tests;
  assert.equal(of("crates/crew/src/live.rs"), "");
  assert.equal(of("packages/cad/src/a.ts"), "--filter ...@openform/cad");
  assert.equal(of("crates/core/src/units.rs"), "--filter ...@openform/materials");
  for (const file of ["crates/contracts/ts/generated.ts", "tests/fixtures/a.json", "pnpm-lock.yaml", "new.txt"]) {
    assert.equal(of(file), "-r", file);
  }
});

test("a path nobody listed counts as affecting everything", () => {
  assert.deepEqual(affected(["something/new.txt"]), {
    crew: false,
    tests: "-r",
    screen: false,
    code: true,
    rust: true,
  });
});

test("the browser tests also run for what they read from outside the screen", () => {
  for (const file of ["apps/desktop/src-tauri/tauri.conf.json", "tests/fixtures/projects/v4/firmware/arm.hex"]) {
    assert.equal(affected([file]).screen, true, file);
  }
});
