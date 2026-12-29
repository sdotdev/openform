// Code that loads when it is first wanted, without a flash of "Loading…".
// React.lazy draws its fallback even when the code is already here, and then
// holds the content back for 300 ms. This draws it at once when it is here.
import { type ComponentType, type ReactNode, useEffect, useState } from "react";

/** A wait shorter than this shows nothing: words that come and go at once are a flash. */
const SOON_MS = 250;

/** Everything that `preloadWhenIdle` fetches, in the order it was named. */
const all: (() => Promise<unknown>)[] = [];

export function Later({ children }: { children: ReactNode }) {
  const [due, setDue] = useState(false);
  useEffect(() => {
    const timer = setTimeout(setDue, SOON_MS, true);
    return () => clearTimeout(timer);
  }, []);
  return due ? children : null;
}

export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>) {
  let here: ComponentType<P> | undefined;
  let coming: Promise<ComponentType<P>> | undefined;
  const preload = () => {
    coming ??= load().then(
      (loaded) => {
        here = loaded;
        return loaded;
      },
      (error) => {
        coming = undefined;
        throw error;
      },
    );
    return coming;
  };
  all.push(preload);
  // Called once for each view, outside of any component, as `React.lazy` is.
  // biome-ignore lint/correctness/noComponentHookFactories: see above.
  return function Preloadable({ fallback = null, ...props }: P & { fallback?: ReactNode }) {
    const [Loaded, setLoaded] = useState(() => here);
    const [failed, setFailed] = useState<{ error: unknown }>();
    useEffect(() => {
      if (Loaded) return;
      let wanted = true;
      preload().then(
        (loaded) => wanted && setLoaded(() => loaded),
        (error) => wanted && setFailed({ error }),
      );
      return () => {
        wanted = false;
      };
    }, [Loaded]);
    if (failed) throw failed.error;
    return Loaded ? <Loaded {...(props as unknown as P)} /> : <Later>{fallback}</Later>;
  };
}

/** macOS's web view has no `requestIdleCallback`. */
const idle = (run: () => void) =>
  "requestIdleCallback" in window ? requestIdleCallback(run, { timeout: 2000 }) : setTimeout(run, 100);

/**
 * Fetches the code of every view while nothing else is going on, one at a time.
 * Only code: nothing is drawn, and no engine starts.
 */
export function preloadWhenIdle() {
  let stopped = false;
  let at = 0;
  const next = () =>
    idle(() => {
      // What is loaded may name more, so the list is read as it grows.
      const preload = all[at++];
      if (stopped || !preload) return;
      // One that cannot be fetched is tried again when it is shown.
      void preload().then(next, next);
    });
  next();
  return () => {
    stopped = true;
  };
}
