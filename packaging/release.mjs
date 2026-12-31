// Gathers what a release holds: the installers, and `latest.json`, which the app
// reads to find a newer version (apps/desktop/src-tauri/src/desktop.rs).
//
//     node packaging/release.mjs <folder of bundles> <out folder> <version> <download base>
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

/** For each build, the name the updater knows it by and the end of the file it downloads. */
const UPDATES = {
  "windows-x64": ["windows-x86_64", "-setup.exe"],
  "linux-x64": ["linux-x86_64", ".AppImage"],
  "macos-apple-silicon": ["darwin-aarch64", ".app.tar.gz"],
  "macos-intel": ["darwin-x86_64", ".app.tar.gz"],
};

/** `from` holds one folder for each build, as `bundle/` is laid out. */
export function release(from, out, version, base) {
  mkdirSync(out, { recursive: true });
  const platforms = {};
  for (const [build, [platform, end]] of Object.entries(UPDATES)) {
    const files = readdirSync(join(from, build), { recursive: true, withFileTypes: true })
      .filter((one) => one.isFile())
      .map((one) => join(one.parentPath, one.name));
    const update = files.find((file) => file.endsWith(end) && existsSync(`${file}.sig`));
    if (!update) throw new Error(`${build} has no signed ${end}`);
    for (const file of files.filter((f) => /(\.exe|\.dmg|\.deb|\.AppImage|\.app\.tar\.gz)$/.test(f))) {
      // Both Macs' updates have one name, and a release needs them apart.
      const name = file.endsWith(".app.tar.gz") ? `openform-${version}-${build}.app.tar.gz` : basename(file);
      copyFileSync(file, join(out, name));
      if (file === update) {
        platforms[platform] = { url: `${base}/${name}`, signature: readFileSync(`${file}.sig`, "utf8").trim() };
      }
    }
  }
  writeFileSync(join(out, "latest.json"), JSON.stringify({ version, platforms }, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) release(...process.argv.slice(2));
