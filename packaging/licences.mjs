// Every dependency's licence, Rust and JavaScript, on every system. Fails on any
// that is not approved below.
//
//   node packaging/licences.mjs [report.json]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");

/** Permissive licences, and MPL-2.0, which asks only that its own files stay open. */
export const approved = new Set([
  "0BSD",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BlueOak-1.0.0",
  "BSL-1.0",
  "CC0-1.0",
  "CDLA-Permissive-2.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
  // The licence of libbzip2, much like BSD. The engines folder unpacks Arduino's
  // .tar.bz2 archives with its Rust port, libbz2-rs-sys.
  "bzip2-1.0.6",
]);

/**
 * Whether an SPDX expression can be met with approved licences: one side of an
 * OR, both sides of an AND. Old Cargo manifests write OR as a slash. Anything
 * that cannot be read is not approved.
 */
export function allowed(expression) {
  const tokens =
    String(expression ?? "")
      .replaceAll("/", " OR ")
      .match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  const either = () => {
    let ok = both();
    while (tokens[at] === "OR") {
      at += 1;
      ok = both() || ok;
    }
    return ok;
  };
  const both = () => {
    let ok = one();
    while (tokens[at] === "AND") {
      at += 1;
      ok = one() && ok;
    }
    return ok;
  };
  const one = () => {
    const token = tokens[at++];
    if (token === "(") {
      const ok = either();
      if (tokens[at++] !== ")") throw new Error("unbalanced");
      return ok;
    }
    if (token === undefined || ["OR", "AND", "WITH", ")"].includes(token)) throw new Error("unreadable");
    if (tokens[at] !== "WITH") return approved.has(token);
    at += 2;
    return approved.has(`${token} WITH ${tokens[at - 1]}`);
  };
  try {
    const ok = either();
    return ok && at === tokens.length;
  } catch {
    return false;
  }
}

const testOnly = JSON.parse(readFileSync(join(import.meta.dirname, "test-only-licences.json"), "utf8")).packages;

/**
 * Shipped packages approved one by one, each with the only licence it may have.
 * The CAD engine is Open CASCADE, built as a separate WebAssembly file that a
 * user can replace. A release has to carry its licence text and say where its
 * source is, which is still to do and is the owner's to publish.
 */
const shipped = { "replicad-opencascadejs": "LGPL-2.1-only" };

/**
 * Also approved: a font under the Open Font License, which lets an app carry it,
 * and the named test tools, which are never shipped (contents.py checks that).
 */
export function approvedFor({ from, name, licence }) {
  if (from === "npm" && Object.hasOwn(shipped, name)) return shipped[name] === licence;
  if (from === "npm" && Object.hasOwn(testOnly, name)) return true;
  return allowed(licence) || (licence === "OFL-1.1" && from === "npm" && name.startsWith("@fontsource"));
}

function run(program, args) {
  // pnpm is a script on Windows, which needs a shell to start.
  const options = { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28, shell: process.platform === "win32" };
  return JSON.parse(execFileSync(program, args, options));
}

function dependencies() {
  const cargo = run("cargo", ["metadata", "--format-version", "1", "--all-features", "--locked"]);
  const ours = new Set(cargo.workspace_members);
  const rust = cargo.packages
    .filter((p) => !ours.has(p.id))
    .map((p) => ({ from: "cargo", name: p.name, version: p.version, licence: p.license, source: p.repository }));
  const js = Object.values(run("pnpm", ["licenses", "list", "--json"]))
    .flat()
    .map((p) => ({
      from: "npm",
      name: p.name,
      version: p.versions.join(", "),
      licence: p.license,
      source: p.homepage,
    }));
  return [...rust, ...js].sort((a, b) => `${a.from} ${a.name}`.localeCompare(`${b.from} ${b.name}`));
}

function main(report) {
  const all = dependencies();
  if (report) writeFileSync(report, `${JSON.stringify(all, null, 2)}\n`);
  const bad = all.filter((d) => !approvedFor(d));
  for (const d of bad) console.error(`NOT APPROVED: ${d.from} ${d.name} ${d.version}: ${d.licence ?? "no licence"}`);
  if (bad.length > 0) process.exit(1);
  console.log(`${all.length} dependencies, every licence approved.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv[2]);
