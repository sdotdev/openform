// The CAD work of the open project: it opens the user's files, makes parts of
// them, and reads what was made before. It outlives the panels, so that a file
// goes on opening while the user looks at something else.
import { CadClient, CadProblem, type CadWorker, type Made, type Opened } from "@openform/cad";
import {
  type Artifact,
  type ArtifactRef,
  type Command,
  type CommandError,
  type Instance,
  type Material,
  newCommandId,
  type Part,
  type Process,
  type Project,
  type SourceAt,
  type StoredFile,
} from "@openform/contracts";
import type { Session } from "../session";
import {
  fileName,
  filesOf,
  folderOf,
  freeFolder,
  fromBase64,
  type Mesh,
  madeFiles,
  type PartFiles,
  type Point,
  readShape,
  readSource,
  refOf,
  type ShapeFile,
  type SourceFile,
  safeName,
  sourceFiles,
  stem,
  unpackView,
} from "./files";

/** What only the user can say about a file. */
export interface Question {
  /** Set when the file does not name its unit: how large it is, in that unit. */
  size: Point | undefined;
  /** Set when it holds several named parts. */
  parts: { name: string; bodies: number[]; size_mm: Point | null }[] | undefined;
}

export interface Answer {
  unit_mm?: number;
  bodies?: number[];
}

export interface Work {
  file: string;
  step: "reading" | "measuring" | "asking" | "making" | "saving";
  /** When this file was begun, by `performance.now()`. */
  since: number;
  question?: Question;
}

/** What came of the last file. */
export type News = { good: true; partId: string; text: string } | { good: false; text: string };

/** The shape of a part, as far as it has been read. */
export type Shape = { read: "done"; shape: ShapeFile; late: boolean } | { read: "failed"; why: string };

export interface CadState {
  work: Work | undefined;
  /** Files that wait their turn. */
  waiting: number;
  news: News | undefined;
  /** By part. One that is missing is still being read. */
  shapes: Record<string, Shape>;
}

/** In seconds. A large file with hundreds of bodies takes a minute or more. */
const OPEN_S = 300;
const MAKE_S = 900;
/** The app takes 2 GB while it opens an STL file of 50 MB, and 3.6 GB for 100 MB. That is too much for a computer with 8 GB. */
const MOST_BYTES = 50 * 2 ** 20;
/** Room between parts that stand side by side, in mm. */
const GAP = 20;

const NO_MATERIAL = "No material has been chosen yet.";

export const today = () => new Date().toLocaleDateString("sv-SE");

const words = (error: CommandError) => `${error.message} ${error.next_step}`.trim();
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The core said no, in words that are ready to show. */
class Refusal extends Error {}

export class Cad {
  #state: CadState = { work: undefined, waiting: 0, news: undefined, shapes: {} };
  readonly #listeners = new Set<() => void>();
  readonly #client: CadClient;
  readonly #queue: { file: File; into: string | undefined }[] = [];
  /** Each file of each version is read once, and kept while it is the current one. */
  readonly #read = new Map<string, Promise<unknown>>();
  #stop: AbortController | undefined;
  #answer: ((answer: Answer) => void) | undefined;
  #seen: Project | undefined;
  #closed = false;
  readonly #deafen: () => void;

  constructor(
    readonly session: Session,
    worker: () => CadWorker,
  ) {
    this.#client = new CadClient(worker);
    this.#deafen = session.subscribe(() => void this.#look());
    void this.#look();
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #set(change: Partial<CadState>) {
    if (this.#closed) return;
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  close() {
    this.#closed = true;
    this.#queue.length = 0;
    this.#stop?.abort();
    this.#deafen();
    this.#client.close();
    this.#read.clear();
  }

  // Opening files

  /** Opens files one after another. With `into`, the file takes the place of the one that the part came from. */
  open(files: readonly File[], into?: string) {
    if (this.#opened().access.mode !== "read_write") {
      this.#set({ news: { good: false, text: "This project is read only, so no part can be added to it." } });
      return;
    }
    this.#queue.push(...files.map((file) => ({ file, into })));
    this.#set({ waiting: this.#queue.length, ...(!this.#state.work && { news: undefined }) });
    if (!this.#state.work) void this.#next();
  }

  /** Leaves the file that is being opened, and those that wait. */
  stop() {
    this.#queue.length = 0;
    this.#set({ waiting: 0 });
    this.#stop?.abort();
  }

  answer(answer: Answer) {
    this.#answer?.(answer);
  }

  forget() {
    this.#set({ news: undefined });
  }

  /** Makes a part's shape again from the file that is kept. */
  again(partId: string) {
    const { cad, artifact } = this.files(partId).source ?? {};
    if (!cad || !artifact || this.#state.work) return Promise.resolve();
    return this.#do(cad.path.slice(cad.path.lastIndexOf("/") + 1), async (stop) => {
      // Asked before the file is read: if it changes meanwhile, the shape is out of date, and says so.
      const from = await this.#sourceAt(artifact.id);
      const said = await this.#sourceOf(partId);
      const bytes = await this.#bytes(refOf(artifact), cad);
      this.#step("making");
      const made = await this.#make(bytes, said, stop);
      this.#step("saving");
      await this.#saveShape(partId, from, made);
      return { good: true, partId, text: `The shape of ${this.#part(partId).name} was made again.` };
    });
  }

  async #next() {
    const next = this.#queue.shift();
    this.#set({ waiting: this.#queue.length });
    if (!next || this.#closed) return;
    await this.#do(next.file.name, (stop) => this.#one(next.file, next.into, stop));
    // What went wrong with one file must be read before the next one takes its place.
    if (this.#state.news?.good === false && this.#queue.length) {
      const left = this.#queue.length;
      this.#queue.length = 0;
      const text = `${this.#state.news.text} The other ${left === 1 ? "file was" : `${left} files were`} not opened.`;
      this.#set({ waiting: 0, news: { good: false, text } });
    }
    await this.#next();
  }

  async #do(file: string, work: (stop: AbortSignal) => Promise<News>) {
    const stop = new AbortController();
    this.#stop = stop;
    this.#set({ work: { file, step: "reading", since: performance.now() }, news: undefined });
    let news: News | undefined;
    try {
      news = await work(stop.signal);
    } catch (error) {
      const stopped = stop.signal.aborted || (error instanceof CadProblem && error.kind === "stopped");
      const what = this.#state.work?.step === "saving" ? "saved" : "opened";
      news = stopped ? undefined : { good: false, text: `${file} could not be ${what}. ${said(error)}` };
    }
    this.#stop = undefined;
    this.#answer = undefined;
    this.#set({ work: undefined, news });
  }

  #step(step: Work["step"], question?: Question) {
    const { work } = this.#state;
    if (work) this.#set({ work: { file: work.file, since: work.since, step, ...(question && { question }) } });
  }

  async #one(file: File, into: string | undefined, stop: AbortSignal): Promise<News> {
    if (file.size > MOST_BYTES)
      throw new Error("It is larger than 50 MB, which takes too much memory. Save it again with less detail.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    stop.throwIfAborted();
    this.#step("measuring");
    const opened = await this.#client.run({ job: "open", bytes }, OPEN_S, stop);
    const question = asks(opened);
    let answer: Answer = {};
    if (question) {
      this.#step("asking", question);
      answer = await new Promise<Answer>((done, failed) => {
        this.#answer = done;
        stop.addEventListener("abort", () => failed(stop.reason), { once: true });
      });
    }
    const source: SourceFile = { format: 1, ...answer };
    this.#step("making");
    const made = await this.#make(bytes, source, stop);
    stop.throwIfAborted();
    this.#step("saving");
    return this.#save({ name: file.name, bytes, format: opened.format, source, made }, into);
  }

  #make(bytes: Uint8Array, { unit_mm, bodies }: SourceFile, stop: AbortSignal) {
    const choices = { ...(unit_mm !== undefined && { unit_mm }), ...(bodies && { bodies }) };
    return this.#client.run({ job: "make", bytes, date: today(), ...choices }, MAKE_S, stop);
  }

  // Saving

  async #save(
    file: { name: string; bytes: Uint8Array; format: "STEP" | "STL"; source: SourceFile; made: Made },
    into: string | undefined,
  ): Promise<News> {
    const { made } = file;
    const there = into === undefined ? undefined : this.#part(into);
    const partId = there?.id ?? newCommandId();
    const name = there?.name ?? this.#freeName(stem(file.name).trim() || "Part");
    const old = there && this.files(partId).source;
    let beside = false;
    if (!there) {
      const place = this.#placeFor(made);
      beside = place.beside;
      const piece: Instance = {
        id: newCommandId(),
        part_id: partId,
        name,
        place: { state: "known", at_mm: place.at_mm, turn: [0, 0, 0, 1] },
        held: false,
      };
      this.#must(
        await this.session.write([
          { record: "part", value: newPart(partId, name) },
          { record: "instance", value: piece },
        ]),
      );
    }
    const sourceId = old?.artifact.id ?? newCommandId();
    const folder = old ? folderOf(old.cad.path) : freeFolder(this.#project(), name);
    const kept = await this.session.saveResult({
      id: sourceId,
      name: `${name}, the file`,
      kind: "shape",
      about: { record: "part", id: partId },
      sources: [],
      files: sourceFiles(folder, fileName(file.name, file.format), file.bytes, file.source),
    });
    if (kept) {
      // Without its file the part is only a name, so it goes again.
      if (!there) await this.#takeAway(partId);
      throw new Refusal(words(kept));
    }
    await this.#saveShape(partId, await this.#sourceAt(sourceId), made);
    const text = there
      ? `${name} was made again from ${file.name}.`
      : `${name} was added.${beside ? " It stands beside the other parts, because nobody has said yet where it belongs." : ""}`;
    return { good: true, partId, text };
  }

  /** A source as it is now. */
  async #sourceAt(sourceId: string): Promise<SourceAt[]> {
    const sources = await this.#ask({
      command: "look_up_sources",
      args: { project_id: this.#id(), sources: [{ from: "artifact", artifact_id: sourceId }] },
    });
    if (sources.answer !== "sources")
      throw new Refusal("openform gave an answer that this screen does not understand.");
    return sources.value;
  }

  /** Saves what was made from the source, and puts the new figures in the part's record. */
  async #saveShape(partId: string, sources: SourceAt[], made: Made) {
    const part = this.#part(partId);
    const { made: old, source } = this.files(partId);
    const folder = `${source ? folderOf(source.cad.path) : freeFolder(this.#project(), part.name)}/made`;
    this.#must(
      await this.session.saveResult({
        id: old?.artifact.id ?? newCommandId(),
        name: `${part.name}, the shape`,
        kind: "shape",
        about: { record: "part", id: partId },
        tool: made.from.tool,
        sources,
        files: madeFiles(folder, made),
      }),
    );
    const now = this.#part(partId);
    if (now.mass.from === "calculated") {
      this.#must(
        await this.session.write([
          { record: "part", value: { ...now, mass: { ...now.mass, geometry: made.geometry } } },
        ]),
      );
    }
  }

  /** What the part is made of, for its weight. The shape's figures come from the file that was made with it. */
  async madeOf(partId: string, material: Material): Promise<string | undefined> {
    try {
      const part = this.#part(partId);
      const { made } = this.files(partId);
      if (!made) throw new Error("Its shape has not been made yet.");
      const { geometry } = await this.#shape(made);
      const mass: Part["mass"] =
        part.mass.from === "calculated"
          ? { ...part.mass, material_id: material.id, process: processOf(material), geometry }
          : { from: "calculated", material_id: material.id, process: processOf(material), geometry, masses: [] };
      const known = this.#project().materials.some((m) => m.id === material.id);
      this.#must(
        await this.session.write([
          ...(known ? [] : [{ record: "material" as const, value: material }]),
          { record: "part", value: { ...part, mass } },
        ]),
      );
      return undefined;
    } catch (error) {
      return said(error);
    }
  }

  /** Takes a part away, with its pieces and its files. Gives back why it could not. */
  async remove(partId: string): Promise<string | undefined> {
    const error = await this.#takeAway(partId);
    if (!error) this.forget();
    return error && words(error);
  }

  #takeAway(partId: string) {
    const { artifacts, instances } = this.#project();
    return this.session.remove([
      ...artifacts
        .filter((a) => a.about?.record === "part" && a.about.id === partId)
        .map((a) => ({ record: "artifact" as const, id: a.id })),
      ...instances.filter((i) => i.part_id === partId).map((i) => ({ record: "instance" as const, id: i.id })),
      { record: "part", id: partId },
    ]);
  }

  /** The first part stands where its file has it. Later ones stand to the right of all that is there. */
  #placeFor(made: Made): { at_mm: Point; beside: boolean } {
    const { instances } = this.#project();
    const { shapes } = this.#state;
    let right: number | undefined;
    for (const { part_id, place } of instances) {
      if (place.state !== "known") continue;
      const shape = shapes[part_id];
      const box = shape?.read === "done" ? shape.shape.box_mm : undefined;
      // However it is turned, it reaches no further than its furthest corner.
      const reach = box ? Math.max(...corners(box).map((c) => Math.hypot(...c))) : 0;
      const straight = place.turn[0] === 0 && place.turn[1] === 0 && place.turn[2] === 0;
      right = Math.max(right ?? -Infinity, place.at_mm[0] + (box && straight ? box.max[0] : reach));
    }
    if (right === undefined) return { at_mm: [0, 0, 0], beside: false };
    let left = Infinity;
    for (let at = 0; at < made.view.positions.length; at += 3) left = Math.min(left, made.view.positions[at] as number);
    return { at_mm: [Math.ceil(right + GAP - left), 0, 0], beside: true };
  }

  #freeName(name: string) {
    const taken = new Set(this.#project().parts.map((p) => p.name.toLowerCase()));
    const plain = safeName(name, "Part");
    for (let n = 1; ; n++) {
      const made = n === 1 ? plain : `${plain} ${n}`;
      if (!taken.has(made.toLowerCase())) return made;
    }
  }

  // Reading

  files(partId: string): PartFiles {
    return filesOf(this.#project(), partId);
  }

  /** The triangles of a part, for the 3D view. */
  async mesh(partId: string): Promise<Mesh | undefined> {
    const { made } = this.files(partId);
    if (!made) return undefined;
    try {
      const { view } = await this.#shape(made);
      return await this.#once(made.artifact, made.view, async (ref) =>
        unpackView(await this.#bytes(ref, made.view), view),
      );
    } catch (error) {
      // The 3D view then draws the rougher shape for contact, so the part has to say why.
      if (this.#state.shapes[partId]?.read === "done") {
        this.#set({ shapes: { ...this.#state.shapes, [partId]: { read: "failed", why: said(error) } } });
      }
      throw error;
    }
  }

  #shape({ artifact, shape }: NonNullable<PartFiles["made"]>) {
    return this.#once(artifact, shape, async (ref) => readShape(await this.#text(ref, shape)));
  }

  async #sourceOf(partId: string): Promise<SourceFile> {
    const { source } = this.files(partId);
    if (!source) throw new Error("The file that it was made from is not in the project.");
    return readSource(await this.#text(refOf(source.artifact), source.said));
  }

  #once<T>(artifact: Artifact, file: StoredFile, read: (ref: ArtifactRef) => Promise<T>): Promise<T> {
    // The same contents at another version are the same.
    const key = `${file.sha256} ${file.path}`;
    const reading = (this.#read.get(key) as Promise<T> | undefined) ?? read(refOf(artifact));
    this.#read.set(key, reading);
    // A failure may pass, as when the disk is back, so it is not kept.
    reading.catch(() => this.#read.delete(key));
    return reading;
  }

  /** Reads what the project says about its shapes, whenever it has changed. */
  async #look() {
    const project = this.session.getState().opened?.project;
    if (!project || project === this.#seen || this.#closed) return;
    this.#seen = project;
    const current = new Set(
      project.artifacts.flatMap((a) => a.versions.at(-1)?.files.map((f) => `${f.sha256} ${f.path}`)),
    );
    for (const key of this.#read.keys()) if (!current.has(key)) this.#read.delete(key);
    const all = project.parts.flatMap((p) => {
      const { made } = filesOf(project, p.id);
      return made ? [{ id: p.id, made }] : [];
    });
    if (!all.length) {
      if (Object.keys(this.#state.shapes).length) this.#set({ shapes: {} });
      return;
    }
    const late = await this.#ask({ command: "list_out_of_date", args: { project_id: project.manifest.id } }).then(
      (answer) => new Set(answer.answer === "out_of_date" ? answer.value.map((l) => l.artifact_id) : []),
      () => new Set<string>(),
    );
    const read = await Promise.all(
      all.map(async ({ id, made }): Promise<[string, Shape]> => {
        try {
          return [id, { read: "done", shape: await this.#shape(made), late: late.has(made.artifact.id) }];
        } catch (error) {
          return [id, { read: "failed", why: said(error) }];
        }
      }),
    );
    // A later look has the newer answer.
    if (this.#seen === project) this.#set({ shapes: Object.fromEntries(read) });
  }

  async #content(ref: ArtifactRef, { path }: StoredFile) {
    const answer = await this.#ask({ command: "read_result", args: { project_id: this.#id(), result: ref, path } });
    if (answer.answer !== "file") throw new Refusal("openform gave an answer that this screen does not understand.");
    return answer.value;
  }

  async #bytes(ref: ArtifactRef, file: StoredFile) {
    const { as, content } = await this.#content(ref, file);
    return as === "base64" ? fromBase64(content) : new TextEncoder().encode(content);
  }

  async #text(ref: ArtifactRef, file: StoredFile) {
    const { as, content } = await this.#content(ref, file);
    return as === "text" ? content : new TextDecoder().decode(fromBase64(content));
  }

  async #ask(command: Command) {
    const reply = await this.session.ask(command);
    if (reply.result === "failed") throw new Refusal(words(reply.error));
    return reply.answer;
  }

  #must(error: CommandError | undefined) {
    if (error) throw new Refusal(words(error));
  }

  #opened() {
    const { opened } = this.session.getState();
    if (!opened || this.#closed) throw new Refusal("The project was closed.");
    return opened;
  }

  #project = () => this.#opened().project;
  #id = () => this.#project().manifest.id;

  #part(partId: string): Part {
    const part = this.#project().parts.find((p) => p.id === partId);
    if (!part) throw new Refusal("That part is no longer in the project.");
    return part;
  }
}

function newPart(id: string, name: string): Part {
  const none = { state: "unknown", reason: NO_MATERIAL } as const;
  return {
    id,
    name,
    count: 1,
    mass: { from: "supplied", mass: none, centre_of_gravity: none, inertia: none },
    pins: [],
    joined_pins: [],
    shared_limits: [],
    settings: {},
  };
}

/** Filament is printed, and then the outside says nothing about how full it is. */
export const processOf = ({ family }: Material): Process =>
  family === "filament" ? { process: "printed" } : { process: "solid" };

function asks({ unit, size, bodies }: Opened): Question | undefined {
  const byName = new Map<string, { name: string; bodies: number[]; size_mm: Point | null }>();
  bodies.forEach(({ part, name, size_mm }, at) => {
    const called = part ?? name ?? `Body ${at + 1}`;
    const one = byName.get(called) ?? { name: called, bodies: [], size_mm };
    one.bodies.push(at);
    byName.set(called, one);
  });
  const parts = byName.size > 1 ? [...byName.values()] : undefined;
  return unit && !parts ? undefined : { size: unit ? undefined : size, parts };
}

function corners({ min, max }: ShapeFile["box_mm"]): Point[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [(n & 1 ? max : min)[0], (n & 2 ? max : min)[1], (n & 4 ? max : min)[2]]);
}
