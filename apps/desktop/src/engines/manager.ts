// What the engine screens need from the app. The engine manager (1.7) is not
// built yet and the contracts have nothing for it, so these shapes are the
// screen's proposal, and nothing is shown. The browser tests put a stand-in here.

export interface Engine {
  id: string;
  name: string;
  version: string;
  /** The licence's name, such as "GPL-3.0". */
  licence: string;
  /** Where it comes from. */
  source: string;
  downloadBytes: number;
  installedBytes: number;
  /**
   * `wanted` means that a project needs it and the user has not been asked yet.
   * `installed` engines may be running; the manager stops them by itself.
   */
  state: "absent" | "wanted" | "downloading" | "installed" | "failed";
  /** How much has arrived, while it downloads or after it was stopped. */
  receivedBytes: number;
  /** Why it failed, and what to do. */
  problem: string | undefined;
}

export interface Engines {
  list: readonly Engine[];
  /** What openform's caches take on disk. */
  cacheBytes: number;
}

export interface EnginesManager {
  /** There is an engine manager. */
  runs: boolean;
  get(): Engines;
  subscribe(changed: () => void): () => void;
  /** Downloads it, or carries on with a download that was stopped. */
  install(id: string): Promise<void>;
  /** The user said "not now". Ask again when a project needs it again. */
  decline(id: string): Promise<void>;
  /** Stops a download and keeps what has arrived. */
  cancel(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Engines, caches, settings and saved secrets. Projects stay. */
  removeEverything(): Promise<void>;
}

const none: Engines = { list: [], cacheBytes: 0 };
const notYet = async () => {
  throw new Error("This openform has no engine manager.");
};

export const link: EnginesManager = {
  runs: false,
  get: () => none,
  subscribe: () => () => {},
  install: notYet,
  decline: notYet,
  cancel: notYet,
  remove: notYet,
  removeEverything: notYet,
};
