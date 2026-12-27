// The one twin of the open project. It outlives the panels, so that a run goes on
// while the user moves between them, and pauses when none of them is on screen.
import type { Project, Simulation } from "@openform/contracts";
import { type Frame, type Pace, type Shapes, TwinClient, type WorkerLike } from "@openform/twin";
import type { TwinSupply } from "./supply";

export interface TwinState {
  simulation: Simulation | undefined;
  speed: number;
  /** A run is being got ready. */
  opening: boolean;
  frame: Frame | undefined;
  pace: Pace | undefined;
  /** In words, ready to show. */
  error: string | undefined;
  shapes: Shapes;
}

/** How often the words on screen follow a running twin. The 3D view gets every frame. */
const WORDS_EVERY_MS = 100;

const empty = { opening: false, frame: undefined, pace: undefined, error: undefined } as const;

/** The records a run is made from. Editing the brief must not end a run. */
const made = ({ parts, instances, joints, wires, simulations }: Project) =>
  JSON.stringify([parts, instances, joints, wires, simulations]);

export class TwinStore {
  #state: TwinState = { ...empty, simulation: undefined, speed: 1, shapes: {} };
  #listeners = new Set<() => void>();
  #frames = new Set<() => void>();
  #project: Project | undefined;
  #made = "";
  #client: TwinClient | undefined;
  /** Goes up when a run is thrown away, so that late answers are ignored. */
  #generation = 0;
  #watchers = 0;
  #told = 0;

  constructor(
    readonly supply: TwinSupply,
    readonly worker: () => WorkerLike,
  ) {}

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Called for every frame, for drawing. */
  onFrame(listener: () => void) {
    this.#frames.add(listener);
    return () => void this.#frames.delete(listener);
  }

  #set(change: Partial<TwinState>) {
    this.#state = { ...this.#state, ...change };
    this.#told = performance.now();
    for (const listener of this.#listeners) listener();
    for (const listener of this.#frames) listener();
  }

  /** Takes the records as they are now. A change to them ends the run. */
  use(project: Project) {
    if (project === this.#project) return;
    this.#project = project;
    const now = made(project);
    if (now === this.#made) return;
    this.#made = now;
    this.#drop();
    const simulation = project.simulations.find((s) => s.id === this.#state.simulation?.id) ?? project.simulations[0];
    this.#set({ ...empty, simulation, shapes: {} });
    const generation = this.#generation;
    this.supply.shapes(project).then(
      (shapes) => generation === this.#generation && this.#set({ shapes }),
      (error: unknown) => generation === this.#generation && this.#set({ error: words(error) }),
    );
  }

  choose(id: string) {
    const simulation = this.#project?.simulations.find((s) => s.id === id);
    if (!simulation || simulation === this.#state.simulation) return;
    this.#drop();
    this.#set({ ...empty, simulation });
    // The shapes may still have been on their way.
    this.#made = "";
    const project = this.#project;
    this.#project = undefined;
    if (project) this.use(project);
  }

  #drop() {
    this.#generation += 1;
    this.#client?.close();
    this.#client = undefined;
  }

  /** The client of an open run, opening one first if there is none. */
  async #open(): Promise<TwinClient | undefined> {
    if (this.#client) return this.#client;
    const project = this.#project;
    const { simulation } = this.#state;
    if (!project || !simulation || this.#state.opening) return undefined;
    const generation = this.#generation;
    this.#set({ opening: true, error: undefined });
    try {
      const firmware = await this.supply.firmware(project, simulation);
      const shapes = await this.supply.shapes(project);
      if (generation !== this.#generation) return undefined;
      const client: TwinClient = new TwinClient(this.worker(), {
        frame: (frame, pace) => {
          if (client !== this.#client) return;
          const soon = pace.running && this.#state.pace?.running && performance.now() - this.#told < WORDS_EVERY_MS;
          this.#state = { ...this.#state, opening: false };
          if (!soon) return this.#set({ frame, pace });
          this.#state = { ...this.#state, frame, pace };
          for (const listener of this.#frames) listener();
        },
        failed: (message) => {
          if (client !== this.#client) return;
          this.#drop();
          this.#set({ opening: false, pace: undefined, error: message });
        },
      });
      this.#client = client;
      client.open({ project, simulation, firmware, shapes });
      return client;
    } catch (error) {
      if (generation === this.#generation) this.#set({ opening: false, error: words(error) });
      return undefined;
    }
  }

  async start() {
    const client = await this.#open();
    if (!client) return;
    const { frame, simulation, speed } = this.#state;
    // A run that reached its end starts again from the beginning.
    if (frame && simulation && frame.seconds >= simulation.seconds) client.reset();
    // Nothing may run unseen, so a run asked for just before leaving waits.
    if (this.#watchers > 0) client.run(speed);
  }

  pause() {
    this.#client?.pause();
  }

  async step(seconds: number) {
    (await this.#open())?.step(seconds);
  }

  reset() {
    // After a failed run there is nothing to reset but what is on screen.
    this.#set(this.#client ? { error: undefined } : { ...empty });
    this.#client?.reset();
  }

  setSpeed(speed: number) {
    this.#client?.setSpeed(speed);
    this.#set({ speed });
  }

  /** A panel that shows the twin is on screen until the returned call. */
  watch() {
    this.#watchers += 1;
    return () => {
      this.#watchers -= 1;
      // Moving a panel takes it off and puts it back, so this waits a moment.
      setTimeout(() => {
        if (this.#watchers === 0 && this.#state.pace?.running) this.pause();
      }, 100);
    };
  }

  dispose() {
    this.#drop();
    this.#made = "";
    this.#project = undefined;
  }
}

const words = (error: unknown) => (error instanceof Error ? error.message : String(error));
