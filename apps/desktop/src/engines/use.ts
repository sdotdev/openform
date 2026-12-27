import { useState, useSyncExternalStore } from "react";
import { link } from "./manager";

// Called on the manager, so that one written as a class keeps its `this`.
const subscribe = (changed: () => void) => link.subscribe(changed);
const get = () => link.get();

export const useEngines = () => useSyncExternalStore(subscribe, get, get);

/** Runs a command and keeps why it failed, so that nothing fails silently. */
export function useCommand() {
  const [problem, setProblem] = useState<string>();
  const run = async (command: () => Promise<void>) => {
    setProblem(undefined);
    try {
      await command();
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      return false;
    }
  };
  return { problem, run };
}
