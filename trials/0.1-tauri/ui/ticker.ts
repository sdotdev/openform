// A worker's own timer and its own animation frames, counted once a second.
export {};
let timers = 0;
let frames = 0;
setInterval(() => timers++, 16);
const step = () => {
  frames++;
  requestAnimationFrame(step);
};
if (typeof requestAnimationFrame === "function") step();
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  (self as unknown as Worker).postMessage({ timers: (timers * 1000) / (now - last), frames: (frames * 1000) / (now - last) });
  [timers, frames, last] = [0, 0, now];
}, 1000);
