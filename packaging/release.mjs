// The `latest.json` of a release, and the stages of its rollout.
//
//   node packaging/release.mjs manifest <folder of installers> <version> <stages> <what is new>
//   node packaging/release.mjs rollout <latest.json> <stages>
//
// Stages are "percent time" pairs, such as
// "10 now, 50 2027-01-02T09:00Z, 100 2027-01-05T09:00Z". Times name their zone.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function stages(text, now = new Date()) {
  return text.split(",").map((part) => {
    const [percent, time, extra] = part.trim().split(/\s+/);
    const zoned = time === "now" || /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/.test(time ?? "");
    const at = time === "now" ? now : new Date(time ?? "");
    if (extra || !/^(100|\d\d?)$/.test(percent) || !zoned || Number.isNaN(at.getTime())) {
      throw new Error(`"${part.trim()}" is not "percent time", such as "10 2027-01-02T09:00Z" or "100 now".`);
    }
    return { at: at.toISOString(), percent: Number(percent) };
  });
}

// How each system's updater file ends, and the names it is looked up under.
const PLATFORMS = [
  ["-windows-x64-setup.exe", "windows-x86_64"],
  ["-macos-apple-silicon.app.tar.gz", "darwin-aarch64"],
  ["-macos-intel.app.tar.gz", "darwin-x86_64"],
  ["-linux-x64.AppImage", "linux-x86_64"],
];

export function manifest(folder, version, rollout, base, notes) {
  const files = readdirSync(folder);
  const platforms = {};
  for (const [end, platform] of PLATFORMS) {
    const file = files.find((name) => name.endsWith(end));
    if (!file) throw new Error(`No installer ending ${end}.`);
    const signature = readFileSync(join(folder, `${file}.sig`), "utf8");
    platforms[platform] = { url: `${base}/${file}`, signature };
  }
  return { version, notes, rollout, platforms };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [what, ...rest] = process.argv.slice(2);
  if (what === "manifest") {
    const [folder, version, text, notes] = rest;
    const base = `https://github.com/${process.env.GITHUB_REPOSITORY}/releases/download/v${version}`;
    const made = manifest(folder, version, stages(text), base, notes);
    writeFileSync(join(folder, "latest.json"), JSON.stringify(made, null, 2));
  } else if (what === "rollout") {
    const [file, text] = rest;
    const kept = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...kept, rollout: stages(text) }, null, 2));
  } else {
    throw new Error("Say manifest or rollout.");
  }
}
