// Part models that an AI wrote: that they work, and that hostile ones cannot harm the twin.
import { readFileSync } from "node:fs";
import type { Part } from "@openform/contracts";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { PING_MS, TwinClient } from "../src/client.ts";
import { checkBehaviour, loadSandbox, madeModel, wasmMemory } from "../src/parts/made.ts";
import type { Surroundings } from "../src/parts/model.ts";
import type { Setup } from "../src/twin.ts";
import { part, pin } from "./build.ts";

const sensor = (code: string, tests: unknown[] = [], more: object = {}): Part =>
  part("tmp36", undefined, [pin("supply", "passive"), pin("out", "output")], {
    behaviour: { datasheet: "https://example.com/tmp36.pdf", code: code.split("\n"), tests, ...more },
  });
const run = (code: string) =>
  checkBehaviour(sensor(code, [{ name: "n", from: "p1", steps: [{ wait: 0.01, expect_volts: { out: 1 } }] }]));
const holds = "start = (part) => ({ changed() { part.hold('out', 1); } });";

beforeAll(loadSandbox);

describe("a part with its own code", () => {
  it("passes tests of its datasheet's figures", () => {
    // TMP36: 750 mV at 25 °C and 10 mV for each degree, from -40 to 125 °C.
    const code = `function start(part) {
      let degrees = 25;
      const set = () => part.hold("out", 0.5 + degrees * 0.01);
      return { changed: set, input(share) { degrees = -40 + share * 165; set(); }, read: () => ({ kind: "text", text: degrees + " °C" }) };
    }`;
    const tests = [
      { name: "25 °C", from: "Table 1", steps: [{ volts: { supply: 5 }, expect_volts: { out: 0.75 }, within: 0.02 }] },
      {
        name: "hottest",
        from: "Figure 6",
        steps: [{ input: 1, expect_volts: { out: 1.75 }, expect_reading: { text: "125 °C" } }],
      },
    ];
    expect(checkBehaviour(sensor(code, tests))).toEqual({ passed: 2 });
  });

  it("answers on I2C and times with after", () => {
    const code = `function start(part) {
      let last = 0, done = false;
      return { i2cWrite(b) { last = b; part.after(0.002, () => { done = true; }); }, i2cRead: () => done ? last + 1 : 0 };
    }`;
    const steps = [
      { i2c_write: [7], i2c_read: [0] },
      { wait: 0.003, i2c_read: [8] },
    ];
    const i2c = { address: 64, data: "out", clock: "supply" };
    expect(checkBehaviour(sensor(code, [{ name: "n", from: "p1", steps }], { i2c }))).toEqual({ passed: 1 });
  });

  it("is not checked without tests that expect something", () => {
    expect(checkBehaviour(sensor(holds))).toEqual({ wrong: "It has no tests." });
    expect(checkBehaviour(sensor(holds, [{ name: "n", from: "p1", steps: [{ wait: 1 }] }]))).toHaveProperty("wrong");
  });

  it.each([
    ["a loop", "while (true) {}"],
    ["a loop later", "start = () => ({ changed() { for (;;) {} } });"],
    ["a loop that catches", "start = () => ({ changed() { for (;;) { try { for (;;) {} } catch {} } } });"],
    ["memory", "start = () => ({ changed() { const a = []; for (;;) a.push(new Array(10000).fill(1)); } });"],
    ["recursion", "start = () => ({ changed() { const f = () => f(); f(); } });"],
    ["timers", "start = (part) => ({ changed() { const f = () => { part.after(0, f); part.after(0, f); }; f(); } });"],
    ["a huge string", "start = () => ({ changed() { 'x'.repeat(1e9); } });"],
    ["a pin it lacks", "start = (part) => ({ changed() { part.hold('gnd', 5); } });"],
    ["a slow pattern", "start = () => ({ changed() { /(a+)+$/.test('a'.repeat(40) + '!'); } });"],
  ])("stops %s", { timeout: 20_000 }, (_, code) => {
    expect(run(code)).toHaveProperty("wrong");
    expect(run(holds)).toEqual({ passed: 1 });
  });

  it("takes no more memory than the cap", { timeout: 20_000 }, () => {
    run("start = () => ({ changed() { const a = []; for (;;) a.push(new Array(10000).fill(1)); } });");
    expect(wasmMemory?.buffer.byteLength).toBeLessThanOrEqual(64 * 1024 * 1024);
  });

  it("keeps only a few of its problems", () => {
    const said = new Set<string>();
    const made = madeModel(
      sensor(
        "start = (part) => ({ tick() { part.problem(String(Math.floor(part.seconds() * 1000))); part.solved(); } });",
      ),
    );
    const bench = {
      name: "x",
      part: sensor(""),
      seconds: 0,
      powered: true,
      unsure() {},
      solved() {},
      problem: (_: string, text: string) => (said.add(text), text),
    } as unknown as Surroundings & { seconds: number };
    const running = made?.start(bench);
    for (let i = 0; i < 100; i++) {
      bench.seconds = i / 1000;
      running?.tick?.(0.001);
    }
    running?.close?.();
    expect(said.size).toBeLessThanOrEqual(8);
  });

  it("does not fall over what a record or the code can hold", () => {
    const odd = { toString: 1, valueOf: 1 };
    for (const tests of [
      [{ name: odd, from: "p", steps: [null] }],
      [{ steps: "abc" }],
      [{ name: "n", from: "p", steps: [{ wait: "x", expect_volts: {} }] }],
    ]) {
      expect(() => checkBehaviour(sensor(holds, tests))).not.toThrow();
    }
    const read = "start = () => ({ read: () => ({ kind: 'text', text: { toString: 1, valueOf: 1 } }) });";
    const steps = [{ expect_reading: { text: "" } }];
    expect(checkBehaviour(sensor(read, [{ name: "n", from: "p", steps }]))).toEqual({ passed: 1 });
  });

  it("has no page, network, files, clock or chance", () => {
    for (const name of ["fetch", "window", "self", "process", "require", "XMLHttpRequest", "Date", "__host"]) {
      expect(run(`if (typeof ${name} !== "undefined") throw new Error("${name}");\n${holds}`)).toEqual({ passed: 1 });
    }
    expect(run(`Math.random();\n${holds}`)).toHaveProperty("wrong");
  });
});

describe("a worker that stops answering", () => {
  it("is ended when the design has code of its own", () => {
    vi.useFakeTimers();
    let ended = false;
    let said: string | undefined;
    const worker = {
      postMessage() {},
      onmessage: null,
      onerror: null,
      terminate: () => {
        ended = true;
      },
    };
    const client = new TwinClient(
      worker,
      {
        frame() {},
        failed(message) {
          said = message;
        },
      },
      undefined,
    );
    client.open({ project: { parts: [sensor(holds)] } } as unknown as Setup);
    vi.advanceTimersByTime(PING_MS * 6);
    expect(ended).toBe(false);
    vi.advanceTimersByTime(PING_MS);
    expect(ended).toBe(true);
    expect(said).toContain("stopped answering");
    vi.useRealTimers();
  });
});

describe("the skill's example", () => {
  it("passes its own tests", () => {
    const text = readFileSync(new URL("../../../crates/tools/skills/behaviour.md", import.meta.url), "utf8");
    const json = text.split("```json file=parts/tmp36.json\n")[1]?.split("\n```")[0];
    expect(checkBehaviour(JSON.parse(json ?? "") as Part)).toEqual({ passed: 2 });
  });
});

describe("two parts that talk by radio", () => {
  const remote = `start = (part) => { let was = false; return { changed() {
    const down = part.powered() && part.volts("supply") < 1;
    if (down !== was) part.transmit(down ? "on" : "off");
    was = down;
  } }; };`;
  const lamp = `start = (part) => ({ receive(text) { part.hold("out", text === "on" ? 3.3 : 0); } });`;

  it("checks what each sends and hears against its tests", () => {
    const steps = [
      { volts: { supply: 0 }, expect_sent: ["on"] },
      { volts: { supply: 3 }, expect_sent: ["off"] },
    ];
    expect(checkBehaviour(sensor(remote, [{ name: "n", from: "p1", steps }]))).toEqual({ passed: 1 });
    const heard = [
      { receive: "on", expect_volts: { out: 3.3 } },
      { receive: "off", expect_volts: { out: 0 } },
    ];
    expect(checkBehaviour(sensor(lamp, [{ name: "n", from: "p1", steps: heard }]))).toEqual({ passed: 1 });
    expect(
      checkBehaviour(sensor(remote, [{ name: "n", from: "p1", steps: [{ volts: { supply: 0 }, expect_sent: [] }] }])),
    ).toHaveProperty("wrong");
  });
});
