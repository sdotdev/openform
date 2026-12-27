/**
 * A map that never changes itself: `with` and `without` give a new one. Adding to a copied `Map` takes longer the more it holds, so a long run
 * would slow down. This keeps a few layers of growing size and joins two when
 * they are about equal, so each entry is copied only a handful of times.
 */
export class Grow<K, V> {
  /** Largest first. */
  readonly layers: readonly ReadonlyMap<K, V | undefined>[];
  /** How many entries, if no key was given twice or taken out. */
  readonly size: number;

  constructor(layers: readonly ReadonlyMap<K, V | undefined>[] = []) {
    this.layers = layers;
    this.size = layers.reduce((sum, layer) => sum + layer.size, 0);
  }

  get(key: K): V | undefined {
    return this.layers.findLast((layer) => layer.has(key))?.get(key);
  }

  with(key: K, value: V): Grow<K, V> {
    return this.#put(key, value);
  }

  without(key: K): Grow<K, V> {
    return this.get(key) === undefined ? this : this.#put(key, undefined);
  }

  /** Nothing stands for a removed entry, until it reaches the lowest layer. */
  #put(key: K, value: V | undefined): Grow<K, V> {
    const layers = [...this.layers];
    let top = new Map([[key, value]]);
    for (let next = layers.at(-1); next && next.size <= top.size; next = layers.at(-1)) {
      top = new Map([...next, ...top]);
      layers.pop();
    }
    if (!layers.length) for (const [k, v] of top) if (v === undefined) top.delete(k);
    return new Grow([...layers, top]);
  }

  values(): V[] {
    const all = new Map(this.layers.flatMap((layer) => [...layer]));
    return [...all.values()].filter((v) => v !== undefined);
  }

  /** The last keys to be added, oldest first. */
  newest(count: number): K[] {
    const keys: K[] = [];
    for (let i = this.layers.length - 1; i >= 0 && keys.length < count; i--)
      keys.unshift(...[...(this.layers[i] as ReadonlyMap<K, V | undefined>).keys()].slice(keys.length - count));
    return keys;
  }
}

/** Names in the order they first came up, each once. */
export type Names = Grow<string, true>;
export const addNames = (names: Names, more: readonly string[]): Names =>
  more.reduce((all, name) => (all.get(name) ? all : all.with(name, true)), names);
