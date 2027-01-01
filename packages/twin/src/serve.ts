// Runs a twin behind messages: at a chosen speed, in small pieces, with honest reports of how fast it really goes.

import type { InstanceId } from "@openform/contracts";
import { loadContact } from "./contact.ts";
import { type ChipFiles, type EspModel, isEspModel, loadEsp32 } from "./esp32-s3.ts";
import { findFixes, lookAtSize, type Search, search, trySize } from "./fixes.ts";
import { loadSandbox } from "./parts/made.ts";
import { loadPico } from "./pico.ts";
import { tryChange } from "./proposed.ts";
import { type Setup, Twin } from "./twin.ts";
import type { FromTwin, Pace, ToTwin } from "./wire.ts";

/** Real milliseconds of work before other messages get a turn. */
const WORK_MS = 8;
const FRAME_MS = 16;
/** The worker answers nothing during a step, so it must be short. */
const LONGEST_STEP = 10;
const LEFT_OUT = new Uint8ClampedArray(0);
/** Below this share of what was asked for, it counts as behind. */
const KEEPS_UP = 0.97;

export interface Host {
  now(): number;
  /** Calls back soon, after messages that are waiting. */
  soon(work: () => void): void;
  /** Calls back after about this many milliseconds. */
  later(work: () => void, ms: number): void;
  send(message: FromTwin): void;
  /** The files of a simulated ESP32. Asked for once, by the first design that has one. */
  esp32(model: EspModel): Promise<ChipFiles>;
  /** The start-up code of a simulated Pico. Asked for once, by the first design that has one. */
  pico(): Promise<Uint8Array>;
}

const NOT_FOR_US = "The twin got a message that it does not know.";

const number = (n: number) => String(Number(n.toPrecision(2)));

export function serve(host: Host): (message: ToTwin) => void {
  let setup: Setup | undefined;
  let twin: Twin | undefined;
  let running = false;
  let until: "its_end" | "stopped" = "its_end";
  let asked = 1;
  /** Where the simulated and the real clock agreed last. */
  let from = { real: 0, simulated: 0 };
  let marks: { real: number; simulated: number }[] = [];
  let sent = Number.NEGATIVE_INFINITY;
  let waiting = false;
  /** The picture of each colour screen that the page has. */
  const pictures = new Map<InstanceId, Uint8ClampedArray>();
  /** Kept for the next question about the same two pieces, because it takes a whole run. */
  let searched: Search | undefined;

  const pace = (): Pace => {
    const [first] = marks;
    const last = marks.at(-1);
    const real =
      first && last && last.real - first.real >= 200
        ? ((last.simulated - first.simulated) * 1000) / (last.real - first.real)
        : undefined;
    const behind = running && real !== undefined && real < asked * KEEPS_UP;
    let text = "Paused.";
    if (running && real === undefined) text = "Running.";
    else if (running && real !== undefined) {
      text = behind
        ? `Runs at ${number(real)} of real time, because this computer cannot run it faster.`
        : asked === 1
          ? "Runs in real time."
          : `Runs at ${number(asked)} of real time, as you asked.`;
    }
    return { running, asked, ...(real !== undefined && running && { real }), behind, text };
  };
  const show = () => {
    if (!twin) return;
    sent = host.now();
    const frame = twin.frame();
    // Such a picture is 230,400 bytes, and a part gives the same array again until something changes in it.
    const same: InstanceId[] = [];
    for (const [id, reading] of Object.entries(frame.readings)) {
      if (reading.kind !== "colours") continue;
      if (pictures.get(id) === reading.rgba) {
        same.push(id);
        frame.readings[id] = { ...reading, rgba: LEFT_OUT };
      } else pictures.set(id, reading.rgba);
    }
    host.send({ say: "frame", frame, pace: pace(), ...(same.length > 0 && { same }) });
  };
  const restart = () => {
    from = { real: host.now(), simulated: twin?.seconds ?? 0 };
    marks = [from];
  };
  const stop = () => {
    running = false;
    marks = [];
  };
  const fail = (error: unknown, answer?: number) => {
    const message = error instanceof Error ? error.message : String(error);
    host.send({ say: "failed", message, ...(answer !== undefined && { answer }) });
  };

  const searchFor = (setup: Setup, pieces: [InstanceId, InstanceId]) => {
    if (searched?.setup !== setup || searched.pieces.join(" ") !== pieces.join(" ")) searched = search(setup, pieces);
    return searched;
  };

  const work = () => {
    waiting = false;
    if (!running || !twin || !setup) return;
    try {
      const end = until === "its_end" ? setup.simulation.seconds : Number.POSITIVE_INFINITY;
      const start = host.now();
      const goal = Math.min(end, from.simulated + ((start - from.real) / 1000) * asked);
      while (twin.seconds < goal && host.now() - start < WORK_MS) {
        twin.runTo(Math.min(goal, twin.seconds + 0.001));
      }
      const real = host.now();
      // Time that is lost stays lost. Racing to catch up would show the product moving too fast.
      if (goal - twin.seconds > 0.05 * asked) from = { real, simulated: twin.seconds };
      marks.push({ real, simulated: twin.seconds });
      while (marks.length > 2 && real - (marks[1]?.real ?? real) > 1000) marks.shift();
      if (twin.seconds >= end) {
        stop();
        show();
        return;
      }
      if (real - sent >= FRAME_MS) show();
      schedule(twin.seconds < goal);
    } catch (error) {
      stop();
      fail(error);
    }
  };
  const schedule = (hurry: boolean) => {
    if (waiting) return;
    waiting = true;
    if (hurry) host.soon(work);
    else host.later(work, 4);
  };

  const obey = async (message: ToTwin) => {
    if (typeof message?.say !== "string") throw new Error(NOT_FOR_US);
    if (message.say === "ping") return host.send({ say: "pong" });
    if (message.say === "open") {
      stop();
      setup = message.setup;
      searched = undefined;
      twin?.close();
      twin = undefined;
      await loadContact();
      if (setup.project.parts.some((part) => part.behaviour)) await loadSandbox();
      for (const { twin_model: model } of setup.project.parts) {
        if (isEspModel(model)) await loadEsp32(model, () => host.esp32(model));
        if (model === "pico") await loadPico(() => host.pico());
      }
      twin = new Twin(setup);
      host.send({ say: "ready" });
      show();
      return;
    }
    if (!twin || !setup) throw new Error("Open a run first.");
    switch (message.say) {
      case "run":
        asked = positive(message.speed);
        until = message.until;
        running = true;
        restart();
        schedule(true);
        break;
      case "pause":
        stop();
        show();
        break;
      case "speed":
        asked = positive(message.speed);
        if (running) restart();
        break;
      case "step":
        if (positive(message.seconds) > LONGEST_STEP) {
          throw new Error(`A step is ${LONGEST_STEP} simulated seconds at most. Use run to go further.`);
        }
        stop();
        twin.runTo(twin.seconds + message.seconds);
        show();
        break;
      case "give":
        twin.give(message.input);
        if (!running) show();
        break;
      case "reset":
        stop();
        twin.close();
        twin = new Twin(setup);
        show();
        break;
      case "save":
        host.send({ say: "saved", simulation: twin.save(message.id, message.name), answer: message.answer });
        break;
      case "fix": {
        stop();
        const { pieces, today, answer } = message;
        const tell = (text: string) => host.send({ say: "trying", text, answer });
        tell("Looking at how the two move past each other.");
        const fixes = findFixes(searchFor(setup, pieces), today, tell);
        host.send({ say: "fixes", fixes, answer });
        break;
      }
      case "size": {
        stop();
        const { pieces, resized, in_a_run, answer } = message;
        const from = searchFor(setup, pieces);
        if (in_a_run) host.send({ say: "tried", fix: trySize(from, resized), answer });
        else host.send({ say: "fits", fit: lookAtSize(from, resized), answer });
        break;
      }
      case "change": {
        stop();
        const { pieces, change, resized, answer } = message;
        host.send({ say: "tried", fix: tryChange(searchFor(setup, pieces), change, resized), answer });
        break;
      }
      default:
        throw new Error(NOT_FOR_US);
    }
  };
  // One at a time, in order, because opening waits for Rapier to load.
  let queue = Promise.resolve();
  return (message) => {
    queue = queue
      .then(() => obey(message))
      .catch((error) => fail(error, (message as { answer?: number } | undefined)?.answer));
  };
}

function positive(n: number) {
  if (!Number.isFinite(n) || n <= 0) throw new Error("The speed or length of a step must be above zero.");
  return n;
}
