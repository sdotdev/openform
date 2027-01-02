// The one twin of the open project. It outlives the panels, so that a run goes on
// while the user moves between them, and pauses when none of them is on screen.

import type { Input, InstanceId, Project, Simulation, WebMethod } from "@openform/contracts";
import { type Frame, type Pace, type Shapes, TwinClient, type WorkerLike } from "@openform/twin";
import { userRuns } from "../checks/first";
import type { Tested } from "../results/sources";
import { controlOf } from "./hands";
import { physical } from "./physical";
import type { Read, TwinSupply } from "./supply";

export interface TwinState {
  simulation: Simulation | undefined;
  speed: number;
  /** A run is being got ready. */
  opening: boolean;
  frame: Frame | undefined;
  pace: Pace | undefined;
  /** The user drives the run: its programmed presses are left out, and it goes on until paused. */
  manual: boolean;
  /** In words, ready to show. */
  error: string | undefined;
  /** The run on screen, once it has reached its end. */
  ended: Ended | undefined;
  /** What the last run found, after a change to the design has ended it. */
  earlier: { seconds: number; problems: string[] } | undefined;
  shapes: Shapes;
  /** Why a part's shape could not be read. */
  unread: Read["failed"];
}

/** How often the words on screen follow a running twin. The 3D view gets every frame. */
const WORDS_EVERY_MS = 100;

const empty = {
  opening: false,
  frame: undefined,
  pace: undefined,
  manual: false,
  error: undefined,
  ended: undefined,
  earlier: undefined,
} as const;

/** A paused twin keeps the computer's memory this long, then its worker ends. */
export const IDLE_MS = 2 * 60 * 1000;
/** The longest step the twin takes at once. */
const LONGEST_STEP = 10;
/** Times closer than this are the same moment. */
const SAME = 1e-6;

/**
 * Everything a run could be made from. Only words that cannot matter are left
 * out, and results of tests, as a run that is saved would else end itself. So
 * a field added later ends a run rather than leaving it stale.
 */
export const made = ({ brief: _brief, requirements: _requirements, tasks: _tasks, ...records }: Project) =>
  JSON.stringify({
    ...records,
    artifacts: records.artifacts.filter(({ kind }) => kind !== "motion" && kind !== "test_report"),
  });

export const jointName = (project: Project, id: string) => project.joints.find((j) => j.id === id)?.name ?? id;

const pieceName = (project: Project, id: string) => project.instances.find((i) => i.id === id)?.name ?? id;

export const heldText = (project: Project, id: string, held: NonNullable<Frame["joints"][string]["held_by"]>) =>
  `${jointName(project, id)} is held by ${held.by === "contact" ? `contact between ${held.with.map((p) => pieceName(project, p)).join(" and ")}` : "its stop"}.`;

/** Everything a run found, in words: electrical problems, clashes and held joints. */
const foundIn = (project: Project, frame: Frame) => [
  ...frame.problems.map((p) => p.text),
  ...(frame.touches ?? []).map((t) => `${t.pieces.map((p) => pieceName(project, p)).join(" touches ")}.`),
  ...Object.entries(frame.joints ?? {}).flatMap(([id, { held_by }]) =>
    held_by ? [heldText(project, id, held_by)] : [],
  ),
];

/** A run that reached its end, and what it was made from. */
export interface Ended {
  project: Project;
  simulation: Simulation;
  frame: Frame;
  tested: Tested;
}

/** A page that the phone asks the board for. */
type WebRequest = { input: "web_request"; method: WebMethod; path: string; body: string };

export class TwinStore {
  #state: TwinState = { ...empty, simulation: undefined, speed: 1, shapes: {}, unread: {} };
  #listeners = new Set<() => void>();
  #frames = new Set<() => void>();
  #project: Project | undefined;
  #made = "";
  #client: TwinClient | undefined;
  /** Goes up when a run is thrown away, so that late answers are ignored. */
  #generation = 0;
  #watchers = 0;
  #told = 0;
  #idle: ReturnType<typeof setTimeout> | undefined;
  /** Where a run taken up again must get back to. Frames before it are not shown. */
  #until = 0;
  /** The agent played this run, so its end is not saved as the user's result. */
  #unsaved = false;
  get unsaved() {
    return (this.#unsaved || this.#done.length > 0) && (this.#state.frame?.seconds ?? 0) > 0;
  }
  /** Counts Pause and Reset, which also call off a start that is still waiting. */
  #stops = 0;
  /** Where the steps asked for so far will end. */
  #stepped = 0;
  /** What a person did to parts, until there is a worker to give it to. */
  #hands: Input[] = [];
  /**
   * What was done to parts in this run, and when, so that a worker opened anew does it again.
   * A run with any of it is no longer the one that the simulation's checks are about.
   */
  #done: { at: number; input: Input }[] = [];
  /** Start was pressed, and nothing has run yet. */
  #asked = false;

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

  /**
   * Takes the records as they are now. A change to them ends the run. One that
   * was only asked for begins with the new records, as nothing has run yet: a
   * part is saved in several writes, and Start may be pressed between two.
   */
  use(project: Project) {
    if (project === this.#project) return;
    const was = this.#project;
    this.#project = project;
    const now = made(project);
    if (now === this.#made) return;
    this.#made = now;
    const asked = this.#asked;
    const { frame } = this.#state;
    // A change ends the run, but what it found is not forgotten.
    const earlier =
      was && frame && frame.seconds > 0
        ? { seconds: frame.seconds, problems: foundIn(was, frame) }
        : this.#state.earlier;
    this.#drop();
    const simulation = project.simulations.find((s) => s.id === this.#state.simulation?.id) ?? project.simulations[0];
    this.#set({ ...empty, earlier, simulation, shapes: {}, unread: {} });
    // The shapes are the design's, whatever run is open: dropping a run does not lose them.
    this.supply.shapes(project).then(
      ({ solids, failed }) => now === this.#made && this.#set({ shapes: solids, unread: failed }),
      (error: unknown) => now === this.#made && this.#set({ error: words(error) }),
    );
    if (asked) void this.start({ unsaved: this.#unsaved });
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
    this.#stepped = 0;
    this.#asked = false;
    this.#done = [];
    this.#end();
  }

  /** Ends the worker. What is on screen stays. */
  #end() {
    clearTimeout(this.#idle);
    this.#client?.close();
    this.#client = undefined;
    userRuns(this, false);
  }

  /** A finished run needs no worker, and a paused one only for a while. */
  #rest(frame: Frame, running: boolean) {
    clearTimeout(this.#idle);
    userRuns(this, running);
    if (running) return;
    // With a part that a person works, it stays a while: to open it again means running it all again.
    const project = this.#project;
    const worked =
      this.#done.length > 0 ||
      this.#hands.length > 0 ||
      project?.instances?.some((i) => controlOf(project, i.id) === "stick");
    if (this.#finished(frame) && !frame.phone && !worked && !this.#state.manual) this.#end();
    else this.#idle = setTimeout(() => this.#end(), IDLE_MS);
  }

  #finished(frame: Frame | undefined) {
    const { simulation } = this.#state;
    return frame !== undefined && simulation !== undefined && frame.seconds >= simulation.seconds - SAME;
  }

  /** The client of an open run, opening one first if there is none. */
  async #open(atItsEnd = false): Promise<TwinClient | undefined> {
    if (this.#client) return this.#client;
    const project = this.#project;
    const { simulation } = this.#state;
    if (!project || !simulation || this.#state.opening) return undefined;
    const generation = this.#generation;
    this.#set({ opening: true, error: undefined });
    try {
      // First, so that a file that changes while the others are read shows.
      const tested = await this.supply.sources(project, simulation);
      const firmware = await this.supply.firmware(project, simulation);
      const { solids: shapes, closeness } = await this.supply.shapes(project);
      if (generation !== this.#generation) return undefined;
      const client: TwinClient = new TwinClient(this.worker(), {
        frame: (frame, pace) => {
          if (client !== this.#client || frame.seconds < this.#until - SAME) return;
          this.#until = 0;
          if (pace.running || frame.seconds > 0) this.#asked = false;
          if (frame.seconds > 0) this.#state = { ...this.#state, earlier: undefined };
          // A person is slower than a run of a few seconds, so with a phone it goes on until it is paused.
          if (pace.running && frame.phone && !this.#state.frame?.phone) client.run(this.#state.speed, "stopped");
          const soon = pace.running && this.#state.pace?.running && performance.now() - this.#told < WORDS_EVERY_MS;
          this.#state = { ...this.#state, opening: false };
          if (soon) {
            this.#state = { ...this.#state, frame, pace };
            for (const listener of this.#frames) listener();
          } else if (
            !pace.running &&
            this.#finished(frame) &&
            !this.#unsaved &&
            !this.#done.length &&
            !this.#state.manual
          ) {
            this.#set({ frame, pace, ended: { project, simulation, frame, tested } });
          } else this.#set({ frame, pace });
          this.#rest(frame, pace.running);
        },
        failed: (message) => {
          if (client !== this.#client) return;
          this.#drop();
          this.#set({ opening: false, pace: undefined, error: message });
        },
      });
      this.#client = client;
      // A run whose worker ended goes on from the same moment, by running up to
      // it again. The same run gives the same result every time.
      const { frame } = this.#state;
      const again = frame && (atItsEnd || this.#state.manual || !this.#finished(frame)) ? frame.seconds : 0;
      this.#until = again;
      const run = this.#state.manual ? { ...simulation, inputs: [] } : simulation;
      client.open({ project, simulation: run, firmware, shapes, closeness, ...physical(project) });
      if (again === 0) this.#done = [];
      let from = 0;
      const runTo = (to: number) => {
        for (let left = to - from; left > SAME; left -= LONGEST_STEP) client.step(Math.min(left, LONGEST_STEP));
        from = to;
      };
      for (const { at, input } of this.#done) {
        runTo(at);
        client.give(input);
      }
      runTo(again);
      if (again === 0) this.#set({ frame: undefined });
      return client;
    } catch (error) {
      if (generation === this.#generation) this.#set({ opening: false, error: words(error) });
      return undefined;
    }
  }

  async start({ unsaved = false } = {}) {
    this.#asked = true;
    this.#unsaved = unsaved;
    const generation = this.#generation;
    const stops = this.#stops;
    const client = await this.#open();
    if (stops !== this.#stops) return;
    if (!client) {
      // It failed. After a change to the records, another start is on its way.
      if (generation === this.#generation && !this.#state.opening) this.#asked = false;
      return;
    }
    const { frame, speed } = this.#state;
    this.#stepped = 0;
    clearTimeout(this.#idle);
    // A run that reached its end starts again from the beginning.
    // With a phone on the board there is no end: it goes on where it is.
    if (this.#finished(frame) && !frame?.phone && !this.#state.manual) {
      this.#done = [];
      client.reset();
    }
    // Nothing may run unseen, so a run asked for just before leaving waits.
    if (this.#watchers > 0) client.run(speed, this.#state.manual || frame?.phone ? "stopped" : "its_end");
  }

  /**
   * Who drives the run: the user, or the run's own programmed presses. Changing it begins the run
   * again, so that the two never mix. A run with nothing programmed has nothing to leave out.
   */
  setManual(manual: boolean) {
    if (manual === this.#state.manual) return;
    if (this.#state.simulation?.inputs.length) {
      this.#drop();
      this.#set({ ...empty, manual });
    } else this.#set({ manual });
  }

  /** The user is at a product's app: theirs to drive, and running. */
  async takeOver() {
    this.setManual(true);
    if (!this.#state.pace?.running) await this.start({ unsaved: true });
  }

  /** Text that arrives at a board from outside. Nothing takes it while no run is open. */
  say(instance_id: InstanceId, text: string) {
    this.#client?.give({ input: "serial", instance_id, text });
  }

  /** What a person does on the phone, which is on the Wi-Fi of the run's board. */
  phone(input: { input: "join_wifi"; password: string } | WebRequest) {
    const instance_id = this.#state.simulation?.boards[0]?.instance_id;
    if (!instance_id) return;
    this.#client?.give({ ...input, instance_id });
    // The board only answers while it runs.
    if (!this.#state.pace?.running) void this.start();
  }

  /**
   * What a person does to a part: a stick pushed, a button held, a knob turned. Only in a run that
   * was started, which then goes on past its end until it is paused, as the part may be held.
   */
  async act(input: Input) {
    if (!this.#state.frame) return;
    // While a worker is opened, the first of these calls holds all that follow.
    if (this.#hands.push(input) > 1) return;
    const client = await this.#open(true);
    for (const held of this.#hands.splice(0)) {
      if (!client) continue;
      this.#done.push({ at: this.#state.frame?.seconds ?? 0, input: held });
      client.give(held);
    }
    if (this.#watchers > 0) client?.run(this.#state.speed, "stopped");
  }

  pause() {
    this.#asked = false;
    this.#stops += 1;
    this.#client?.pause();
  }

  /** Whether the run on screen is one that the user began. */
  #usersRun() {
    const moved = (this.#state.frame?.seconds ?? 0) > 0;
    return !this.#unsaved && (moved || this.#asked || this.#stepped > 0 || this.#state.pace?.running === true);
  }

  /**
   * What the agent asks of the run. A run of the user's is touched only with
   * their yes: `false` says that it is needed. A run that the agent begins is
   * never saved, and one of the user's that goes on stays theirs.
   */
  forAgent(run: "play" | "pause" | "reset", yes: boolean): boolean {
    const users = this.#usersRun();
    if (users && !yes) return false;
    if (run === "pause") this.pause();
    else if (run === "reset") this.reset();
    else {
      // A run that the agent begins is the programmed one.
      if (!users) this.setManual(false);
      void this.start({ unsaved: !users || this.#finished(this.#state.frame) });
    }
    return true;
  }

  /** Goes no further than the end of the run. */
  async step(seconds: number) {
    this.#unsaved = false;
    if (this.#finished(this.#state.frame)) return;
    const client = await this.#open();
    const { simulation, frame } = this.#state;
    if (!client || !simulation) return;
    const from = Math.max(frame?.seconds ?? 0, this.#until, this.#stepped);
    const by = Math.min(seconds, simulation.seconds - from);
    if (by <= SAME) return;
    this.#stepped = from + by;
    clearTimeout(this.#idle);
    client.step(by);
  }

  /** Leaves the mark of who began the run: its last frame may still be on the way. */
  reset() {
    this.#asked = false;
    this.#stops += 1;
    this.#stepped = 0;
    this.#until = 0;
    this.#done = [];
    // With nothing programmed there is no demo to choose, so the next run is an ordinary one.
    const manual = this.#state.manual && !!this.#state.simulation?.inputs.length;
    // With no worker there is nothing to reset but what is on screen.
    this.#set(this.#client ? { error: undefined, earlier: undefined, manual } : { ...empty, manual });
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
        // Sent even before a first running frame, or a run asked for while the
        // simulator was still loading would go on unseen.
        if (this.#watchers === 0) this.pause();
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
