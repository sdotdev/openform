// Builds the simulated ESP32-S3 into dist/: the chip as WebAssembly, and its start-up code.
//   node packages/twin/esp32-s3/build.mjs
// It needs git, tar and Rust from rustup. It does nothing when nothing changed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const cache = fileURLToPath(new URL("../../../.cache/", import.meta.url));
const EMULATOR = "https://github.com/mikroverk/esp32sim";
const COMMIT = "a12062b031fdf43a52cfc05e55754c056f69a3b6";
const ROMS =
  "https://dl.espressif.com/github_assets/espressif/esp-rom-elfs/releases/download/20260528/esp-rom-elfs-20260528.tar.gz";
const ROMS_SHA256 = "caa463d3cbef2430a5a35847c1d9f2f152403b17a802050927ff60c8da54fe46";
const ROM = "esp32s3_rev0_rom.elf";

const run = (program, args, options = {}) => execFileSync(program, args, { stdio: "inherit", ...options });
const sha256 = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash("sha256")).digest("hex");

const sources = ["build.mjs", "Cargo.toml", "Cargo.lock", "build.rs", "emulator.patch", "usb_otg.rs", "src/lib.rs"];
const made = sha256(...sources.map((name) => (existsSync(join(here, name)) ? readFileSync(join(here, name)) : "")));
const stamp = join(here, "dist/made-from");
if (existsSync(stamp) && readFileSync(stamp, "utf8") === made) process.exit();

mkdirSync(join(here, "dist"), { recursive: true });
mkdirSync(cache, { recursive: true });

const source = join(cache, "esp32sim");
if (!existsSync(join(source, ".git"))) run("git", ["init", "-q", source]);
const git = (...args) => run("git", ["-C", source, "-c", "core.autocrlf=false", ...args]);
git("fetch", "-q", "--depth", "1", EMULATOR, COMMIT);
git("checkout", "-q", "--force", COMMIT);
git("apply", join(here, "emulator.patch"));
writeFileSync(join(source, "esp32s3/src/usb_otg.rs"), readFileSync(join(here, "usb_otg.rs")));

if (!existsSync(join(cache, ROM))) {
  const answer = await fetch(ROMS);
  if (!answer.ok) throw new Error(`The start-up code of the ESP32-S3 could not be fetched: ${answer.status}`);
  const file = Buffer.from(await answer.arrayBuffer());
  if (sha256(file) !== ROMS_SHA256)
    throw new Error("The start-up code of the ESP32-S3 is not the file that is pinned.");
  const packed = join(cache, "roms.tar.gz");
  writeFileSync(packed, file);
  run("tar", ["-xzf", "roms.tar.gz", ROM], { cwd: cache });
  rmSync(packed);
}

run("rustup", ["toolchain", "install"], { cwd: here });
run("rustup", ["target", "add", "wasm32-unknown-unknown"], { cwd: here });
run("cargo", ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown"], { cwd: here });
const built = join(here, "target/wasm32-unknown-unknown/release/openform_esp32_s3.wasm");
writeFileSync(join(here, "dist/esp32-s3.wasm"), readFileSync(built));
writeFileSync(join(here, "dist/rom.elf"), readFileSync(join(cache, ROM)));
// The app shows these. packaging/notices.mjs reads them.
for (const [from, to] of [
  ["LICENSE", "emulator.txt"],
  ["esp-periph/LICENSE-ADC", "apache.txt"],
])
  writeFileSync(join(here, "dist", to), readFileSync(join(source, from)));
writeFileSync(`${stamp}.new`, made);
renameSync(`${stamp}.new`, stamp);
