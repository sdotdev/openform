import assert from "node:assert/strict";
import { test } from "node:test";
import { allowed, approvedFor } from "./licences.mjs";

test("approved licences pass, in every way they are written", () => {
  for (const text of [
    "MIT",
    "MIT OR Apache-2.0",
    "Unlicense/MIT",
    "Apache-2.0 / MIT",
    "(MIT OR Apache-2.0) AND Unicode-3.0",
    "Apache-2.0 WITH LLVM-exception",
    "MIT OR Apache-2.0 OR LGPL-2.1-or-later",
  ]) {
    assert.equal(allowed(text), true, text);
  }
});

test("copyleft, unknown, missing and unreadable ones fail", () => {
  for (const text of [
    "GPL-3.0-only",
    "MIT AND GPL-2.0",
    "(MIT OR Apache-2.0) AND LGPL-3.0",
    "GPL-2.0 WITH Classpath-exception-2.0",
    "SEE LICENSE IN LICENSE.md",
    "MIT AND",
    "(MIT",
    "",
    undefined,
  ]) {
    assert.equal(allowed(text), false, String(text));
  }
});

test("the font licence is approved for fonts and nothing else", () => {
  const font = { from: "npm", name: "@fontsource-variable/geist", licence: "OFL-1.1" };
  assert.equal(approvedFor(font), true);
  assert.equal(approvedFor({ ...font, name: "left-pad" }), false);
  assert.equal(approvedFor({ ...font, from: "cargo" }), false);
});

test("a named test tool passes, from npm only", () => {
  const tool = { from: "npm", name: "css-value", licence: "Unknown" };
  assert.equal(approvedFor(tool), true);
  assert.equal(approvedFor({ ...tool, from: "cargo" }), false);
  assert.equal(approvedFor({ ...tool, name: "css-values" }), false);
});

test("the CAD engine is approved under its own licence and no other", () => {
  const cad = { from: "npm", name: "replicad-opencascadejs", licence: "LGPL-2.1-only" };
  assert.equal(approvedFor(cad), true);
  assert.equal(approvedFor({ ...cad, licence: "GPL-3.0-only" }), false);
  assert.equal(approvedFor({ ...cad, name: "another" }), false);
});
