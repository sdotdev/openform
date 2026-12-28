// Puts the three programs that npm does not install ready to run into `bin`: Grok
// Build, which its npm packages hold compressed, and Google's Antigravity and goose,
// from the address and with the checksum in the ACP registry (read 27 December
// 2026). Only for the tests. Nothing of any of them is committed or passed on.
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

async function fetched(url, sha256) {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  const found = createHash("sha256").update(bytes).digest("hex");
  if (found !== sha256) throw new Error(`${url} has the checksum ${found}, not ${sha256}`);
  return bytes;
}

// On Windows the system's own tar, because Git's cannot read a .zip.
const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";

function unpacked(bytes, name, folder, ...only) {
  mkdirSync(folder, { recursive: true });
  const archive = join(bin, name);
  writeFileSync(archive, bytes);
  execFileSync(tar, ["-xf", archive, "-C", folder, ...only]);
  rmSync(archive);
}

const google = JSON.parse(readFileSync(join(here, "antigravity.json"), "utf8"))[system];
const antigravity = await fetched(google.url, google.sha256);
if (google.url.endsWith(".tar.gz")) {
  unpacked(antigravity, "antigravity.tar.gz", bin, "antigravity");
} else {
  program("antigravity", antigravity);
}

const list = JSON.parse(readFileSync(join(here, "registry-goose.json"), "utf8"));
const os = { win32: "windows" }[process.platform] ?? process.platform;
const cpu = { x64: "x86_64", arm64: "aarch64" }[process.arch];
const goose = list.agents[0].distribution.binary[`${os}-${cpu}`];
unpacked(await fetched(goose.archive, goose.sha256), goose.archive.split("/").at(-1), join(bin, "goose"));
