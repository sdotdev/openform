import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { covering, pathspecs } from "./unchanged.mjs";

const workflow = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");

test("reads a workflow's own paths", () => {
  assert.ok(pathspecs(workflow("installers.yml")).includes(":(glob)packaging/**"));
  assert.ok(pathspecs(workflow("installers.yml")).includes(":(exclude,glob)packaging/affected.mjs"));
  assert.ok(pathspecs(workflow("agent-programs.yml")).includes(":(glob)crates/adapters/**"));
});

test("only a run that did the long jobs and has not failed covers a push", async () => {
  const run = (conclusion, job, status = "completed") => ({ conclusion, status, job });
  const jobsOf = async ({ job }) => [{ name: "needed", conclusion: "success" }, job];
  const skipped = run("success", { name: "programs", conclusion: "skipped" });
  const passed = run("success", { name: "programs (a)", conclusion: "success" });
  const going = run(null, { name: "programs (a)", conclusion: null }, "in_progress");
  const failed = run("failure", { name: "programs (a)", conclusion: "failure" });
  assert.equal(await covering([skipped, passed], jobsOf), passed);
  assert.equal(await covering([going], jobsOf), going);
  assert.equal(await covering([skipped, failed, passed], jobsOf), null);
  assert.equal(await covering([skipped], jobsOf), null);
});
