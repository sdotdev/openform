import type { Project } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import type { TwinStore } from "./store";

const NAMED = /^(camera|webcam)\b|\b(camera|webcam)$/i;
const HOLDS = /mount|holder|cover|case|bracket|cable|board/i;

/** The places that a product can be used in, as a simulated camera sees them. */
export const SCENES = ["office", "workshop", "home", "outdoors"] as const;
export type SceneName = (typeof SCENES)[number];

/** The product's cameras, each with the place it is used in: its part's `scene`, or a desk in an office. */
export function cameras(project: Project) {
  // The library's camera by what it is, as its name says "board". One made for the product by its name.
  const parts = new Map(project.parts.map((p) => [p.id, p.settings]));
  return project.instances.flatMap((i) => {
    const { library, scene } = parts.get(i.part_id) ?? {};
    const sold = library?.kind === "word" && library.value.startsWith("camera-");
    if (!sold && !(NAMED.test(i.name) && !HOLDS.test(i.name))) return [];
    const said = scene?.kind === "word" ? SCENES.find((s) => s === scene.value) : undefined;
    return [{ id: i.id, name: i.name, scene: said ?? SCENES[0] }];
  });
}

export interface Picture {
  id: string;
  name: string;
  canvas: HTMLCanvasElement;
}

/** What a project's cameras see now. It is drawn by one place and shown by others. */
export class Feed {
  pictures: readonly Picture[] = [];
  /** Goes up with each new set of pictures. */
  version = 0;
  /** Places that are shown in place of the run's, as while a joint is dragged. */
  held: Frame["places"] | undefined;
  readonly #on = new Set<() => void>();
  readonly #holding = new Set<() => void>();

  show(pictures: readonly Picture[]) {
    this.pictures = pictures;
    this.version += 1;
    for (const hear of this.#on) hear();
  }

  hold(held: Frame["places"] | undefined) {
    this.held = held;
    for (const hear of this.#holding) hear();
  }

  watch = (hear: () => void) => {
    this.#on.add(hear);
    return () => void this.#on.delete(hear);
  };

  whenHeld = (hear: () => void) => {
    this.#holding.add(hear);
    return () => void this.#holding.delete(hear);
  };
}

const feeds = new WeakMap<TwinStore, Feed>();
export function feedOf(store: TwinStore): Feed {
  const feed = feeds.get(store) ?? new Feed();
  feeds.set(store, feed);
  return feed;
}
