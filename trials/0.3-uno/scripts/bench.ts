// Simulation speed against real time, and memory, in Node with no drawing.
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { loadPhysics } from '../src/clash.ts';
import { Twin } from '../src/twin.ts';
import { CLOCK_HZ, Uno } from '../src/uno.ts';

const SECONDS = 10;
const ROUNDS = 3;
const mb = (bytes: number) => +(bytes / 1024 / 1024).toFixed(1);
const memory = () => {
  globalThis.gc?.();
  const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
  return { rssMb: mb(rss), heapMb: mb(heapUsed), externalMb: mb(external), arrayBuffersMb: mb(arrayBuffers) };
};
const hex = (name: string) => readFileSync(new URL(`../build/${name}.hex`, import.meta.url), 'utf8');

function speed(run: () => void) {
  run(); // warm up
  const results = Array.from({ length: ROUNDS }, () => {
    const start = performance.now();
    run();
    return (SECONDS * 1000) / (performance.now() - start);
  }).sort((a, b) => a - b);
  return { median: +results[ROUNDS >> 1]!.toFixed(2), slowest: +results[0]!.toFixed(2), fastest: +results.at(-1)!.toFixed(2) };
}

const start = memory();
await loadPhysics();
const loaded = memory();
const report = {
  machine: `${process.platform} ${process.arch}, ${cpus()[0]?.model.trim()}, ${cpus().length} threads, Node ${process.version}`,
  simulatedSecondsPerRun: SECONDS,
  timesRealTime: {
    chipOnly: speed(() => new Uno(hex('desk-arm')).runUntil(SECONDS * CLOCK_HZ)),
    chipServoAndClash: speed(() => new Twin(hex('desk-arm')).run(SECONDS)),
  },
  memory: { start, physicsLoaded: loaded, afterRuns: memory() },
};
console.log(JSON.stringify(report, null, 2));
