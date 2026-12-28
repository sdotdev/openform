// A page like the app's, with the box for scripts and the CAD engine that takes over what they leave.
import { CadClient } from "@openform/cad";
import { load } from "../../src/app.ts";
import { CircuitBox, ScriptBox } from "../../src/index.ts";

import hostile from "../hostile.js?raw";

const box = new ScriptBox(() => load("shapes"), { idle_s: 3 });
const circuits = new CircuitBox(() => load("circuits"), { idle_s: 3 });
/** A box in which other code has taken Python's place. */
const taken = (worker: string) => new ScriptBox(async () => ({ ...(await load("shapes")), worker }), { idle_s: 3 });
const said = (text: string) => (error: Error) => `${text}${error.message}`;
const cad = new CadClient(() => new Worker(new URL("../../../cad/src/worker.ts", import.meta.url), { type: "module" }));

Object.assign(window, {
  async script(code: string, sizes?: Record<string, number>, seconds?: number) {
    const start = performance.now();
    try {
      const left = await box.run({ code, ...(sizes && { sizes }) }, seconds);
      const ms = Math.round(performance.now() - start);
      const built = await cad.run({
        job: "take",
        shapes: left.shapes,
        sizes: left.sizes,
        ...(sizes && { changed: sizes }),
        date: "2026-12-31",
      });
      return { ms, bodies: built.opened.bodies, sizes: built.sizes, step: built.step.length };
    } catch (error) {
      return { problem: (error as Error).message, ms: Math.round(performance.now() - start) };
    }
  },
  async circuit(code: string, seconds?: number) {
    const start = performance.now();
    const pieces = [{ id: "uno", name: "Uno", pins: [{ id: "d2", label: "2", role: "input_or_output" }] }];
    const said = await circuits.run({ code, pieces } as never, seconds).catch((error: Error) => error.message);
    return { said, ms: Math.round(performance.now() - start) };
  },
  circuitGone: () => !circuits.running,
  /** The ways out that worked for code that is free of Python. */
  hostile: () =>
    taken(hostile)
      .run({ code: `${location.origin}/` })
      .then(({ shapes }) => shapes[0]?.name, said("")),
  /** An honest answer, and then a flood of others. Gives the longest time that the page stood still, in ms. */
  async flood(text: string) {
    const box = taken(`onmessage = ({ data }) => {
      if (data.files) return postMessage({ say: "ready" });
      postMessage({ say: "done", id: data.id, answer: '{"sizes":[],"bodies":[]}\\n' });
      for (let i = 0; i < 100000; i++) { ${text} }
    }`);
    let last = performance.now();
    let still = 0;
    const clock = setInterval(() => {
      still = Math.max(still, performance.now() - last);
      last = performance.now();
    }, 10);
    const { shapes } = await box.run({ code: "" });
    await new Promise((done) => setTimeout(done, 3000));
    clearInterval(clock);
    return { shapes: shapes.length, still, running: box.running, frames: document.querySelectorAll("iframe").length };
  },
  /** What becomes of a script that waits behind another one when the box is taken away. */
  async waiting() {
    const box = taken(`onmessage = ({ data }) => data.files && postMessage({ say: "ready" })`);
    const all = [1, 2, 3].map(() => box.run({ code: "" }).then(() => "It ran.", said("")));
    await new Promise((done) => setTimeout(done, 300));
    box.end();
    const each = await Promise.all(all);
    await new Promise((done) => setTimeout(done, 300));
    return [...new Set(each), box.running, document.querySelectorAll("iframe").length];
  },
  /** Two projects with one box: how often each box had run before, and what is left of both when the first one closes. */
  async owners() {
    const [a, b] = [{}, {}];
    const box = taken(`let runs = 0; onmessage = ({ data }) => {
      if (data.files) return postMessage({ say: "ready" });
      const sizes = JSON.stringify({ sizes: [{ id: String(++runs) }], bodies: [] });
      setTimeout(() => postMessage({ say: "done", id: data.id, answer: sizes + "\\n" }), Number(data.code));
    }`);
    const run = (owner: object, wait = 0) =>
      box
        .run({ code: String(wait) }, 20, undefined, undefined, owner)
        .then(({ sizes }) => (sizes as { id: string }[])[0]?.id, said(""));
    const runs = await Promise.all([run(a), run(a), run(b), run(a)]);
    const both = [run(b, 2500), run(a), run(b)];
    // The first one's script is on now.
    await new Promise((done) => setTimeout(done, 1800));
    box.end(a);
    const left = await Promise.all(both);
    box.end(b);
    return { runs, left, running: box.running };
  },
  /** What becomes of an answer that some code gives in Python's place. */
  answers: (text: string) =>
    taken(`onmessage = ({ data }) => { if (data.files) postMessage({ say: "ready" }); else { ${text} } }`)
      .run({ code: "" }, 20)
      .then(({ shapes }) => `${shapes.length} shapes`, said("")),
  running: () => box.running,
  /** How long no box is there between one that is stopped and the next one, which is of another kind. */
  async betweenTwo() {
    const honest = `onmessage = ({ data }) => postMessage(data.files ? { say: "ready" } : { say: "done", id: data.id, answer: "{}" })`;
    const [one, two] = [taken("onmessage = ({ data }) => data.files && postMessage({ say: 'ready' })"), taken(honest)];
    const frames = () => document.querySelectorAll("iframe").length;
    const until = async (n: number) => {
      const end = performance.now() + 10_000;
      while (frames() !== n && performance.now() < end) await new Promise((done) => setTimeout(done, 5));
      return performance.now();
    };
    await until(0);
    const first = one.run({ code: "" }).catch(() => {});
    await until(1);
    one.end();
    const second = two.run({ code: "" }).catch(() => {});
    const left = await until(0);
    const came = await until(1);
    two.end();
    await Promise.all([first, second]);
    return came - left;
  },
  /** How many frames are left when a script is stopped while its files are still on the way. */
  async stoppedEarly() {
    const files = await load("shapes");
    let arrive = () => {};
    const early = new ScriptBox(() => new Promise((done) => (arrive = () => done(files))));
    const stop = new AbortController();
    const said = early.run({ code: "part = 1" }, 5, stop.signal).catch((error: Error) => error.message);
    await new Promise((done) => setTimeout(done, 50));
    stop.abort();
    arrive();
    await new Promise((done) => setTimeout(done, 500));
    return [await said, document.querySelectorAll("iframe").length];
  },
});
