// What has been typed into a form, kept while the project is open. A stage that
// is left takes its panels away, and typed text must not go with them.
import { createContext, type Dispatch, type SetStateAction, useContext, useState } from "react";

export const KeptContext = createContext(new Map<string, unknown>());

/** Like useState, and the value is still there when the form comes back. */
export function useKept<T>(key: string, first: T): [T, Dispatch<SetStateAction<T>>] {
  const kept = useContext(KeptContext);
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : first));
  const set: Dispatch<SetStateAction<T>> = (next) => {
    // Written here and not in an effect: a save can end after the form is gone.
    const made = next instanceof Function ? next(kept.has(key) ? (kept.get(key) as T) : value) : next;
    kept.set(key, made);
    setValue(made);
  };
  return [value, set];
}
