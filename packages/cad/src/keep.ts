/** Something that lives in the engine's memory, which JavaScript does not clean up by itself. */
export interface Held {
  delete(): void;
  isDeleted?(): boolean;
}

/**
 * Frees everything that a job made, also after an error.
 *
 * replicad leaves that to the browser's own clean-up, which may never come. It
 * tells a `FinalizationRegistry` what it made, so it is given this one.
 */
export class Keep {
  readonly #held = new Set<Held>();
  /** The most that a job may hold. Each also takes a few hundred bytes of JavaScript, which nothing else limits. */
  most = Number.POSITIVE_INFINITY;
  /** Whether a job wanted more than that. */
  over = false;

  /** Hands back what it is given, and frees it at the end of the job. */
  readonly it = <T extends Held>(made: T): T => {
    this.#held.add(made);
    if (this.#held.size > this.most) {
      this.over = true;
      throw new RangeError("The CAD engine may not hold more shapes.");
    }
    return made;
  };

  /** Runs `load` while `FinalizationRegistry` stands for this one. */
  async instead<T>(load: () => Promise<T>): Promise<T> {
    const keep = this;
    const native = globalThis.FinalizationRegistry;
    class Registry {
      register(_: object, held: unknown) {
        if (typeof (held as Held | undefined)?.delete === "function") keep.it(held as Held);
      }
      unregister(held: unknown) {
        return keep.#held.delete(held as Held);
      }
    }
    globalThis.FinalizationRegistry = Registry as unknown as FinalizationRegistryConstructor;
    try {
      return await load();
    } finally {
      globalThis.FinalizationRegistry = native;
    }
  }

  /** Frees all of it. The next job may be one without a limit. */
  free() {
    this.most = Number.POSITIVE_INFINITY;
    const all = [...this.#held].reverse();
    this.#held.clear();
    for (const held of all) {
      try {
        if (!held.isDeleted?.()) held.delete();
      } catch {
        // It was freed with something else.
      }
    }
  }
}
