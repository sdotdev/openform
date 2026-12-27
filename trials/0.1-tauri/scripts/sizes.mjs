// Writes the size of each installer and, given a folder or file, of what it installed.
// node scripts/sizes.mjs <out.json> <installers folder> <installed path>...
import { lstatSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const [out, bundles, ...installed] = process.argv.slice(2);
const MIB = 1024 * 1024;
const kinds = /\.(exe|msi|dmg|deb|rpm|AppImage)$/;

function walk(path, visit) {
  const s = lstatSync(path);
  if (s.isDirectory()) for (const name of readdirSync(path)) walk(join(path, name), visit);
  else visit(path, s.size);
}

const result = { installersMiB: {}, installedMiB: 0 };
walk(bundles, (path, size) => {
  // The AppImage bundler leaves its own tools beside its output.
  if (relative(bundles, path).includes("tools")) return;
  if (kinds.test(path)) result.installersMiB[relative(bundles, path).replaceAll("\\", "/")] = +(size / MIB).toFixed(2);
});
let total = 0;
for (const path of installed) walk(path, (_p, size) => (total += size));
result.installedMiB = +(total / MIB).toFixed(2);
if (total === 0 || Object.keys(result.installersMiB).length === 0) throw new Error("nothing was measured");

writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
const rows = Object.entries(result.installersMiB).map(([k, v]) => `| ${k} | ${v} MiB |`);
console.log(["\n| File | Size |", "| --- | --- |", ...rows, `| Installed | ${result.installedMiB} MiB |`, ""].join("\n"));
