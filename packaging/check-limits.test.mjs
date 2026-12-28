import assert from "node:assert/strict";
import { test } from "node:test";
import { exceptions, failures } from "./check-limits.mjs";

const limits = { download_mb: 150, installed_mb: 400, idle_memory_mb: 350, idle_cpu_percent: 1, start_seconds: 3 };
const good = {
  system: "linux",
  download_mb: { deb: 3, appimage: 82 },
  installed_mb: { deb: 9, appimage: 82 },
  idle_memory_mb: 320,
  idle_cpu_percent: 0.1,
  start_seconds: 1.2,
};

test("a build within every limit passes", () => {
  assert.deepEqual(failures(good, limits), []);
});

test("one oversized installer among several fails", () => {
  const found = failures({ ...good, download_mb: { deb: 3, appimage: 151 } }, limits);
  assert.deepEqual(found, ["linux: download_mb (appimage) is 151, over the limit of 150"]);
});

test("a measure that is missing, or not a number, fails", () => {
  const { idle_memory_mb, ...missing } = good;
  assert.equal(failures(missing, limits).length, 1);
  assert.equal(failures({ ...good, start_seconds: null }, limits).length, 1);
  assert.equal(failures({ ...good, download_mb: {} }, limits).length, 1);
});

test("a written exception raises one limit on one system only", () => {
  const allowed = exceptions(["# 0004\n\nLimit exception: idle_memory_mb on linux up to 380\n"]);
  assert.deepEqual(failures({ ...good, idle_memory_mb: 370 }, limits, allowed), []);
  assert.equal(failures({ ...good, system: "windows", idle_memory_mb: 370 }, limits, allowed).length, 1);
  assert.equal(failures({ ...good, idle_memory_mb: 381 }, limits, allowed).length, 1);
});

test("too much idle memory fails", () => {
  const found = failures({ ...good, idle_memory_mb: 351 }, limits);
  assert.deepEqual(found, ["linux: idle_memory_mb is 351, over the limit of 350"]);
});
