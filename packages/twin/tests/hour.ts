// One simulated hour of the example project, with a button that never rests. Fails when memory grows.
import { example } from "@openform/contracts/example";
import { loadContact, Twin } from "../src/index.ts";
import { armHex, box, plain, weighs } from "./build.ts";

const HOUR = Number(process.argv[2] ?? 3600);
const collect = globalThis.gc;
if (!collect) throw new Error("Run this with node --expose-gc.");
await loadContact();
const [simulation] = example.simulations;
if (!simulation) throw new Error("The example has no run.");
// Made up, so that the servo has something to lift.
const { mass } = weighs(plain("arm"), 0.05, [40, 0, 0], [20, 60, 60]);
if (mass.from !== "supplied") throw new Error("The arm has no mass.");
const twin = new Twin({
  project: example,
  simulation: { ...simulation, inputs: [], seconds: HOUR },
  firmware: { board: armHex },
  weights: { arm: mass },
  shapes: { arm: box(80, 6, 12, [0, 3, 0]), lid: box(10, 10, 40, [0, 5, 0]) },
});

const megabytes = () => {
  collect();
  const { heapUsed, external, arrayBuffers } = process.memoryUsage();
  return (heapUsed + external + arrayBuffers) / 1024 / 1024;
};
const start = performance.now();
const seen: number[] = [];
let pressed = false;
// A run keeps every input, so that it can be saved. One press a minute is what a person might do.
for (let second = 0; second < HOUR; second += 30) {
  pressed = !pressed;
  twin.give({ input: pressed ? "press" : "let_go", instance_id: "button" });
  twin.runTo(second + 30);
  JSON.stringify(twin.frame());
  if ((second + 30) % (HOUR / 12) === 0) {
    seen.push(megabytes());
    console.log(`${second + 30} s: ${seen.at(-1)?.toFixed(2)} MB`);
  }
}
const real = (performance.now() - start) / 1000;
const grown = (seen.at(-1) ?? 0) - (seen[0] ?? 0);
console.log(`${HOUR} simulated seconds in ${real.toFixed(0)} real ones: ${(HOUR / real).toFixed(2)} times real time.`);
console.log(`Memory changed by ${grown.toFixed(2)} MB after the first twelfth.`);
if (grown > 1) throw new Error("Memory grew by more than 1 MB.");
