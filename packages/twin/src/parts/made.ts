// A part model that an AI wrote for one project. Projects are shared, so its code is
// hostile until shown otherwise. It runs in QuickJS compiled to WebAssembly, which has
// no page, no network and no files. It gets one function to call out with, and only
// text and numbers cross, which this side checks. Memory, stack, time and timers are
// limited, and a model that fails once does nothing for the rest of the run.
//
// QuickJS does not stop inside a long function of its own, such as a join of a huge
// array, so no limit here holds for those. The page ends a worker that stops answering.

import variant from "@jitl/quickjs-singlefile-mjs-release-sync";
import type { Part } from "@openform/contracts";
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";
import type { PartModel, PartRun, Reading, Surroundings } from "./model.ts";

/** Of 64 KiB each: 64 MiB. */
const MOST_PAGES = 1024;

let engine: QuickJSWASMModule | undefined;
/** For the tests. */
export let wasmMemory: WebAssembly.Memory | undefined;

/** Loads the sandbox. A twin of a design with such a part needs it first. */
export async function loadSandbox() {
  if (engine) return;
  // QuickJS cannot add up small pieces in this build, so the WebAssembly memory itself is capped, for all parts together.
  wasmMemory = new WebAssembly.Memory({ initial: 256, maximum: MOST_PAGES });
  engine = await newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmMemory }));
}

const MEMORY = 8 * 1024 * 1024;
const STACK = 256 * 1024;
/** QuickJS asks about once in 10,000 jumps and calls whether to go on. */
const MOST_PER_CALL = 100;
const MOST_PER_SECOND = 3000;
const MOST_CALLS_PER_SECOND = 20_000;
const MOST_TIMERS = 16;
const LEAST_WAIT = 1e-6;
const MOST_TEXT = 200;
const MOST_NOTES = 8;
const MOST_DOTS = 320 * 240;
const MOST_TESTS = 30;
const MOST_STEPS = 200;
/** Simulated seconds that all tests of one part may let pass. */
const MOST_WAIT = 30;
const waitOf = (step: Step | null | undefined) => Math.min(10, Math.max(0, Number(step?.wait) || 0));

/** What the code calls, on the far side. A hostile model can only break itself by changing it. */
const PRELUDE = `
"use strict";
delete globalThis.Date;
Math.random = () => { throw new Error("A model must give the same result each run."); };
(function () {
  const host = globalThis.__host;
  delete globalThis.__host;
  const timers = new Map();
  let next = 0;
  const part = Object.freeze({
    name: host("name"),
    settings: Object.freeze(JSON.parse(host("settings"))),
    seconds: () => host("seconds"),
    powered: () => host("powered"),
    volts: (pin) => host("volts", String(pin)),
    hold: (pin, volts) => void host("hold", String(pin), volts),
    transmit: (text) => void host("transmit", String(text)),
    after: (seconds, what) => {
      if (host("after", Number(seconds), ++next)) timers.set(next, what);
    },
    problem: (text) => void host("problem", String(text)),
    solved: () => void host("solved"),
    unsure: (text) => void host("unsure", String(text)),
  });
  let run;
  globalThis.__make = () => {
    if (typeof globalThis.start !== "function") throw new Error("The code defines no function start(part).");
    run = globalThis.start(part) || {};
    return JSON.stringify(Object.keys(run).filter((name) => typeof run[name] === "function"));
  };
  globalThis.__call = (what, given) => {
    const data = JSON.parse(given);
    if (what === "timer") {
      const fn = timers.get(data);
      timers.delete(data);
      fn?.();
      return "null";
    }
    const fn = run[what];
    if (typeof fn !== "function") return "null";
    const out = Array.isArray(data) ? fn.apply(run, data) : fn.call(run, data);
    return JSON.stringify(out === undefined ? null : out);
  };
})();
`;

/** Text from the code, short and on one line. */
const short = (text: unknown) =>
  (typeof text === "string" || typeof text === "number" ? String(text) : "").replace(/\s+/g, " ").slice(0, MOST_TEXT);
const byte = (n: unknown) => (typeof n === "number" ? n & 255 : 0);

/** What the code says that it shows. Anything that is not one of these forms is not shown. */
function shown(value: unknown): Reading {
  const v = (value ?? {}) as Record<string, unknown>;
  if (v.kind === "characters" && Array.isArray(v.rows)) {
    const rows = v.rows.slice(0, 8).map((row) => short(row).slice(0, 40));
    return { kind: "characters", on: v.on !== false, backlight: v.backlight !== false, rows, drawn: [] };
  }
  if (v.kind === "pixels" && Array.isArray(v.bits)) {
    const width = typeof v.width === "number" ? v.width : 0;
    const height = typeof v.height === "number" ? v.height : 0;
    if (Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width * height <= MOST_DOTS) {
      const bits = new Uint8Array(Math.ceil(width / 8) * height);
      bits.set(v.bits.slice(0, bits.length).map(byte));
      return { kind: "pixels", on: v.on !== false, width, height, bits };
    }
  }
  return { kind: "text", text: v.kind === "text" ? short(v.text) : "" };
}

class Box {
  #context: QuickJSContext | undefined;
  #call: QuickJSHandle | undefined;
  #handles: QuickJSHandle[] = [];
  #asked = 0;
  #second = Number.NaN;
  #spent = 0;
  #calls = 0;
  #timers = 0;
  #problem: string | undefined;
  #notes = 0;
  readonly #problems = new Set<string>();
  readonly #around: Surroundings;
  /** The functions that the code gave back. The others are not asked for, a thousand times a second. */
  readonly has = new Set<string>();
  /** Why it stopped. */
  broken: string | undefined;

  constructor(code: readonly string[], around: Surroundings) {
    this.#around = around;
    if (!engine) throw new Error("The sandbox is not loaded.");
    this.#guard(() => {
      const runtime = engine?.newRuntime();
      if (!runtime) return;
      runtime.setMemoryLimit(MEMORY);
      runtime.setMaxStackSize(STACK);
      runtime.setInterruptHandler(() => {
        this.#spent++;
        return ++this.#asked > MOST_PER_CALL || this.#spent > MOST_PER_SECOND;
      });
      const context = runtime.newContext();
      this.#context = context;
      const host = context.newFunction("__host", (op, one, two) => this.#host(op, one, two));
      context.setProp(context.global, "__host", host);
      host.dispose();
      this.#eval(PRELUDE, "openform.js");
      this.#eval(code.join("\n"), "model.js");
      const make = context.getProp(context.global, "__make");
      this.#handles.push(make);
      const made = context.unwrapResult(context.callFunction(make, context.undefined));
      try {
        const names: unknown = context.typeof(made) === "string" ? JSON.parse(context.getString(made)) : [];
        for (const name of Array.isArray(names) ? names : []) this.has.add(String(name));
      } finally {
        made.dispose();
      }
      this.#call = context.getProp(context.global, "__call");
      this.#handles.push(this.#call);
    });
  }

  #eval(code: string, name: string) {
    const context = this.#context as QuickJSContext;
    context.unwrapResult(context.evalCode(code, name)).dispose();
  }

  #guard<T>(what: () => T): T | undefined {
    if (this.broken !== undefined) return undefined;
    const second = Math.floor(this.#around.seconds);
    if (second !== this.#second) {
      this.#second = second;
      this.#spent = 0;
      this.#calls = 0;
    }
    this.#asked = 0;
    try {
      if (++this.#calls > MOST_CALLS_PER_SECOND) throw new Error("It asked to be called too often.");
      return what();
    } catch (error) {
      this.broken = short(
        this.#spent > MOST_PER_SECOND || this.#asked > MOST_PER_CALL
          ? "It ran for too long."
          : error instanceof Error
            ? error.message
            : error,
      );
      this.close();
      return undefined;
    }
  }

  /** Runs one of the model's functions, and gives what it answered. */
  call(what: string, data: unknown = []): unknown {
    return this.#guard(() => {
      const context = this.#context;
      if (!context || !this.#call) return undefined;
      const args = [context.newString(what), context.newString(JSON.stringify(data))];
      try {
        const result = context.unwrapResult(context.callFunction(this.#call, context.undefined, ...args));
        try {
          return context.typeof(result) === "string" ? JSON.parse(context.getString(result)) : undefined;
        } finally {
          result.dispose();
        }
      } finally {
        for (const a of args) a.dispose();
      }
    });
  }

  #host(op?: QuickJSHandle, one?: QuickJSHandle, two?: QuickJSHandle): QuickJSHandle | undefined {
    const context = this.#context as QuickJSContext;
    const around = this.#around;
    const is = (h: QuickJSHandle | undefined, type: string) => h !== undefined && context.typeof(h) === type;
    const text = (h: QuickJSHandle | undefined) => (is(h, "string") ? context.getString(h as QuickJSHandle) : "");
    const num = (h: QuickJSHandle | undefined) =>
      is(h, "number") ? context.getNumber(h as QuickJSHandle) : Number.NaN;
    const pin = () => {
      const id = text(one);
      if (!around.part.pins.some((p) => p.id === id)) throw new Error(`The record has no pin "${short(id)}".`);
      return id;
    };
    switch (text(op)) {
      case "name":
        return context.newString(around.name);
      case "settings":
        return context.newString(JSON.stringify(around.part.settings));
      case "seconds":
        return context.newNumber(around.seconds);
      case "powered":
        return around.powered === true ? context.true : context.false;
      case "volts": {
        const { volts } = around.volts(pin());
        return volts === undefined || !Number.isFinite(volts) ? context.undefined : context.newNumber(volts);
      }
      case "hold": {
        const id = pin();
        const volts = num(two);
        // Never more than what a part on this board could put out.
        around.hold(id, Number.isFinite(volts) ? Math.min(Math.max(volts, 0), 60) : undefined);
        return context.undefined;
      }
      case "transmit":
        around.transmit(short(text(one)));
        return context.undefined;
      case "after": {
        const seconds = num(one);
        const id = num(two);
        const { after } = around;
        if (!after) {
          this.note(`${around.name} is not simulated on this board, because it cannot be timed finely enough.`);
          return context.false;
        }
        if (!(seconds >= 0) || this.#timers >= MOST_TIMERS) throw new Error("It set too many or wrong timers.");
        this.#timers++;
        after(Math.max(seconds, LEAST_WAIT), () => {
          this.#timers--;
          this.call("timer", id);
        });
        return context.true;
      }
      case "problem": {
        // The twin keeps one of every text, so a model may only have a few.
        const said = short(text(one));
        if (!this.#problems.has(said) && this.#problems.size >= MOST_NOTES) return context.undefined;
        this.#problems.add(said);
        this.#problem ??= around.problem("not_simulated", `${around.name}, by its own code: ${said}`);
        return context.undefined;
      }
      case "solved":
        around.solved(this.#problem);
        this.#problem = undefined;
        return context.undefined;
      case "unsure":
        this.note(`${around.name}, by its own code: ${short(text(one))}`);
        return context.undefined;
      default:
        return context.undefined;
    }
  }

  note(text: string) {
    if (++this.#notes <= MOST_NOTES) this.#around.unsure(text);
  }

  close() {
    const context = this.#context;
    this.#context = undefined;
    if (!context) return;
    try {
      for (const handle of this.#handles) handle.dispose();
      const { runtime } = context;
      context.dispose();
      runtime.dispose();
    } catch {
      // A sandbox that ran out of memory cannot always be taken down. It is left for the worker to drop.
    }
  }
}

/** The run of the code, as the twin sees it. `failed` hears once why it stopped. */
function run(
  code: readonly string[],
  behaviour: NonNullable<Part["behaviour"]>,
  around: Surroundings,
  failed: (why: string) => void,
): PartRun {
  const box = new Box(code, around);
  let told = false;
  const call = (what: string, data?: unknown) => {
    const out = what === "timer" || box.has.has(what) ? box.call(what, data) : undefined;
    if (box.broken !== undefined && !told) {
      told = true;
      for (const p of around.part.pins) if (p.role === "output") around.hold(p.id, undefined);
      failed(box.broken);
    }
    return out;
  };
  call("changed");
  const { i2c, spi } = behaviour;
  return {
    changed: () => void call("changed"),
    tick: (seconds) => void call("tick", seconds),
    ...(box.has.has("receive") && { receive: (text: string) => void call("receive", [text]) }),
    input: (input) => {
      if (input.input === "dial") call("input", input.share);
    },
    read: () => shown(call("read")),
    ...(i2c && {
      i2c: {
        address: i2c.address,
        pins: { data: i2c.data, clock: i2c.clock },
        start: (write) => void call("i2cStart", write),
        write: (value) => call("i2cWrite", value) !== false,
        read: () => byte(call("i2cRead")),
      },
    }),
    ...(spi && {
      spi: {
        pins: { data: spi.data, clock: spi.clock, ...(spi.select !== undefined && { select: spi.select }) },
        write: (bytes) => void call("spiWrite", [Array.from(bytes)]),
        missed() {},
      },
    }),
    close: () => box.close(),
  };
}

// Tests ------------------------------------------------------------------------

/**
 * One step of a test. They happen in order, each after the one before. A test is
 * `{ name, from, steps }`, where `from` says where in the datasheet the figures are.
 */
interface Step {
  /** Volts on pins, from now on. Null takes it off. */
  volts?: Record<string, number | null>;
  /** So many seconds pass, at most 10. */
  wait?: number;
  /** As a person turns it: 0 to 1. */
  input?: number;
  powered?: boolean;
  /** Arrives by radio. */
  receive?: string;
  /** What it must have sent by radio since the step before. */
  expect_sent?: string[];
  i2c_write?: number[];
  /** Bytes that a board reads, and what they must be. */
  i2c_read?: number[];
  spi_write?: number[];
  /** What it must put on pins, each within `within` volts (0.1 when absent). Null means it lets go. */
  expect_volts?: Record<string, number | null>;
  within?: number;
  /** Fields that its reading must have. */
  expect_reading?: Record<string, unknown>;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a instanceof Uint8Array ? Array.from(a) : a) === JSON.stringify(b);

/** Runs one test on a bench, without a circuit. Undefined when it passes. */
function tried(part: Part, name: string, steps: readonly Step[]): string | undefined {
  const behaviour = part.behaviour as NonNullable<Part["behaviour"]>;
  const volts = new Map<string, number>();
  const held = new Map<string, number>();
  let timers: { at: number; what: () => void }[] = [];
  let now = 0;
  let powered = true;
  let broken: string | undefined;
  let sent: string[] = [];
  const bench: Surroundings = {
    part,
    name,
    pinName: (pin) => pin,
    get seconds() {
      return now;
    },
    get powered() {
      return powered;
    },
    net: () => 0,
    volts: (pin) => {
      const v = held.get(pin) ?? volts.get(pin);
      return v === undefined ? { state: "floating" } : { state: "known", volts: v };
    },
    held: (pin) => volts.has(pin),
    add: (element) => element,
    hold: (pin, v) => {
      if (v === undefined) held.delete(pin);
      else held.set(pin, v);
    },
    change: (what) => what(),
    amps: () => undefined,
    closed: () => false,
    after: (seconds, what) => void timers.push({ at: now + seconds, what }),
    wallAhead: () => undefined,
    transmit: (text) => {
      if (powered && sent.length < 64) sent.push(text);
    },
    power: () => {},
    problem: () => "",
    solved() {},
    unsure() {},
  };
  const made = run(behaviour.code, behaviour, bench, (why) => {
    broken = why;
  });
  const wait = (seconds: number) => {
    const end = now + seconds;
    let tick = Math.floor(now * 1000) + 1;
    while (broken === undefined) {
      const timer = timers.reduce<(typeof timers)[number] | undefined>(
        (a, b) => (!a || b.at < a.at ? b : a),
        undefined,
      );
      const next = Math.min(timer?.at ?? Number.POSITIVE_INFINITY, tick / 1000);
      if (next > end + 1e-9) break;
      now = next;
      if (timer && timer.at <= next) {
        timers = timers.filter((t) => t !== timer);
        timer.what();
      } else {
        made.tick?.(0.001);
        tick++;
      }
    }
    now = end;
  };
  try {
    for (const [i, step] of steps.entries()) {
      const wrong = (text: string) => short(`step ${i + 1}: ${text}`);
      if (step.powered !== undefined) powered = step.powered;
      for (const [pin, v] of Object.entries(step.volts ?? {})) {
        if (typeof v === "number") volts.set(pin, v);
        else volts.delete(pin);
      }
      if (step.volts || step.powered !== undefined) made.changed?.();
      if (step.input !== undefined) made.input?.({ input: "dial", instance_id: "test", share: step.input });
      if (step.receive !== undefined) made.receive?.(short(step.receive));
      if (step.i2c_write) {
        made.i2c?.start(true);
        for (const b of step.i2c_write.slice(0, 1024)) made.i2c?.write(byte(b));
      }
      if (step.spi_write) made.spi?.write(Uint8Array.from(step.spi_write.slice(0, 1024)));
      if (step.wait !== undefined) wait(waitOf(step));
      if (step.i2c_read) {
        made.i2c?.start(false);
        const got = step.i2c_read.slice(0, 1024).map(() => made.i2c?.read());
        if (!same(got, step.i2c_read)) return wrong(`it read [${got}], not [${step.i2c_read}].`);
      }
      for (const [pin, v] of Object.entries(step.expect_volts ?? {})) {
        const got = held.get(pin);
        const near = v === null ? got === undefined : got !== undefined && Math.abs(got - v) <= (step.within ?? 0.1);
        if (!near) return wrong(`${pin} is at ${got ?? "nothing"} V, not ${v ?? "nothing"}.`);
      }
      if (step.expect_sent && !same(sent, step.expect_sent)) {
        return wrong(`it sent ${short(JSON.stringify(sent))}, not ${short(JSON.stringify(step.expect_sent))}.`);
      }
      sent = [];
      if (step.expect_reading) {
        const got = made.read() as unknown as Record<string, unknown>;
        for (const [key, value] of Object.entries(step.expect_reading)) {
          if (!same(got[key], value)) return wrong(`its ${key} is ${short(JSON.stringify(got[key]))}.`);
        }
      }
      if (broken !== undefined) return wrong(broken);
    }
    return broken;
  } finally {
    made.close?.();
  }
}

const expects = (s: Step | null) =>
  s?.i2c_read !== undefined ||
  s?.expect_volts !== undefined ||
  s?.expect_sent !== undefined ||
  s?.expect_reading !== undefined;

const checked = new WeakMap<object, { passed: number } | { wrong: string }>();

/** Whether its tests pass, and if not, the first thing that is wrong. */
export function checkBehaviour(part: Part): { passed: number } | { wrong: string } {
  const before = part.behaviour && checked.get(part.behaviour);
  if (before) return before;
  const result = check(part);
  if (part.behaviour) checked.set(part.behaviour, result);
  return result;
}

function check(part: Part): { passed: number } | { wrong: string } {
  const tests = (part.behaviour?.tests ?? []) as { name?: unknown; from?: unknown; steps?: Step[] }[];
  if (tests.length === 0) return { wrong: "It has no tests." };
  if (tests.length > MOST_TESTS) return { wrong: `It has more than ${MOST_TESTS} tests.` };
  let waits = 0;
  for (const [i, test] of tests.entries()) {
    const title = `Test ${i + 1}, "${short(test?.name)}"`;
    // Anything at all can stand in a record.
    try {
      const steps = test?.steps;
      if (!Array.isArray(steps) || steps.length > MOST_STEPS) return { wrong: `${title} has no list of steps.` };
      if (typeof test.from !== "string" || test.from.trim() === "") {
        return { wrong: `${title} does not say where in the datasheet its figures are, in "from".` };
      }
      for (const s of steps) waits += waitOf(s);
      if (waits > MOST_WAIT) return { wrong: `Its tests wait more than ${MOST_WAIT} seconds in all.` };
      if (!steps.some(expects)) return { wrong: `${title} expects nothing.` };
      const why = tried(part, short(part.name), steps);
      if (why !== undefined) return { wrong: short(`${title}: ${why}`) };
    } catch {
      return { wrong: `${title} is not in the form that openform reads.` };
    }
  }
  return { passed: tests.length };
}

/** The site of an address, which says enough in a list. The record holds the whole of it. */
const siteOf = (address: string) => short(address.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0]);

/** The model of a part from its own code, when it cites a datasheet. */
export function madeModel(part: Part): PartModel | undefined {
  const behaviour = part.behaviour;
  if (!behaviour || !/^https?:\/\/\S+$/i.test(behaviour.datasheet)) return undefined;
  return {
    name: part.id,
    pins: [],
    settings: {},
    currents: "It takes what its record says at worst. The wiring check adds that.",
    leavesOut: [],
    start(around) {
      const tests = checkBehaviour(part);
      around.unsure(
        "passed" in tests
          ? `${around.name}: AI-made from ${siteOf(behaviour.datasheet)}. Passes its ${tests.passed} datasheet tests. No person has checked it.`
          : `${around.name}: AI-made, not checked. ${tests.wrong}`,
      );
      return run(behaviour.code, behaviour, around, (why) =>
        around.problem("not_simulated", `${around.name} does nothing from here on, because its code failed: ${why}`),
      );
    },
  };
}
