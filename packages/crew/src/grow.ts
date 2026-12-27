/**
 * A map that only gains entries, and never changes itself: `with` gives a new
 * one. Adding to a copied `Map` takes longer the more it holds, so a long run
 * would slow down. This keeps a few layers of growing size and joins two when
 * they are about equal, so each entry is copied only a handful of times.
 */
export class Grow<K, V> {
  /** Largest first. */
  readonly layers: readonly ReadonlyMap<K, V>[];
  /** How many entries, if no key was given twice. */
  readonly size: number;

  constructor(layers: readonly ReadonlyMap<K, V>[] = []) {
    this.layers = layers;
    this.size = layers.reduce((sum, layer) => sum + layer.size, 0);
  }

  get(key: K): V | undefined {
    return this.layers.findLast((layer) => layer.has(key))?.get(key);
  }

  with(key: K, value: V): Grow<K, V> {
    const layers = [...this.layers];
    let top = new Map([[key, value]]);
    for (let next = layers.at(-1); next && next.size <= top.size; next = layers.at(-1)) {
      top = new Map([...next, ...top]);
      layers.pop();
    }
    return new Grow([...layers, top]);
  }

  /** The last keys to be added, oldest first. */
  newest(count: number): K[] {
    const keys: K[] = [];
    for (let i = this.layers.length - 1; i >= 0 && keys.length < count; i--)
      keys.unshift(...[...(this.layers[i] as ReadonlyMap<K, V>).keys()].slice(keys.length - count));
    return keys;
  }
}

/** Names in the order they first came up, each once. */
export type Names = Grow<string, true>;
export const addNames = (names: Names, more: readonly string[]): Names =>
  more.reduce((all, name) => (all.get(name) ? all : all.with(name, true)), names);
