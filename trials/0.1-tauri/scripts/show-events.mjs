// Prints every event run in a results file: node scripts/show-events.mjs results/tauri-Linux.json
import { readFileSync } from "node:fs";

const r = JSON.parse(readFileSync(process.argv[2], "utf8"));
for (const name of ["events-batched", "events-channel", "events-emit"]) {
  const t = r[name]?.page?.events;
  if (!t) continue;
  console.log(`\n${t.transport}`);
  const rows = [...t.runs.map((x) => [x.durationMs > 3000 ? "long" : "short", x]), ...t.whileDrawing.map((x) => ["drawing", x])];
  console.table(rows.filter(([, x]) => x).map(([kind, x]) => ({
    kind, rate: x.ratePerS, actual: x.actualRate, ok: x.steady, median: x.delayMedianMs, p95: x.delayP95Ms, max: x.delayMaxMs,
    lost: x.lost, waiting: x.stillArriving, shuffled: x.reordered, clockErr: x.clockErrorMs, trip: x.commandRoundTripMs, overslept: x.senderOversleptMeanMs, fps: x.frames?.fps, why: x.reasons.join(", "),
  })));
}
