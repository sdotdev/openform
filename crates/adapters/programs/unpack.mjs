// Puts the two programs that npm does not install ready to run into `bin`: Grok
// Build, which its npm packages hold compressed, and Google's Antigravity, from the
// address and with the checksum in the ACP registry (read 27 December 2026). Only
// for the tests. Nothing of either is committed or passed on.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const system = `${process.platform}-${process.arch}`;
const ending = process.platform === "win32" ? ".exe" : "";
const bin = join(here, "bin");
rmSync(bin, { recursive: true, force: true });
mkdirSync(bin);

function program(name, bytes) {
  const file = join(bin, name + ending);
  writeFileSync(file, bytes);
  chmodSync(file, 0o755);
}

const packed = join(here, "node_modules/@xai-official", `grok-${system}`, "bin", `grok${ending}.br`);
program("grok", brotliDecompressSync(readFileSync(packed)));

const { url, sha256 } = JSON.parse(readFileSync(join(here, "antigravity.json"), "utf8"))[system];
const answer = await fetch(url);
if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
const bytes = Buffer.from(await answer.arrayBuffer());
const found = createHash("sha256").update(bytes).digest("hex");
if (found !== sha256) throw new Error(`${url} has the checksum ${found}, not ${sha256}`);
if (url.endsWith(".tar.gz")) {
  const archive = join(bin, "antigravity.tar.gz");
  writeFileSync(archive, bytes);
  execFileSync("tar", ["-xzf", archive, "-C", bin, "antigravity"]);
  rmSync(archive);
} else {
  program("antigravity", bytes);
}
