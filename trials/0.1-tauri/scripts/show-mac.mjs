// Prints what the macOS tests found: node scripts/show-mac.mjs results/<file>.json ...
import { readFileSync } from "node:fs";
for (const file of process.argv.slice(2)) {
  const all = JSON.parse(readFileSync(file, "utf8"));
  for (const name of ["probe", "hold", "idle"]) {
    const { page, usage, error } = all[name] ?? {};
    if (!page && !error) continue;
    console.log(`\n### ${all.label}: ${name}${error ? `, ERROR ${error}` : ""}`);
    if (name === "idle") console.log(`processor ${usage.cpuPercentOfOneCore?.toFixed(2)}% of one core, memory ${usage.memoryMedianMiB?.toFixed(0)} MiB`);
    for (const t of page?.tries ?? []) console.log(JSON.stringify(t));
    if (!page?.seconds) continue;
    console.log("ten-second averages: fps / page timer / worker timer / worker frames");
    const mean = (list, key) => (list.reduce((a, s) => a + s[key], 0) / list.length).toFixed(0);
    for (let i = 0; i < page.seconds.length; i += 10) {
      const ten = page.seconds.slice(i, i + 10);
      console.log(`${ten[0].t}s: ${["fps", "timer", "workerTimer", "workerFrames"].map((k) => mean(ten, k)).join(" / ")}`);
    }
    for (const s of page.states) console.log(JSON.stringify(s));
  }
}
