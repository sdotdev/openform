// "Run it in 3D", pressed in the chat. The run is set up beside the model, which
// may be on screen already or be drawn a moment later, and takes the press from here.
let asked = false;
const listeners = new Set<() => void>();

export function askToRun(now: boolean) {
  asked = now;
  for (const listener of listeners) listener();
}

export const runAsked = () => asked;

export function onAskedToRun(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
