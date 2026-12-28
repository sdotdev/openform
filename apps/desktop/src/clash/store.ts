// Looks for a fix for one clash, writes the one that the user said yes to, and
// takes it back again. One for each open project's twin.
import type { CommandError, InstanceId, Project, ProjectRecord, RecordRef } from "@openform/contracts";
import { type Fix, type Fixes, type Frame, proposed, TwinClient } from "@openform/twin";
import type { Mesh } from "../cad/files";
import type { Remedy } from "../guide/blocks";
import { today } from "../materials/words";
import { made, type TwinStore } from "../twin/store";
import { askedSizes, findSizes, type Offer, type Shaper, type SizeChange } from "./sizes";

export interface FixState {
  /** The two pieces that this is about. */
  pieces: [InstanceId, InstanceId] | undefined;
  looking: boolean;
  /** What the search does now, and when it began, by the clock of the page. */
  doing: { text: string; since: number } | undefined;
  found: Found | undefined;
  /** Shown in 3D with this change, though nothing is written yet. */
  preview: { fix: Offer; places: Frame["places"]; meshes: Record<string, Mesh> } | undefined;
  /** The change that was written, with the records as they were and as they are now. */
  applied: { text: string; before: ProjectRecord[]; after: ProjectRecord[]; size?: SizeChange } | undefined;
  writing: boolean;
  problem: CommandError | string | undefined;
  /** Why the change that an AI asked for is no use, for the AI to read. */
  failed: string | undefined;
}

export interface Found {
  fixes: Offer[];
  /** Why there is no fix that works. */
  none?: string;
  /** What was or was not tried of other sizes. */
  sizes: string;
}

/** The open project, as the session holds it. */
export interface Records {
  read(): Project | undefined;
  write(records: ProjectRecord[]): Promise<CommandError | undefined>;
}

const nothing: FixState = {
  pieces: undefined,
  looking: false,
  doing: undefined,
  found: undefined,
  preview: undefined,
  applied: undefined,
  writing: false,
  problem: undefined,
  failed: undefined,
};

const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const refOf = ({ record, value }: ProjectRecord) => ({ record, id: (value as { id: string }).id }) as RecordRef;

/** Which pieces and joints these are about, as the project has them now. One that is not there is left out. */
export const asNow = (project: Project, all: RecordRef[]) =>
  all.flatMap((ref): ProjectRecord[] => {
    if (ref.record === "instance") {
      const value = project.instances.find((i) => i.id === ref.id);
      return value ? [{ record: "instance", value }] : [];
    }
    if (ref.record === "joint") {
      const value = project.joints.find((j) => j.id === ref.id);
      return value ? [{ record: "joint", value }] : [];
    }
    return [];
  });

/** Whoever wrote them, the fields may come in another order. */
export const same = (one: ProjectRecord[], two: ProjectRecord[]) => {
  const sorted = (_: string, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value;
  return JSON.stringify(one, sorted) === JSON.stringify(two, sorted);
};

const sameSizes = (one: SizeChange["after"], two: SizeChange["after"]) =>
  Object.keys({ ...one, ...two }).every((id) => one[id] === two[id]);

/** What an AI asked for does not fit this project. */
class Refused extends Error {}

interface Tools {
  project: Project;
  client: TwinClient;
  tell: (text: string) => void;
  stop: AbortSignal;
}

type SizeArgs = [Project, [InstanceId, InstanceId], TwinClient, (text: string) => void, AbortSignal];
type Sizes = Awaited<ReturnType<typeof findSizes>> & { problem?: string };

const said = new Intl.ListFormat("en", { type: "conjunction" });

/** Another size comes first, because a part that only moves may have nothing to hold it. */
function withSizes({ fixes, none }: Fixes, { offers, tried, problem }: Sizes): Found {
  const all: Offer[] = [...offers, ...fixes].sort((a, b) => Number(b.works) - Number(a.works));
  const works = all.some((fix) => fix.works);
  const sizes = problem
    ? `openform could not try other sizes. ${problem}`
    : !tried.length
      ? "Another size of one of the two can help too. openform can only try sizes of parts that are made by code."
      : offers.some((offer) => offer.works)
        ? ""
        : `openform also tried the sizes of ${said.format(tried)}, one at a time and within their limits. None is enough by itself.`;
  return { fixes: all, sizes, ...(!works && none !== undefined && { none }) };
}

export class FixStore {
  #state = nothing;
  #listeners = new Set<() => void>();
  #client: TwinClient | undefined;
  #stop: AbortController | undefined;
  /** Goes up when a search is thrown away, so that late answers are ignored. */
  #search = 0;
  /** What the project was when the search began. */
  #from: Project | undefined;
  /** The run that it was tried in. */
  #run: string | undefined;

  constructor(
    readonly twin: TwinStore,
    readonly records: Records,
    /** Nothing when the CAD work is not there, and then no sizes are tried. */
    readonly shaper: () => Promise<Shaper | undefined> = async () => undefined,
  ) {
    // What was tried in one run says nothing of another.
    twin.subscribe(() => {
      const { looking, found } = this.#state;
      if ((looking || found) && twin.getState().simulation?.id !== this.#run) this.#throwAway("Another run was chosen");
    });
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #set(change: Partial<FixState>) {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  /** Looks for changes that help. */
  look(pieces: [InstanceId, InstanceId]) {
    return this.#work(pieces, async ({ project, client, tell, stop }) => {
      const moves = await client.findFixes(pieces, today(), tell);
      return withSizes(moves, await this.#sizes(project, pieces, client, tell, stop));
    });
  }

  /**
   * Tries the change that an AI asks for. It becomes an offer like openform's
   * own, and nothing is written before the user says yes.
   */
  async propose(asked: Remedy) {
    const { pieces } = asked;
    await this.#work(pieces, async ({ project, client, tell, stop }) => {
      const missing = pieces.find((id) => !project.instances.some((i) => i.id === id));
      if (missing !== undefined) throw new Refused(`There is no piece "${missing}".`);
      let size: SizeChange | undefined;
      let fix: Fix;
      if (asked.sizes.length) {
        tell("Making the part with the new sizes.");
        const shaper = await this.shaper();
        stop.throwIfAborted();
        if (!shaper) throw new Error("The CAD work is not there, so openform cannot make the part.");
        const made = await askedSizes(project, asked, shaper, stop);
        if ("wrong" in made) throw new Refused(made.wrong);
        size = made.size;
        tell(`Trying in a run: ${made.change.text}`);
        fix = await client.tryChange(pieces, made.change, made.resized);
      } else {
        const change = proposed(
          project,
          {
            moves: asked.moves.map(({ piece, to }) => ({ id: piece, to })),
            stops: asked.stops.map(({ joint, ...ends }) => ({ id: joint, ...ends })),
          },
          { supplied_by: "agent", obtained: "estimate", source: "Asked for in the chat", date: today() },
        );
        if ("wrong" in change) throw new Refused(change.wrong);
        tell(`Trying in a run: ${change.text}`);
        fix = await client.tryChange(pieces, change);
      }
      return { fixes: [{ ...fix, ...(size && { size }) }], sizes: "" };
    });
    const [fix] = this.#state.found?.fixes ?? [];
    if (fix && !fix.works && this.#state.pieces === pieces)
      this.#set({ failed: `${fix.text} In a run of ${fix.tried.seconds} s with it: ${fix.why_not}` });
  }

  /** Works in a worker of its own, so that the run on screen stays as it is. */
  async #work(pieces: [InstanceId, InstanceId], find: (tools: Tools) => Promise<Found>) {
    this.stop();
    const project = this.records.read();
    const { simulation } = this.twin.getState();
    if (!project || !simulation) return;
    const search = this.#search;
    const mine = () => search === this.#search;
    this.#from = project;
    this.#run = simulation.id;
    // Two runs at once would make both slow.
    this.twin.pause();
    const since = performance.now();
    this.#set({ ...nothing, pieces, looking: true, doing: { text: "Getting the run ready.", since } });
    try {
      const firmware = await this.twin.supply.firmware(project, simulation);
      const { solids: shapes, closeness } = await this.twin.supply.shapes(project);
      if (!mine()) return;
      const stop = new AbortController();
      this.#stop = stop;
      const tell = (text: string) => mine() && this.#set({ doing: { text, since } });
      const found = await new Promise<Found>((done, failed) => {
        const client = new TwinClient(this.twin.worker(), {
          frame: () => {},
          failed: (message) => failed(new Error(message)),
        });
        this.#client = client;
        client.open({ project, simulation, firmware, shapes, closeness });
        find({ project, client, tell, stop: stop.signal }).then(done, failed);
      });
      if (mine()) this.#set({ looking: false, doing: undefined, found });
    } catch (error) {
      const refused = error instanceof Refused;
      if (mine())
        this.#set({
          looking: false,
          doing: undefined,
          problem: refused ? `This change cannot be tried. ${error.message}` : words(error),
          failed: refused ? error.message : undefined,
        });
    } finally {
      if (mine()) this.#end();
    }
  }

  /** What came of other sizes. When they cannot be tried, the other changes still count. */
  async #sizes(...[project, pieces, client, tell, stop]: SizeArgs) {
    try {
      const shaper = await this.shaper();
      stop.throwIfAborted();
      return shaper ? await findSizes(project, pieces, shaper, client, tell, stop) : { offers: [], tried: [] };
    } catch (error) {
      stop.throwIfAborted();
      return { offers: [], tried: [], problem: words(error) };
    }
  }

  #end() {
    this.#stop?.abort();
    this.#stop = undefined;
    this.#client?.close();
    this.#client = undefined;
  }

  /** What was found for the product as it was is no use for another. */
  changed(project: Project) {
    const { looking, found } = this.#state;
    if (this.#state.writing || !(looking || found) || !this.#from || made(project) === made(this.#from)) return;
    this.#throwAway("The project changed");
  }

  #throwAway(why: string) {
    this.stop();
    this.#set({ problem: `${why}, so openform threw away the changes that it had tried. Look again.` });
  }

  /** Throws away the search and what it found. A change that was written stays written. */
  stop() {
    this.#search += 1;
    this.#end();
    if (this.#state !== nothing) this.#set(nothing);
  }

  /** Shows where the pieces would be, or stops showing it. */
  preview(fix: Offer | undefined) {
    if (!fix) return this.#set({ preview: undefined });
    const places: Frame["places"] = {};
    for (const record of fix.records) {
      if (record.record !== "instance" || record.value.place.state !== "known") continue;
      const { at_mm, turn } = record.value.place;
      places[record.value.id] = { at_mm, turn };
    }
    const { size } = fix;
    this.#set({ preview: { fix, places, meshes: size ? { [size.part_id]: size.mesh } : {} } });
  }

  /** Writes the change, and runs again with it. */
  async apply(fix: Offer) {
    const project = this.records.read();
    if (!project || this.#state.writing) return;
    const { size } = fix;
    if (size) {
      const now = await this.#sizesNow(size);
      if (this.#state.writing || !now) return;
      if (!sameSizes(now, size.before)) {
        this.#set({ problem: "The sizes of this part were changed since. Look again." });
        return;
      }
      if (!(await this.#resize(size, size.after))) return;
      this.#set({
        found: undefined,
        preview: undefined,
        failed: undefined,
        applied: { text: fix.text, before: [], after: [], size },
      });
      this.#again();
      return;
    }
    const before = asNow(project, fix.records.map(refOf));
    if (!(await this.#write(fix.records))) return;
    this.#set({
      found: undefined,
      preview: undefined,
      failed: undefined,
      applied: { text: fix.text, before, after: fix.records },
    });
    this.#again();
  }

  /** Puts back what the change replaced, unless somebody has changed it since. */
  async undo() {
    const { applied } = this.#state;
    const project = this.records.read();
    if (!applied || !project || this.#state.writing) return;
    const { size } = applied;
    const now = size && (await this.#sizesNow(size));
    if (this.#state.writing) return;
    if (size ? !now || !sameSizes(now, size.after) : !same(asNow(project, applied.after.map(refOf)), applied.after)) {
      this.#set({ problem: "This was changed again since, so openform did not undo it. Change it back by hand." });
      return;
    }
    if (size) {
      if (await this.#resize(size, size.before)) this.stop();
      return;
    }
    if (await this.#write(applied.before)) this.stop();
  }

  async #sizesNow({ part_id }: SizeChange) {
    try {
      return await (await this.shaper())?.saved(part_id);
    } catch (error) {
      this.#set({ problem: words(error) });
      return undefined;
    }
  }

  async #resize({ part_id }: SizeChange, sizes: SizeChange["after"]) {
    this.#set({ writing: true, problem: undefined });
    const shaper = await this.shaper();
    const problem = shaper ? await shaper.save(part_id, sizes) : "The project was closed.";
    this.#set({ writing: false, problem });
    return problem === undefined;
  }

  async #write(records: ProjectRecord[]) {
    this.#set({ writing: true, problem: undefined });
    const problem = await this.records.write(records);
    this.#set({ writing: false, problem });
    return problem === undefined;
  }

  #again() {
    const project = this.records.read();
    if (!project) return;
    // The panels hand the project over only once they are drawn again.
    this.twin.use(project);
    void this.twin.start();
  }
}

const all = new WeakMap<TwinStore, FixStore>();

/** Ends a search that is still going when its project is closed. */
export const stopFixes = (twin: TwinStore) => all.get(twin)?.stop();

export function fixesOf(twin: TwinStore, records: Records, shaper?: () => Promise<Shaper | undefined>) {
  let found = all.get(twin);
  if (!found) {
    found = new FixStore(twin, records, shaper);
    all.set(twin, found);
  }
  return found;
}
