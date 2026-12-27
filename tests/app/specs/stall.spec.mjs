// The twin in the app's own web view: the same two runs that packages/twin
// checks in Node, around the stall load of an arm that was weighed from its CAD
// shape. The app cannot read firmware yet (package 2.7), so no screen can start
// a run. The page starts the twin's own worker here, as the Run panel would.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { ready } from "../page.mjs";

const { lifts, stalls } = JSON.parse(readFileSync(join(root, "packages/twin/tests/files/stall.json"), "utf8"));

/** The worker's file in the built app. Only the twin's has this sentence. */
function workerFile() {
  const assets = join(root, "apps/desktop/dist/assets");
  const found = readdirSync(assets).filter(
    (name) =>
      name.endsWith(".js") && readFileSync(join(assets, name), "utf8").includes("got a message that it does not know"),
  );
  if (found.length !== 1) throw new Error(`Expected one file with the twin's worker, and found ${found.length}.`);
  return `/assets/${found[0]}`;
}

/** Runs in the page. Keeps what the worker says where the test can read it. */
function begin(url, setup, messages) {
  window.twinTest?.worker.terminate();
  const test = { worker: new Worker(url, { type: "module" }), started: performance.now() };
  window.twinTest = test;
  test.worker.onerror = (event) => {
    test.failed = `The worker stopped: ${event.message}`;
  };
  test.worker.onmessage = ({ data }) => {
    if (data.say === "ready") {
      test.ready_ms = performance.now() - test.started;
      for (const message of messages) test.worker.postMessage(message);
    } else if (data.say === "failed") test.failed = data.message;
    else if (data.say === "frame") {
      test.frame = data.frame;
      if (data.pace.real !== undefined) test.pace = data.pace;
      test.ms = performance.now() - test.started - (test.ready_ms ?? 0);
    }
  };
  test.worker.postMessage({ say: "open", setup });
}

async function run(setup, messages, until) {
  await browser.execute(begin, workerFile(), setup, messages);
  let now;
  await browser.waitUntil(
    async () => {
      now = await browser.execute(() => {
        const { worker, started, ...rest } = window.twinTest;
        return rest;
      });
      if (now.failed) throw new Error(now.failed);
      return now.frame?.seconds >= until - 1e-9;
    },
    { timeout: 50_000, timeoutMsg: `the twin never got to ${until} s` },
  );
  return now;
}

describe("the twin in the app's web view", () => {
  before(ready);
  after(() => browser.execute(() => window.twinTest?.worker.terminate()));

  it("lifts an arm 1% below the calculated stall load", async () => {
    const { frame, ready_ms, ms } = await run(lifts, [{ say: "step", seconds: 6 }], 6);
    console.log(`Opened in ${ready_ms.toFixed(0)} ms. 6 simulated seconds took ${ms.toFixed(0)} ms.`);
    expect(Math.abs(frame.joints.shoulder.position - 135)).toBeLessThan(0.5);
    expect(frame.problems).toEqual([]);
  });

  it("stalls 1% above it, and says why", async () => {
    const { frame } = await run(stalls, [{ say: "step", seconds: 6 }], 6);
    expect(Math.abs(frame.joints.shoulder.position)).toBeLessThan(1e-6);
    expect(frame.problems.map(({ kind, now }) => ({ kind, now }))).toEqual([{ kind: "stalled", now: true }]);
    expect(frame.problems[0].text).toContain("It needs 16.9 N·mm");
    expect(frame.problems[0].text).toContain("the weight of arm, 0.0288 kg");
  });

  it("runs live to its end", async () => {
    const { frame, pace, ms } = await run(lifts, [{ say: "run", speed: 1, until: "its_end" }], 6);
    console.log(`Live, 6 simulated seconds took ${ms.toFixed(0)} ms. ${pace?.text ?? ""}`);
    expect(Math.abs(frame.joints.shoulder.position - 135)).toBeLessThan(0.5);
    // Time never runs ahead of a real clock.
    expect(ms).toBeGreaterThan(5900);
  });
});
