import { host } from "./host";
import { createArm } from "./scene";
import { Ledger } from "./stats";

if (import.meta.env.MODE === "e2e") await import("@wdio/tauri-plugin");

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const config = await host.benchConfig();
if (config) await host.mark("page-running");
if (config?.scenario === "blank") {
  const { runBlankBench } = await import("./bench");
  await runBlankBench(host, config);
}
const arm = await openView();
arm.render();
if (config) void host.mark("scene-drawn");

const toggle = $<HTMLButtonElement>("toggle");
async function openView() {
  try {
    return createArm($<HTMLCanvasElement>("view"));
  } catch (e) {
    // Chromium-based web views refuse 3D when there is no working graphics driver.
    $("status").textContent = "3D is not available on this computer";
    await host.finish({ error: String(e), webview: config?.webviewVersion });
    throw e;
  }
}

let live: { ledger: Ledger; run: number } | null = null;
let run = 1_000_000;

function draw() {
  if (!live) return;
  $("received").textContent = String(live.ledger.received);
  $("faults").textContent = String(live.ledger.reordered + live.ledger.duplicates);
  $("angle").textContent = `${arm.joints[1]!.toFixed(1)}°`;
  arm.render();
  requestAnimationFrame(draw);
}

toggle.addEventListener("click", async () => {
  const stream = host.stream;
  if (!stream) {
    $("status").textContent = "The Rust core is not running";
    return;
  }
  if (live) {
    await stream.stop();
    return;
  }
  const mine = { ledger: new Ledger(), run: ++run };
  live = mine;
  toggle.textContent = "Stop stream";
  $("status").textContent = "Running";
  requestAnimationFrame(draw);
  try {
    const report = await stream.start("channel", { run: mine.run, ratePerS: 1000, durationMs: 600_000, batchMs: 8 }, (events) => {
      for (const e of events) {
        if (e.run !== mine.run) continue;
        mine.ledger.add(e.seq, 0);
        arm.joints[e.joint] = e.angleDeg;
      }
    });
    // The last batch can land just after the sender reports it finished.
    await new Promise((r) => setTimeout(r, 200));
    draw();
    $("faults").textContent = String(mine.ledger.missing(report.sent) + mine.ledger.reordered + mine.ledger.duplicates);
    $("status").textContent = "Stopped";
  } catch (e) {
    $("status").textContent = `Stream failed: ${e}`;
  } finally {
    live = null;
    toggle.textContent = "Start stream";
  }
});

requestAnimationFrame(() =>
  requestAnimationFrame(async () => {
    await host.mark("first-frame");
    if (!config) return;
    if (config.scenario === "probe" || config.scenario === "hold") {
      const { runMac } = await import("./macos");
      await runMac(arm, host, config).catch((e) => host.finish({ error: String(e) }));
      return;
    }
    const { runBench } = await import("./bench");
    await runBench(arm, host, config).catch((e) => host.finish({ error: String(e) }));
  }),
);
