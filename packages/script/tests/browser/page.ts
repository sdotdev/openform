// A page like the app's, with the box for scripts and the CAD engine that takes over what they leave.
import { CadClient } from "@openform/cad";
import { load } from "../../src/app.ts";
import { ScriptBox } from "../../src/index.ts";

import hostile from "../hostile.js?raw";

const box = new ScriptBox(load, { idle_s: 3 });
/** A box in which other code has taken Python's place. */
const taken = (worker: string) => new ScriptBox(async () => ({ ...(await load()), worker }), { idle_s: 3 });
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
  /** The ways out that worked for code that is free of Python. */
  hostile: () =>
    taken(hostile)
      .run({ code: `${location.origin}/` })
      .then(({ shapes }) => shapes[0]?.name, said("")),
  /** What becomes of an answer that some code gives in Python's place. */
  answers: (text: string) =>
    taken(`onmessage = ({ data }) => { if (data.files) postMessage({ say: "ready" }); else { ${text} } }`)
      .run({ code: "" }, 20)
      .then(({ shapes }) => `${shapes.length} shapes`, said("")),
  running: () => box.running,
  /** How many frames are left when a script is stopped while its files are still on the way. */
  async stoppedEarly() {
    const files = await load();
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
