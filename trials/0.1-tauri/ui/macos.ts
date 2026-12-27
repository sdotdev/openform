import { invoke } from "@tauri-apps/api/core";
import type { BenchConfig, Host } from "./host";
import type { ArmView } from "./scene";

interface Second {
  /** Seconds since the test began. */
  t: number;
  fps: number;
  /** Ticks a second of a 16 ms timer in the page, then in a worker, then a worker's frames. */
  timer: number;
  workerTimer: number;
  workerFrames: number;
}

/** Draws without a break and notes the rates every second, using frame time only. */
export function watch(arm: ArmView) {
  const seconds: Second[] = [];
  const began = performance.now();
  let [from, frames, ticks] = [began, 0, 0];
  let worker = { timers: 0, frames: 0 };
  let wake: (() => void) | undefined;
  new Worker(new URL("./ticker.ts", import.meta.url), { type: "module" }).onmessage = (e) => (worker = e.data);
  setInterval(() => ticks++, 16);
  const round = (n: number) => Math.round(n * 10) / 10;
  const step = (t: number) => {
    for (let j = 0; j < 3; j++) arm.joints[j] = 90 + 45 * Math.sin((t / 1000) * (0.6 + 0.25 * j) + j);
    arm.render();
    frames++;
    const now = performance.now();
    if (now - from >= 1000) {
      const per = 1000 / (now - from);
      seconds.push({
        t: round((now - began) / 1000), fps: round(frames * per), timer: round(ticks * per),
        workerTimer: round(worker.timers), workerFrames: round(worker.frames),
      });
      [from, frames, ticks] = [now, 0, 0];
      wake?.();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return {
    seconds,
    /** Resolves on the next whole second. Timers in the page may be slowed, frames are not stopped. */
    next: () => new Promise<Second>((r) => (wake = () => r(seconds.at(-1)!))),
  };
}

/** A one-pixel HTML element in the corner, in a barely different colour each time. No native code. */
let dot: HTMLElement | undefined;
let odd = false;
function pageDot() {
  if (!dot) {
    dot = document.body.appendChild(document.createElement("div"));
    dot.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:1px";
  }
  odd = !odd;
  dot.style.background = odd ? "#111316" : "#121417";
}

/** Tells macOS the window is still changing. Needed only while something on screen moves. */
export async function keepDrawing(keep: { how: string; everyMs: number }) {
  if (keep.how !== "page dot") return invoke("keep_drawing", { on: true, ...keep });
  pageDot();
  setInterval(pageDot, keep.everyMs);
}

const slow = (s: Second | undefined) => s !== undefined && s.fps < 40;
const recent = (list: Second[], n: number, test: (s: Second) => boolean) => list.length >= n && list.slice(-n).every(test);

/** Things that might bring back full speed, tried one at a time each time it drops. */
const TRIES = [
  "nothing", "mouse move", "mouse click", "activity", "page dot", "shadow", "title", "layer", "alpha", "private setting",
];

export async function runMac(arm: ArmView, host: Host, config: BenchConfig) {
  const events = { mousemove: 0, mousedown: 0 };
  for (const name of ["mousemove", "mousedown"] as const) addEventListener(name, () => events[name]++);
  const rates = watch(arm);
  const states: unknown[] = [];
  const tries: Record<string, unknown>[] = [];
  const page = {
    shell: config.shellVersion, webview: config.webviewVersion, visibility: document.visibilityState,
    keep: config.keep, tries, states, seconds: rates.seconds,
  };
  const note = async (why: string) => {
    states.push({ t: rates.seconds.at(-1)?.t ?? 0, why, ...(await invoke<object>("mac_state")) });
    await host.save?.(page);
  };
  await note("start");

  if (config.scenario === "hold") {
    if (config.keep) await keepDrawing(config.keep);
    for (let i = 1; i <= 300; i++) {
      await rates.next();
      if (i % 20 === 0) await note("every 20 s");
    }
    await host.finish(page);
    return;
  }

  /** Waits for three slow seconds in a row. Returns when it began, or null if it never came. */
  const drop = async (limit: number) => {
    for (let i = 0; i < limit; i++) {
      const s = await rates.next();
      if (i % 15 === 14) await note("waiting");
      if (recent(rates.seconds, 3, slow)) return rates.seconds.at(-3)?.t ?? s.t;
    }
    return null;
  };

  const first = await drop(180);
  tries.push({ how: "first drop", at: first });
  await note("first drop");
  for (const how of first === null ? [] : TRIES) {
    const before = { ...events };
    if (how === "page dot") pageDot();
    else if (how !== "nothing") await invoke("mac_try", { how, odd: true });
    const at = rates.seconds.at(-1)!.t;
    const after: number[] = [];
    for (let i = 0; i < 6; i++) after.push((await rates.next()).fps);
    const recovered = after.slice(1).some((fps) => fps >= 50);
    const outcome: Record<string, unknown> = {
      how, at, recovered, after,
      heardByPage: events.mousemove - before.mousemove + events.mousedown - before.mousedown,
    };
    tries.push(outcome);
    await note(`after ${how}`);
    if (recovered) {
      const again = await drop(120);
      outcome.secondsUntilNextDrop = again === null ? "none in 120" : Math.round(again - at);
      if (again === null) break; // it held, so nothing more can be tried in this launch
    }
  }
  await host.finish(page);
}
