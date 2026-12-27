import { invoke } from "@tauri-apps/api/core";
import type { BenchConfig, Host, Transport } from "./host";
import type { ArmView } from "./scene";
import { frameStats, judge, Ledger, mean, percentile, round } from "./stats";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

/** Draws every frame until told to stop, and records the gaps between them. */
function drawLoop(arm: ArmView, before: (t: number) => void = () => {}) {
  const gaps: number[] = [];
  let last = 0;
  let running = true;
  const step = (t: number) => {
    if (!running) return;
    if (last) gaps.push(t - last);
    last = t;
    before(t);
    arm.render();
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return {
    gaps,
    stop() {
      running = false;
      return frameStats(gaps);
    },
  };
}

const sweep = (arm: ArmView) => (t: number) => {
  for (let j = 0; j < 3; j++) arm.joints[j] = 90 + 45 * Math.sin((t / 1000) * (0.6 + 0.25 * j) + j);
};

type Stream = NonNullable<Host["stream"]>;

/**
 * Finds the offset between the core's clock and the page's. The quickest of
 * many round trips bounds the error to half its duration.
 */
async function syncClocks(stream: Stream) {
  const trips: number[] = [];
  let best = { trip: Infinity, offsetMs: 0 };
  for (let i = 0; i < 80; i++) {
    const a = performance.now();
    const core = await stream.nowNs();
    const b = performance.now();
    trips.push(b - a);
    if (b - a < best.trip) best = { trip: b - a, offsetMs: (a + b) / 2 - core / 1e6 };
  }
  return { ...best, medianTripMs: percentile(trips, 0.5) };
}

let runId = 0;

async function measureRate(
  arm: ArmView,
  stream: Stream,
  how: { transport: Transport; batchMs: number },
  ratePerS: number,
  durationMs: number,
  drawing = false,
) {
  const clock = await syncClocks(stream);
  const run = ++runId;
  const ledger = new Ledger();
  const loop = drawing ? drawLoop(arm) : null;
  const reply = stream.start(how.transport, { run, ratePerS, durationMs, batchMs: how.batchMs }, (events) => {
    const now = performance.now();
    for (const e of events) {
      if (e.run !== run) continue;
      ledger.add(e.seq, now - (e.sentNs / 1e6 + clock.offsetMs));
      arm.joints[e.joint] = e.angleDeg;
    }
  });
  // If the shell drops the reply under load, say so instead of waiting forever.
  const patience = durationMs + 45_000;
  const report = await Promise.race([reply, sleep(patience).then(() => null)]);
  if (!report) {
    return {
      ratePerS, durationMs, steady: false, reasons: [`no reply from the core within ${patience / 1000} s`],
      sent: null, received: ledger.received, highestSeq: ledger.highest,
      delayMedianMs: round(percentile(ledger.delays, 0.5)), delayP95Ms: round(percentile(ledger.delays, 0.95)),
      frames: loop?.stop() ?? null,
    };
  }
  // Late events are slow, not lost, so wait while they keep coming.
  let quiet = 0;
  const cutoff = performance.now() + 20_000;
  while (ledger.received < report.sent && quiet < 2000 && performance.now() < cutoff) {
    const had = ledger.received;
    await sleep(100);
    quiet = ledger.received === had ? quiet + 100 : 0;
  }
  const frames = loop?.stop() ?? null;
  const after = await syncClocks(stream);
  const missing = ledger.missing(report.sent);
  const verdict = judge({
    targetRate: ratePerS, sent: report.sent, elapsedMs: report.elapsedMs, missing,
    reordered: ledger.reordered, duplicates: ledger.duplicates, delays: ledger.delays,
  });
  return {
    ratePerS,
    durationMs,
    actualRate: verdict.actualRate,
    steady: verdict.steady,
    reasons: verdict.reasons,
    sent: report.sent,
    messages: report.messages,
    senderOversleptMeanMs: round(report.meanOversleptMs),
    senderOversleptMaxMs: round(report.maxOversleptMs),
    received: ledger.received,
    lost: missing,
    /** True when events were still arriving at the cutoff, so "lost" means "not yet arrived". */
    stillArriving: missing > 0 && quiet < 2000,
    reordered: ledger.reordered,
    duplicates: ledger.duplicates,
    delayMedianMs: round(percentile(ledger.delays, 0.5)),
    delayP95Ms: round(percentile(ledger.delays, 0.95)),
    delayMaxMs: round(percentile(ledger.delays, 1)),
    clockErrorMs: round(Math.max(clock.trip, after.trip) / 2 + Math.abs(after.offsetMs - clock.offsetMs)),
    commandRoundTripMs: round(clock.medianTripMs),
    frames,
  };
}

const transports: Record<string, { name: string; transport: Transport; batchMs: number }> = {
  "events-batched": { name: "channel, 8 ms batches", transport: "channel", batchMs: 8 },
  "events-channel": { name: "channel, one each", transport: "channel", batchMs: 0 },
  "events-emit": { name: "Tauri event, one each", transport: "event", batchMs: 0 },
};

/** Each transport gets its own launch, so one cannot slow down the next. */
async function events(
  arm: ArmView,
  stream: Stream,
  how: { name: string; transport: Transport; batchMs: number },
  quick: boolean,
  save: (soFar: unknown) => Promise<void> | undefined,
) {
  type Result = Awaited<ReturnType<typeof measureRate>>;
  const out = { transport: how.name, steady: null as Result | null, whileDrawing: [] as Result[], runs: [] as Result[] };
  const measure = async (rate: number, ms: number, drawing = false) => {
    const r = await measureRate(arm, stream, how, rate, ms, drawing);
    (drawing ? out.whileDrawing : out.runs).push(r);
    await save(out);
    return r;
  };

  const passed: number[] = [];
  for (const rate of [250, 1000, 2500, 5000, 10_000, 20_000, 40_000, 80_000]) {
    if (!(await measure(rate, quick ? 1500 : 3000)).steady) break;
    passed.push(rate);
  }
  // A short run can hide a slow build-up, so the winner must also hold for longer.
  while (!out.steady && passed.length > 0) {
    const long = await measure(passed.pop()!, quick ? 3000 : 12_000);
    if (long.steady) out.steady = long;
  }
  // Then the same stream while the scene redraws every frame, which shares the
  // page's one thread. The lower rate is close to what a twin would send.
  for (const rate of new Set([1000, out.steady?.ratePerS ?? 1000])) await measure(rate, quick ? 2000 : 6000, true);
  return out;
}

/** The shell and web view alone, to show how much of the memory is 3D. */
export async function runBlankBench(host: Host, config: BenchConfig) {
  await restAndMeasure(host, config.quick);
  await host.finish({ shell: config.shellVersion, webview: config.webviewVersion });
}

/** Nothing moves, as when a user is reading. */
async function restAndMeasure(host: Host, quick: boolean) {
  await sleep(quick ? 3000 : 10_000);
  await host.mark("measure-begin");
  await sleep(quick ? 4000 : 15_000);
  await host.mark("measure-end");
  // Stay open until the last sample has been taken.
  await sleep(1000);
}

export async function runBench(arm: ArmView, host: Host, config: BenchConfig) {
  const { scenario, quick } = config;
  const page: Record<string, unknown> = {
    shell: config.shellVersion,
    webview: config.webviewVersion,
    userAgent: navigator.userAgent,
    renderer: arm.renderer,
    scene: arm.info,
    visibility: document.visibilityState,
  };

  if (scenario === "idle") {
    if (config.keep) await invoke("keep_drawing", { on: true, ...config.keep });
    await restAndMeasure(host, quick);
  }

  if (scenario === "active") {
    const live = host.stream;
    const seconds = quick ? 4 : 15;
    // Let shaders compile and memory settle first.
    const warm = drawLoop(arm, sweep(arm));
    await sleep(2000);
    warm.stop();
    await host.mark("measure-begin");
    if (live) {
      // The arm is driven by the core, as the real twin will be.
      void live.start("channel", { run: ++runId, ratePerS: 1000, durationMs: seconds * 1000 + 2000, batchMs: 8 }, (list) => {
        for (const e of list) arm.joints[e.joint] = e.angleDeg;
      });
    }
    const loop = drawLoop(arm, live ? undefined : sweep(arm));
    await sleep(seconds * 1000);
    page.frames = loop.stop();
    page.drivenBy = live ? "1000 events a second from Rust" : "the page";
    await live?.stop();
    await host.mark("measure-end");
    await sleep(1000);

    // Screen refresh hides spare capacity, so also time frames back to back.
    const costs: number[] = [];
    const until = performance.now() + (quick ? 2000 : 5000);
    while (costs.length < 300 && performance.now() < until) {
      const a = performance.now();
      arm.renderAndWait();
      costs.push(performance.now() - a);
      if (costs.length % 20 === 0) await nextFrame();
    }
    page.finishedFrame = { frames: costs.length, meanMs: round(mean(costs)), p95Ms: round(percentile(costs, 0.95)) };
  }

  if (scenario === "sustained") {
    // Some systems slow a page down once nobody has touched it for a while.
    const buckets: ReturnType<typeof frameStats>[] = [];
    const loop = drawLoop(arm, sweep(arm));
    let from = 0;
    for (let i = 0; i < (quick ? 4 : 12); i++) {
      await sleep(10_000);
      buckets.push(frameStats(loop.gaps.slice(from)));
      from = loop.gaps.length;
      await host.save?.({ ...page, tenSecondBuckets: buckets });
    }
    loop.stop();
    page.tenSecondBuckets = buckets;
  }

  const how = transports[scenario];
  if (how && host.stream) {
    page.events = await events(arm, host.stream, how, quick, (soFar) => host.save?.({ ...page, events: soFar }));
  }

  await host.finish(page);
}
