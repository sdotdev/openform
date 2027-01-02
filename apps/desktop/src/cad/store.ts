// The CAD work of the open project: it opens the user's files, makes parts of
// them, and reads what was made before. It outlives the panels, so that a file
// goes on opening while the user looks at something else.
import {
  CadClient,
  CadProblem,
  type CadWorker,
  type Fit,
  type Format,
  type Made,
  type Opened,
  type Size,
} from "@openform/cad";
import {
  type Artifact,
  type ArtifactRef,
  type Cause,
  type Command,
  type CommandError,
  type Instance,
  type JointAt,
  type Material,
  newCommandId,
  type Part,
  type PrintSettings,
  type Process,
  type Project,
  type ProjectRecord,
  type SourceAt,
  type SourceRef,
  type StoredFile,
} from "@openform/contracts";
import { type Known, nameFor, recordOf, wrongChoice } from "@openform/library";
import { madeFor, massFigure } from "@openform/materials";
import { DEFAULT_PRINT } from "@openform/materials/print";
import { type Box, boxAt, comeApart, type Mates, refit, shift } from "@openform/twin";
import type { Keeping, Kept } from "../checks/answer";
import { safeName } from "../names";
import { addedTo, asTheyAre, sourceName } from "../results/sources";
import type { Session } from "../session";
import { colourOf } from "../twin/colours";
import { circuits } from "../wiring/script";
import { build, type Language, newScripts, type Scripts, scripts } from "./build";
import { EXPORT, exportOf, exportPath, exportSources, exportsOf, FORMATS, sourcesNow } from "./exports";
import {
  codeName,
  type FromCode,
  fileName,
  filesOf,
  folderOf,
  freeFolder,
  fromBase64,
  isCode,
  languageOf,
  type Mesh,
  madeFiles,
  type PartFiles,
  type Point,
  readShape,
  readSource,
  refOf,
  type ShapeFile,
  type SourceFile,
  sourceFiles,
  stem,
  toBase64,
  unpackView,
} from "./files";
import {
  exactOf,
  FIT,
  FIT_FILE,
  type FitReport,
  type FitState,
  fitOf,
  fitSources,
  printable,
  readFit,
  toCompare,
} from "./fit";
import { limited } from "./holding";
import { BED_MM, onPlates } from "./plate";
import { STARTERS } from "./starter";
import { swing } from "./swing";
import { corrected, type TestPrint } from "./test-print";
import { sizeText } from "./words";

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
  /** Set when it changes a part that is there. */
  partId?: string;
  file: string;
  step: "reading" | "measuring" | "asking" | "making" | "checking" | "writing" | "saving";
  /** When this file was begun, by `performance.now()`. */
  since: number;
  question?: Question | undefined;
}

/** What came of the last file. */
export interface News {
  good: boolean;
  text: string;
  /** The part that was there before and that this is about. */
  about?: string;
}

/** The shape of a part, as far as it has been read. */
export type Shape =
  /** `late` is about that `version` of the shape alone. */
  { read: "done"; shape: ShapeFile; version: number; late: boolean } | { read: "failed"; why: string };

export interface CadState {
  work: Work | undefined;
  /** Files that wait their turn. */
  waiting: number;
  news: News | undefined;
  /** By part. One that is missing is still being read. */
  shapes: Record<string, Shape>;
  /** By part: sizes that were changed, and that its shape does not have yet. */
  wanted: Record<string, Record<string, number>>;
  /** The last check of how the pieces fit. Missing before the first one. */
  fit?: FitState | undefined;
  /** What has changed since each file for other programs was written, by its result. Missing while it is not known. */
  since: Record<string, string[]>;
}

interface Task {
  file: string;
  partId?: string;
  /** Opens a file, so it counts among those that wait. */
  opens?: boolean;
  /** Told when nothing will come of it any more, because the work was stopped before its turn. */
  dropped?(): void;
  /** Gives nothing back when something newer takes its place. */
  run(stop: AbortSignal): Promise<News | undefined>;
}

/** A file as it is about to be saved: the user's own, or the code of a part. */
interface Source {
  name: string;
  bytes: Uint8Array;
  said: SourceFile;
}

interface Shaped {
  made: Made;
  code?: FromCode;
}

/** In seconds. A large file with hundreds of bodies takes a minute or more. */
const OPEN_S = 300;
const MAKE_S = 900;
/** For everything that one change to a part made by code sets off. An agent wrote that code, so it gets less. */
const CODE_S = 180;
const SLOW = `This took longer than ${CODE_S / 60} minutes, so it was stopped. The code may never end, or its part may be too large or have too much detail.`;
/** For all pairs of a product. Most take less than a second, and a pair with much detail takes a few. */
const FIT_S = 900;
/** How long a size has to stay as it is before the part follows, in ms. */
const SETTLE = 400;
/** The app takes 2 GB while it opens an STL file of 50 MB, and 3.6 GB for 100 MB. That is too much for a computer with 8 GB. */
const MOST_BYTES = 50 * 2 ** 20;
/** Room between parts that stand side by side, in mm. */
const GAP = 20;

/** A quarter turn about x. The shapes of known parts are drawn with z up, and in most projects y points up. */
const UPRIGHT: Turn = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const AS_DRAWN: Turn = [0, 0, 0, 1];
const asDrawn = (id: string) => ({ id, part_id: id, at_mm: [0, 0, 0] as Point, turn: AS_DRAWN });
/** The same between pieces of one part that are added together. */
const ROW_GAP = 5;
const MOST_PIECES = 100;

type Turn = [number, number, number, number];

const NO_MATERIAL = "No material has been chosen yet.";

export const printsId = (partId: string) => `test-prints-${partId}`;
export const today = () => new Date().toLocaleDateString("sv-SE");

const words = (error: CommandError) => `${error.message} ${error.next_step}`.trim();
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const utf8 = (text: string) => new TextEncoder().encode(text);

const BESIDE = " It stands beside the other parts, because nobody has said yet where it belongs.";
const addedText = (name: string, count: number) =>
  count === 1 ? `${name} was added.` : `${count} pieces of ${name} were added.`;

/** The same text for the same content, whatever order the fields came in. */
const inOrder = (value: unknown): string =>
  JSON.stringify(value, (_, one: unknown) =>
    one !== null && typeof one === "object" && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );

/** The changed sizes that another version of the code still has, and allows. */
function stillThere(changed: Record<string, number> = {}, sizes: Size[]): Record<string, number> {
  return Object.fromEntries(
    Object.entries(changed).filter(([id, value]) => {
      const size = sizes.find((s) => s.id === id);
      return size && value >= size.min && value <= size.max && (size.unit !== "count" || Number.isInteger(value));
    }),
  );
}

/** Says which changed sizes the new code did not take. */
function leftOut(changed: Record<string, number>, kept: Record<string, number>, sizes: Size[]): string {
  const left = Object.entries(changed).filter(([id, value]) => kept[id] !== value);
  const name = (id: string) => sizes.find((s) => s.id === id)?.label ?? id;
  return left
    .map(([id, value]) => ` ${name(id)} ${value} was not used, because the new code does not allow it.`)
    .join("");
}

/** The core said no, in words that are ready to show. */
class Refusal extends Error {}

export class Cad {
  #state: CadState = { work: undefined, waiting: 0, news: undefined, shapes: {}, wanted: {}, since: {} };
  readonly #listeners = new Set<() => void>();
  /** What new code did not take, for a part that is made once more right after. */
  readonly #left = new Map<string, string>();
  readonly #client: CadClient;
  readonly #queue: Task[] = [];
  #running = false;
  #settle: ReturnType<typeof setTimeout> | undefined;
  /** Parts whose sizes were changed since their last shape was begun. */
  readonly #due = new Set<string>();
  /** How long code has run for what is being done now, in seconds. */
  #code_s = 0;
  /** Each file of each version is read once, and kept while it is the current one. */
  readonly #read = new Map<string, Promise<unknown>>();
  #stop: AbortController | undefined;
  #answer: ((answer: Answer) => void) | undefined;
  #seen: Project | undefined;
  /** Prints that an estimate was already tried for, by part and what it was made for. */
  #weighed = new Set<string>();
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
    clearTimeout(this.#settle);
    this.#empty();
    this.#stop?.abort();
    this.#deafen();
    this.#client.close();
    // Only this project's own. Another one that is open goes on with its scripts.
    scripts.end(this.session);
    circuits.end(this.session);
    this.#read.clear();
  }

  // Opening files

  /** Opens files one after another. With `into`, the file takes the place of the one that the part came from. */
  open(files: readonly File[], into?: string) {
    if (this.#opened().access.mode !== "read_write") {
      this.#set({ news: { good: false, text: "This project is read only, so no part can be added to it." } });
      return;
    }
    if (!this.#state.work) this.#set({ news: undefined });
    for (const file of files) {
      const opens = { file: file.name, opens: true, run: (stop: AbortSignal) => this.#one(file, into, stop) };
      this.#queue.push(into === undefined ? opens : { ...opens, partId: into });
    }
    void this.#go();
  }

  /** Leaves what is being done, and all that waits. */
  stop() {
    this.#empty();
    this.#due.clear();
    clearTimeout(this.#settle);
    this.#set({ waiting: 0, wanted: {} });
    this.#stop?.abort();
  }

  #empty() {
    for (const task of this.#queue.splice(0)) task.dropped?.();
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
    if (!cad || !artifact) return;
    this.#add({
      file: nameOf(cad.path),
      partId,
      run: async (stop) => {
        // Asked before the file is read: if it changes meanwhile, the shape is out of date, and says so.
        const from = await this.#sourceAt(artifact.id);
        const shaped = await this.#make(await this.#source(partId), stop);
        this.#step("saving");
        await this.#saveShape(partId, from, shaped);
        return { good: true, about: partId, text: `The shape of ${this.#part(partId).name} was made again.` };
      },
    });
  }

  // Parts made by code

  /** Adds a small part as code in that language, to change from there. */
  begin(language: Language, code = STARTERS[language], name = "Plate", upright = false) {
    this.#add({
      file: "a part made by code",
      run: async (stop) => {
        const source = {
          name: codeName(name, language),
          bytes: utf8(code),
          said: { format: 1 as const },
        };
        const shaped = await this.#make(source, stop);
        this.#step("saving");
        // Upright, its own z is up in the product, so that top and underside are what they say.
        const as = upright && {
          count: 1,
          turn: this.#upright(),
          record: (id: string, name: string) => ({ ...newPart(id, name), count: 1 }),
        };
        return this.#save(source, shaped, undefined, as || undefined);
      },
    });
  }

  /** Makes the shape of a part that has none yet, from code. Gives back why it could not. */
  shape(partId: string, code: string, language: Language = "part code"): Promise<string | undefined> {
    return new Promise((done) => {
      this.#add({
        file: this.#part(partId).name,
        partId,
        dropped: () => done("This was stopped before the shape was made."),
        run: async (stop) => {
          // A script from an agent gets a Python of its own, as when the agent tries one.
          const own = language === "build123d" ? newScripts() : undefined;
          try {
            const name = codeName(this.#part(partId).name, language);
            const source = { name, bytes: utf8(code), said: { format: 1 as const } };
            const shaped = await this.#make(source, stop, own);
            this.#step("saving");
            const news = await this.#save(source, shaped, partId);
            done(undefined);
            return news;
          } catch (error) {
            done(said(error));
            throw error;
          } finally {
            own?.end();
          }
        },
      });
    });
  }

  /**
   * Keeps a shape that an agent's code has made, as the shape of a part. It was built in the agent's own box, so
   * nothing runs here. A part that is not there is made, and `at` says where the pieces stand, with z up.
   */
  /** For an agent's `move`. */
  async write(records: ProjectRecord[]) {
    await this.session.refresh();
    this.#must(await this.session.write(records));
  }

  keep({ part_id, name, code, made, built, at, stop }: Keeping): Promise<Kept> {
    return new Promise((done, failed) => {
      if (this.#opened().access.mode !== "read_write")
        return failed(new Error("The project is open for reading only."));
      this.#add({
        file: name ?? "a part",
        ...(part_id !== undefined && { partId: part_id }),
        dropped: () => failed(new Error("This was stopped before the shape was saved.")),
        run: async () => {
          try {
            // The agent may have written the part a moment ago.
            await this.session.refresh();
            // It may have waited behind the user's own work, and the agent's turn was stopped since.
            if (stop.aborted) throw new Refusal("The turn was stopped, so the shape was not saved.");
            const { parts } = this.#project();
            const same = (words: string) => words.trim().toLowerCase();
            const there =
              part_id !== undefined
                ? parts.find((p) => p.id === part_id)
                : // A part is named after its file, so it may carry the cleaned form of the name.
                  (parts.find((p) => same(p.name) === same(name as string)) ??
                  parts.find((p) => same(p.name) === same(safeName(name as string, "part"))));
            const old = there && this.files(there.id).source;
            if (old && !isCode(old.cad.path)) {
              throw new Refusal(
                `The shape of ${there.name} is the user's own file, ${nameOf(old.cad.path)}, which openform does not replace. Give the new shape another part name.`,
              );
            }
            const source = {
              name: codeName(there?.name ?? name ?? (part_id as string), code.language),
              bytes: utf8(code.code),
              said: { format: 1 as const, ...(code.sizes && { sizes: code.sizes }) },
            };
            // The user's changed sizes that this code was not built with.
            const were = old ? (await this.#source(there.id)).said.sizes : undefined;
            const dropped = Object.entries(were ?? {})
              .filter(([id]) => code.sizes?.[id] === undefined)
              .map(([id, value]) => `${built.sizes?.find((s) => s.id === id)?.label ?? id} ${value}`)
              .join(", ");
            this.#step("saving");
            const news = await this.#save(source, { made, code: built }, there?.id, {
              // Helpers agree on ids before any part is there, so an unknown one is made.
              id: part_id,
              count: at?.length || 1,
              turn: this.#upright(),
              record: (id, name) => ({ ...newPart(id, name), count: at?.length || 1 }),
            });
            const partId = there?.id ?? this.#project().parts.find((p) => !parts.some((was) => was.id === p.id))?.id;
            if (!partId) throw new Refusal("openform could not find the part that it made.");
            const kept = await this.#stand(partId, made, at);
            const lost = dropped && `The new shape does not use the sizes that the user had changed: ${dropped}.`;
            done({ ...kept, ...(lost && { sizes_dropped: `${lost} Tell the user, or save again with them.` }) });
            return lost ? { ...news, text: `${news.text} ${lost}` } : news;
          } catch (error) {
            failed(error);
            throw error;
          }
        },
      });
    });
  }

  /** Gives a part the pieces that it lacks, and puts them where an agent says, with z up. */
  async #stand(partId: string, made: Made, at: Point[] | undefined): Promise<Kept> {
    const part = this.#part(partId);
    const inOrder = new Intl.Collator(undefined, { numeric: true });
    const own = () =>
      this.#project()
        .instances.filter((i) => i.part_id === partId)
        .sort((a, b) => inOrder.compare(a.name, b.name));
    const lacking = Math.max(at?.length ?? 0, 1) - own().length;
    if (lacking > 0) {
      const { pieces } = this.#pieces(partId, part.name, boxOf(made), lacking, this.#upright());
      const count = Math.max(part.count, own().length + lacking);
      this.#must(
        await this.session.write([
          { record: "part", value: { ...part, count } },
          ...pieces.map((value) => ({ record: "instance" as const, value })),
        ]),
      );
    }
    const yUp = this.#project().manifest.up[1] === 1;
    const moves = new Map<string, Point>();
    const placed = own().flatMap((piece, n) => {
      const to = at?.[n];
      if (!to) return [];
      const [x, y, z] = to;
      const at_mm: Point = yUp ? [x, z, 0 - y] : [x, y, z];
      if (piece.place.state === "known") {
        const from = piece.place.at_mm;
        moves.set(piece.id, at_mm.map((v, a) => v - (from[a] as number)) as Point);
        return [];
      }
      const place = { state: "known" as const, at_mm, turn: this.#upright() };
      return [{ record: "instance" as const, value: { ...piece, place } }];
    });
    // What hangs on a piece that moves comes along. One that was turned by hand stays turned.
    const { instances, joints } = shift(this.#project(), moves);
    const records = [
      ...placed,
      ...instances.map((value) => ({ record: "instance" as const, value })),
      ...joints.map((value) => ({ record: "joint" as const, value })),
    ];
    if (records.length) this.#must(await this.session.write(records));
    const apart = comeApart(this.#project(), (piece) => this.#boxAt(piece, { partId, box: boxOf(made) }));
    return {
      part_id: partId,
      part: part.name,
      pieces: own().map((i) => i.name),
      ...(apart.length && { joints_come_apart: apart }),
      after: this.#project(),
    };
  }

  /** Adds pieces of a part that openform knows, with its pins, figures and simple shape. A part that is there already gets more pieces. */
  known(entry: Known, count: number, chosen: Record<string, number>) {
    this.#add({
      file: entry.name,
      run: async (stop) => {
        const wrong = wrongChoice(entry, chosen);
        if (wrong) throw new Refusal(wrong);
        if (!Number.isInteger(count) || count < 1 || count > MOST_PIECES) {
          throw new Refusal(`The number of pieces must be a whole number from 1 to ${MOST_PIECES}.`);
        }
        const bytes = utf8(entry.shape);
        const same = await this.#sameKnown(entry, chosen, bytes);
        if (same) return this.#more(same, count);
        const source = { name: codeName(nameFor(entry, chosen), "part code"), bytes, said: { format: 1 as const } };
        const shaped = await this.#make(source, stop);
        this.#step("saving");
        return this.#save(source, shaped, undefined, {
          count,
          turn: this.#upright(),
          record: (id, name) => recordOf(entry, id, name, count, chosen),
        });
      },
    });
  }

  /** A part of the project that is this entry still, unchanged, with its shape. */
  async #sameKnown(entry: Known, chosen: Record<string, number>, code: Uint8Array): Promise<Part | undefined> {
    const hash = await crypto.subtle.digest("SHA-256", code as Uint8Array<ArrayBuffer>);
    const sha256 = [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, "0")).join("");
    // The user may weigh it and rename it, and it stays the same part.
    const figures = ({ pins, joined_pins, shared_limits, settings, actuator, twin_model }: Part) =>
      inOrder({ pins, joined_pins, shared_limits, settings, actuator, twin_model });
    const wanted = figures(recordOf(entry, "", "", 1, chosen));
    return this.#project().parts.find(
      (part) =>
        this.files(part.id).source?.cad.sha256 === sha256 &&
        this.#state.shapes[part.id]?.read === "done" &&
        figures(part) === wanted,
    );
  }

  async #more(part: Part, more: number): Promise<News> {
    this.#step("saving");
    const shape = this.#state.shapes[part.id];
    if (shape?.read !== "done") throw new Refusal("The shape of this part is not read yet. Try again in a moment.");
    const { pieces } = this.#pieces(part.id, part.name, shape.shape.box_mm, more, this.#upright());
    const placed = this.#project().instances.filter((i) => i.part_id === part.id).length;
    this.#must(
      await this.session.write([
        { record: "part", value: { ...part, count: Math.max(part.count, placed + more) } },
        ...pieces.map((value) => ({ record: "instance" as const, value })),
      ]),
    );
    return { good: true, text: `${addedText(part.name, more)}${BESIDE}` };
  }

  /** How a shape that is drawn with z up stands in this project. */
  #upright = (): Turn => (this.#project().manifest.up[1] === 1 ? UPRIGHT : AS_DRAWN);

  /** New pieces of a part, in a row beside all that is there. */
  #pieces(partId: string, name: string, box: { min: number[]; max: number[] }, count: number, turn: Turn) {
    const [left, right] = [box.min[0] ?? 0, box.max[0] ?? 0];
    const { at_mm, beside } = this.#placeFor(left);
    const taken = new Set(this.#project().instances.map((i) => i.name.toLowerCase()));
    const pieces = Array.from({ length: count }, (_, at): Instance => {
      let called = name;
      for (let n = 2; taken.has(called.toLowerCase()); n++) called = `${name} ${n}`;
      taken.add(called.toLowerCase());
      return {
        id: newCommandId(),
        part_id: partId,
        name: called,
        place: {
          state: "known",
          at_mm: [at_mm[0] + at * Math.ceil(right - left + ROW_GAP), at_mm[1], at_mm[2]],
          turn,
        },
        held: false,
      };
    });
    return { pieces, beside };
  }

  /** Saves where a joint stops. Gives back why it could not. */
  async setLimits(jointId: string, lowest: string, highest: string): Promise<string | undefined> {
    try {
      const joint = this.#project().joints.find((j) => j.id === jointId);
      if (!joint) throw new Refusal("That joint is no longer in the project.");
      const next = limited(joint, lowest, highest);
      if ("wrong" in next) throw new Refusal(next.wrong);
      this.#must(await this.session.write([{ record: "joint", value: next }]));
      return undefined;
    } catch (error) {
      return said(error);
    }
  }

  /** Gives a piece that has no place yet one beside all that is there. Gives back why it could not. */
  async placeBeside(pieceId: string): Promise<string | undefined> {
    try {
      const piece = this.#project().instances.find((i) => i.id === pieceId);
      if (!piece) throw new Refusal("That piece is no longer in the project.");
      if (piece.place.state === "known") return undefined;
      const shape = this.#state.shapes[piece.part_id];
      const left = shape?.read === "done" ? shape.shape.box_mm.min[0] : 0;
      const place: Instance["place"] = { state: "known", at_mm: this.#placeFor(left).at_mm, turn: AS_DRAWN };
      this.#must(await this.session.write([{ record: "instance", value: { ...piece, place } }]));
      return undefined;
    } catch (error) {
      return said(error);
    }
  }

  /** The code of a part. */
  async code(partId: string): Promise<string> {
    const { source } = this.files(partId);
    if (!source) throw new Refusal("The code of this part is not in the project.");
    return this.#once(source.artifact, source.cad, (ref) => this.#text(ref, source.cad));
  }

  /** The part follows once the size has stayed the same for a moment. Until then, and while that goes on, the old one stays. */
  resize(partId: string, sizes: Record<string, number>) {
    const { wanted, news } = this.#state;
    this.#set({
      wanted: { ...wanted, [partId]: { ...wanted[partId], ...sizes } },
      ...(news && { news: undefined }),
    });
    this.#due.add(partId);
    clearTimeout(this.#settle);
    this.#settle = setTimeout(() => {
      this.#settle = undefined;
      void this.#go();
    }, SETTLE);
  }

  /** Leaves the changed sizes, and shows those that the part has. */
  keepSizes(partId: string) {
    this.#due.delete(partId);
    this.#unwant(partId);
    this.forget();
  }

  /** A part made by code, to look at with other sizes. Nothing is saved. Undefined when it is not made by code. */
  async sized(partId: string) {
    const { source, made } = this.files(partId);
    const language = source && languageOf(source.cad.path);
    if (!language || !made) return undefined;
    const { bytes, said } = await this.#source(partId);
    const { sizes } = await this.#shape(made);
    const code = new TextDecoder().decode(bytes);
    return {
      sizes: sizes ?? [],
      changed: said.sizes ?? {},
      make: async (changed: Record<string, number>, stop: AbortSignal): Promise<Made> => {
        const date = today();
        // The limit of one change, for each size that is looked at. What the user is changing meanwhile has its own.
        const start = performance.now();
        const left = () => Math.max(1, CODE_S - (performance.now() - start) / 1000);
        const builders = { cad: this.#client, scripts, owner: this.session };
        const { step } = await build(builders, { code, language, sizes: changed }, date, left(), stop, SLOW);
        return this.#client.run({ job: "make", bytes: step, date }, left(), stop, SLOW);
      },
    };
  }

  /** The measurements of printed copies of a part, oldest first. */
  async testPrints(partId: string): Promise<TestPrint[]> {
    const saved = this.#project().artifacts.find((a) => a.id === printsId(partId));
    const file = saved?.latest.files[0];
    return saved && file ? (JSON.parse(await this.#text(refOf(saved), file)) as TestPrint[]) : [];
  }

  /** Records a measurement, and gives the part the size that corrects for it. Gives back why it could not. */
  async testPrinted(partId: string, size: Size, measured: number): Promise<TestPrint[] | string> {
    try {
      const before = await this.testPrints(partId);
      const entry = corrected(before, size, measured, today());
      if ("problem" in entry) return entry.problem;
      if (entry.set !== entry.drawn) {
        const { said: was } = await this.#source(partId);
        const wrong = await this.setSizes(partId, { ...was.sizes, [size.id]: entry.set });
        if (wrong) return wrong;
      }
      const after = [...before, entry];
      const failed = await this.session.saveResult({
        id: printsId(partId),
        name: `Test prints of ${this.#part(partId).name}`,
        kind: "other",
        about: { record: "part", id: partId },
        sources: [],
        files: [
          {
            path: `test-prints/${partId}.json`,
            content: { as: "text", content: `${JSON.stringify(after, null, 2)}\n` },
          },
        ],
      });
      return failed ? `${failed.message} ${failed.next_step}` : after;
    } catch (error) {
      return said(error);
    }
  }

  /** Gives a part made by code just these changed sizes, and saves it. Gives back why it could not. */
  setSizes(partId: string, sizes: Record<string, number>): Promise<string | undefined> {
    const stopped = "This was stopped before the part was made.";
    return new Promise((done) => {
      if (this.#opened().access.mode !== "read_write") return done("This project is open for reading only.");
      this.keepSizes(partId);
      this.#add({
        file: this.#part(partId).name,
        partId,
        dropped: () => done(stopped),
        run: async (stop) => {
          try {
            const { name, bytes, said: was } = await this.#source(partId);
            const { sizes: _, ...rest } = was;
            const source: Source = {
              name,
              bytes,
              said: { ...rest, ...(Object.keys(sizes).length > 0 && { sizes }) },
            };
            const shaped = await this.#make(source, stop);
            this.#step("saving");
            const news = await this.#save(source, shaped, partId);
            done(undefined);
            return news;
          } catch (error) {
            done(stop.aborted ? stopped : said(error));
            throw error;
          }
        },
      });
    });
  }

  /** Makes the part from other code. Nothing changes when that does not work out. */
  rewrite(partId: string, code: string) {
    this.#add({
      file: this.#part(partId).name,
      partId,
      run: async (stop) => {
        // Sizes that are still to come go in with the new code. Later ones make the part follow again.
        const early = this.#state.wanted[partId];
        this.#due.delete(partId);
        try {
          return await this.#remake(partId, code, early, stop);
        } catch (error) {
          // Changed sizes stay in their fields. Following them now would take away why the code did not work.
          this.#due.delete(partId);
          throw error;
        }
      },
    });
  }

  async #remake(partId: string, code: string, early: Record<string, number> | undefined, stop: AbortSignal) {
    const { name, said } = await this.#source(partId);
    const old = this.#state.shapes[partId];
    const labels = old?.read === "done" ? (old.shape.sizes ?? []) : [];
    const plain: Source = { name, bytes: utf8(code), said: { format: 1 } };
    let source = plain;
    const language = languageOf(name) ?? "part code";
    let shaped = await this.#build(plain, language, stop);
    // Sizes that the user has changed go on, where the new code still has them.
    const changed = { ...said.sizes, ...early };
    const sizes = stillThere(changed, shaped.sizes);
    if (Object.keys(sizes).length) {
      source = { ...plain, said: { format: 1, sizes } };
      shaped = await this.#build(source, language, stop);
    }
    const whole = await this.#shapeOf(shaped, stop);
    this.#step("saving");
    const news = await this.#save(source, whole, partId);
    const late = this.#due.has(partId) ? (this.#state.wanted[partId] ?? {}) : {};
    const next = stillThere(late, shaped.sizes);
    if (Object.keys(next).length) this.#set({ wanted: { ...this.#state.wanted, [partId]: next } });
    else {
      this.#due.delete(partId);
      this.#unwant(partId);
    }
    const left = leftOut({ ...changed, ...late }, { ...sizes, ...next }, [...labels, ...shaped.sizes]);
    if (left && Object.keys(next).length) this.#left.set(partId, left);
    return { ...news, text: news.text + left };
  }

  async #follow(partId: string, stop: AbortSignal): Promise<News | undefined> {
    const wanted = this.#state.wanted[partId] ?? {};
    const { name, bytes, said } = await this.#source(partId);
    const source: Source = { name, bytes, said: { ...said, sizes: { ...said.sizes, ...wanted } } };
    const shaped = await this.#make(source, stop);
    // Changed again meanwhile, so nobody wants this one.
    if (this.#due.has(partId)) return undefined;
    this.#step("saving");
    const news = await this.#save(source, shaped, partId);
    if (!this.#due.has(partId)) this.#unwant(partId);
    // What the code before this one left out has had no time to be read.
    const left = this.#left.get(partId) ?? "";
    this.#left.delete(partId);
    return { ...news, text: news.text + left };
  }

  #unwant(partId: string) {
    const { [partId]: _, ...wanted } = this.#state.wanted;
    this.#set({ wanted });
  }

  // How the pieces fit

  /** Compares the exact shapes of all pieces where they are placed. A project that is only read gets an answer too. */
  checkFit() {
    this.#queue.push({ file: "how the pieces fit", partId: FIT, run: (stop) => this.#fit(stop) });
    void this.#go();
  }

  async #fit(stop: AbortSignal): Promise<undefined> {
    this.#step("checking");
    const opened = this.#opened();
    const { project } = opened;
    // Asked before anything is read: what changes meanwhile makes the answer out of date.
    const tested = await asTheyAre((command) => this.session.ask(command), opened, fitSources(project));
    if ("unknown" in tested) throw new Refusal(tested.unknown);
    const drawn = (id: string) => this.files(id).made !== undefined;
    const { pieces, not_checked } = toCompare(project, (id) => exactOf(project, id) !== undefined, drawn);
    const ids = [...new Set(pieces.map((p) => p.part_id))];
    const parts = await Promise.all(ids.map((id) => this.#exact(project, id)));
    stop.throwIfAborted();
    const placed = pieces.map(({ part_id, ...piece }) => ({ ...piece, part: ids.indexOf(part_id) }));
    const { tool, ...found } = await this.#client.run({ job: "fit", parts, pieces: placed }, FIT_S, stop);
    const report: FitReport = { format: 1, ...found, not_checked: [...not_checked, ...found.not_checked] };
    if (this.#opened().access.mode !== "read_write") {
      this.#set({ fit: { read: "done", report, since: [] } });
      return;
    }
    this.#step("saving");
    const old = fitOf(this.#project());
    this.#must(
      await this.session.saveResult({
        id: old?.id ?? newCommandId(),
        name: old?.name ?? "How the pieces fit",
        kind: "test_report",
        tool,
        sources: tested.sources,
        files: [
          {
            path: old?.latest.files[0]?.path ?? FIT_FILE,
            content: { as: "text", content: `${JSON.stringify(report, null, 2)}\n` },
          },
        ],
      }),
    );
  }

  /** The exact shape of a part as the engine takes it. */
  /** The pieces to print, each where it lies on the print bed. A part by itself is one of them. */
  async #onBed(project: Project, partId: string | undefined) {
    const wanted =
      partId === undefined
        ? project.instances.filter((i) => printable(project, i.part_id))
        : [{ id: partId, part_id: partId }];
    const not_checked: Fit["not_checked"] = [];
    const shaped = await Promise.all(
      wanted.map(async ({ id, part_id }) => {
        const shape = exactOf(project, part_id) && (await this.mesh(part_id));
        if (!shape) not_checked.push({ piece: id, why: "No exact 3D shape yet." });
        return shape ? [{ id, part_id, shape }] : [];
      }),
    );
    const { laid, too_big } = onPlates(shaped.flat());
    // A part by itself that no bed of this size takes may still go to a larger printer.
    if (partId !== undefined && too_big.length) return { pieces: [asDrawn(partId)], not_checked };
    not_checked.push(...too_big.map((piece) => ({ piece, why: `Too large for a ${BED_MM} mm print bed.` })));
    return { pieces: laid, not_checked };
  }

  async #exact(project: Project, partId: string) {
    const found = exactOf(project, partId);
    if (!found) throw new Refusal("The exact shape of this part is not in the project.");
    const ref = refOf(found.artifact);
    const { unit_mm, bodies } = found.said ? readSource(await this.#text(ref, found.said)) : {};
    return {
      bytes: await this.#bytes(ref, found.cad),
      ...(unit_mm !== undefined && { unit_mm }),
      ...(bodies && { bodies }),
    };
  }

  // Files for other programs

  /** Writes a part, or the whole product, to a file in the project's folder. */
  exportAs(partId: string | undefined, format: Format) {
    const { name } = partId === undefined ? this.#project().manifest : this.#part(partId);
    this.#add({
      file: `${name} as ${FORMATS[format].name}`,
      partId: EXPORT,
      run: (stop) => this.#export(partId, format, stop),
    });
  }

  /**
   * Writes the printable parts alone, as another program takes them. Gives the
   * result it is in, or nothing when it was not written, which the news says.
   */
  printableFile(format: Format): Promise<string | undefined> {
    const { name } = this.#project().manifest;
    return new Promise((resolve) => {
      if (this.#opened().access.mode !== "read_write") return resolve(undefined);
      this.#add({
        file: `${name} as ${FORMATS[format].name}`,
        partId: EXPORT,
        run: async (stop) => {
          try {
            const news = await this.#export(undefined, format, stop, true);
            resolve(exportOf(this.#project(), undefined, format, true)?.id);
            return news;
          } catch (error) {
            resolve(undefined);
            throw error;
          }
        },
      });
    });
  }

  async #export(partId: string | undefined, format: Format, stop: AbortSignal, alone = false): Promise<News> {
    this.#step("writing");
    const opened = this.#opened();
    const { project } = opened;
    const sources = exportSources(project, partId, format);
    const tested = await asTheyAre((command) => this.session.ask(command), opened, sources);
    if ("unknown" in tested) throw new Refusal(tested.unknown);
    const { name } = partId === undefined ? project.manifest : this.#part(partId);
    const nameOfPiece = new Map(project.instances.map((i) => [i.id, i.name]));
    // A printer takes the parts as they lie on its bed, and another program takes the product as it is.
    const { pieces, not_checked } =
      format === "3mf" || format === "stl"
        ? await this.#onBed(project, partId)
        : partId === undefined
          ? toCompare(
              // Alone, the other parts are not asked for, so they are not named as missing.
              alone
                ? { ...project, instances: project.instances.filter((i) => printable(project, i.part_id)) }
                : project,
              (id) => exactOf(project, id) !== undefined,
              (id) => this.files(id).made !== undefined,
            )
          : // A part by itself stands as in its own file, wherever its pieces are.
            { pieces: [asDrawn(partId)], not_checked: [] };
    const ids = [...new Set(pieces.map((p) => p.part_id))];
    if (!ids.length) throw new Refusal(not_checked[0]?.why ?? "No piece has both an exact shape and a place.");
    const parts = await Promise.all(
      ids.map(async (id) => {
        const part = this.#part(id);
        const colour = colourOf(project, part);
        return {
          name: part.name,
          ...(await this.#exact(project, id)),
          ...(colour !== undefined && { colour: `#${colour.toString(16).padStart(6, "0")}` }),
        };
      }),
    );
    stop.throwIfAborted();
    const placed = pieces.map(({ id, part_id, at_mm, turn }) => ({
      name: nameOfPiece.get(id) ?? name,
      part: ids.indexOf(part_id),
      at_mm,
      turn,
    }));
    const { up } = project.manifest;
    const job = { job: "export", format, parts, pieces: placed, ...(up && { up }) } as const;
    const made = await this.#client.run(job, MAKE_S, stop);
    if (made.bytes.length > MOST_BYTES)
      throw new Refusal("The file would be larger than 50 MB. Write its parts one by one.");
    this.#step("saving");
    const left = [
      ...not_checked.map(({ piece, why }) => ({ piece: nameOfPiece.get(piece) ?? piece, why })),
      ...made.left_out,
    ];
    const old = exportOf(this.#project(), partId, format, alone);
    const path = old?.latest.files[0]?.path ?? exportPath(this.#project(), name, format, alone);
    const without = left.length ? `, without ${left.length} ${left.length === 1 ? "piece" : "pieces"}` : "";
    this.#must(
      await this.session.saveResult({
        id: old?.id ?? newCommandId(),
        name: `${name}${alone ? ", printable parts," : ""} as ${FORMATS[format].name}${without}`,
        kind: "other",
        ...(partId !== undefined && { about: { record: "part", id: partId } }),
        tool: made.tool,
        sources: tested.sources,
        files: [{ path, content: { as: "base64", content: toBase64(made.bytes) } }],
      }),
    );
    const missing = left.map(({ piece, why }) => `${piece} (${why.replace(/\.$/, "")})`).join(", ");
    return {
      good: true,
      about: EXPORT,
      text: `${path} was written. Read back, it measures ${sizeText(made.size_mm)}.${missing && ` Not in it: ${missing}.`}`,
    };
  }

  /** What is different now from when a result was made, in the user's words. `late` is what the core says. */
  #since(project: Project, artifact: Artifact, now: SourceRef[], late: Map<string, Cause[]>): string[] {
    const changed = [
      ...(late.get(artifact.id) ?? []).map((c) => (c.cause === "behind" ? c.first : c.source)),
      ...addedTo(artifact.latest.sources, now),
    ];
    return [...new Set(changed.map((source) => sourceName(project, source)))];
  }

  /** Reads the last check, with what has changed since. `late` is what the core says of it, when it said something. */
  async #readFit(project: Project, late: Map<string, Cause[]> | undefined): Promise<FitState | undefined> {
    const artifact = fitOf(project);
    const version = artifact?.latest;
    const [file] = version?.files ?? [];
    if (!artifact || !version || !file) {
      const { fit } = this.#state;
      // It was never saved, so nobody can say what is different.
      return fit?.read === "done" && fit.version === undefined ? { ...fit, since: ["the project"] } : undefined;
    }
    try {
      const report = await this.#once(artifact, file, async (ref) => readFit(await this.#text(ref, file)));
      const since = late && this.#since(project, artifact, fitSources(project), late);
      return { read: "done", report, version: version.version, made_at: version.made_at, since };
    } catch (error) {
      return { read: "failed", why: said(error) };
    }
  }

  // One thing after another

  #add(task: Task) {
    if (this.#opened().access.mode !== "read_write") return;
    this.#queue.push(task);
    void this.#go();
  }

  #next(): Task | undefined {
    const next = this.#queue.shift();
    if (next) return next;
    // While a size is still being typed, there is no hurry.
    const [partId] = this.#settle ? [] : this.#due;
    if (partId === undefined) return undefined;
    this.#due.delete(partId);
    const name = this.#project().parts.find((p) => p.id === partId)?.name ?? "the part";
    return { file: name, partId, run: (stop) => this.#follow(partId, stop) };
  }

  async #go() {
    if (this.#running) return;
    this.#running = true;
    try {
      for (let task = this.#closed ? undefined : this.#next(); task; task = this.#closed ? undefined : this.#next()) {
        this.#set({ waiting: this.#files() });
        await this.#do(task);
        const { news } = this.#state;
        // What went wrong with one file must be read before the next one takes its place.
        const left = this.#files();
        if (!task.opens || news?.good !== false || !left) continue;
        this.#queue.splice(0, this.#queue.length, ...this.#queue.filter((t) => !t.opens));
        const text = `${news.text} The other ${left === 1 ? "file was" : `${left} files were`} not opened.`;
        this.#set({ waiting: 0, news: { ...news, text } });
      }
    } finally {
      this.#running = false;
    }
  }

  #files = () => this.#queue.filter((t) => t.opens).length;

  async #do({ file, partId, run }: Task) {
    const stop = new AbortController();
    this.#stop = stop;
    this.#code_s = 0;
    const part = partId === undefined ? {} : { partId };
    this.#set({ work: { file, ...part, step: "reading", since: performance.now() }, news: undefined });
    let news: News | undefined;
    try {
      news = await run(stop.signal);
    } catch (error) {
      const stopped = stop.signal.aborted || (error instanceof CadProblem && error.kind === "stopped");
      const { step } = this.#state.work ?? {};
      const what =
        step === "saving"
          ? "saved"
          : step === "writing"
            ? "written"
            : step === "making" && partId !== undefined
              ? "made"
              : "opened";
      news = stopped
        ? undefined
        : {
            good: false,
            ...(partId !== undefined && { about: partId }),
            text:
              partId === FIT
                ? `The fit was not checked. ${said(error)}`
                : `${file} could not be ${what}. ${said(error)}`,
          };
    }
    this.#stop = undefined;
    this.#answer = undefined;
    this.#set({ work: undefined, news });
  }

  #step(step: Work["step"], question?: Question) {
    const { work } = this.#state;
    if (work) this.#set({ work: { ...work, step, question } });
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
    const source: Source = { name: fileName(file.name, opened.format), bytes, said: { format: 1, ...answer } };
    const shaped = await this.#make(source, stop);
    stop.throwIfAborted();
    this.#step("saving");
    return this.#save(source, shaped, into);
  }

  /** The source of a part, as the project has it. */
  async #source(partId: string): Promise<Source> {
    const { source } = this.files(partId);
    if (!source) throw new Refusal("The file that it was made from is not in the project.");
    const ref = refOf(source.artifact);
    const said = readSource(await this.#text(ref, source.said));
    return { name: nameOf(source.cad.path), bytes: await this.#bytes(ref, source.cad), said };
  }

  async #make(source: Source, stop: AbortSignal, own?: Scripts): Promise<Shaped> {
    const language = languageOf(source.name);
    if (language) return this.#shapeOf(await this.#build(source, language, stop, own), stop);
    this.#step("making");
    const { unit_mm, bodies } = source.said;
    const choices = { ...(unit_mm !== undefined && { unit_mm }), ...(bodies && { bodies }) };
    const job = { job: "make", bytes: source.bytes, date: today(), ...choices } as const;
    return { made: await this.#client.run(job, MAKE_S, stop) };
  }

  async #build({ bytes, said }: Source, language: Language, stop: AbortSignal, own?: Scripts): Promise<FromCode> {
    this.#step("making");
    const code = { code: new TextDecoder().decode(bytes), language, sizes: said.sizes };
    const builders = { cad: this.#client, scripts: own ?? scripts, owner: this.session };
    const { step, sizes, mates } = await this.#timed((left) => build(builders, code, today(), left, stop, SLOW));
    return { step, sizes, ...(mates && { mates }) };
  }

  async #shapeOf(code: FromCode, stop: AbortSignal): Promise<Shaped> {
    const job = { job: "make", bytes: code.step, date: today() } as const;
    return { made: await this.#timed((left) => this.#client.run(job, left, stop, SLOW)), code };
  }

  /** Runs a step of what one change sets off, with the seconds that are left for it. */
  async #timed<T>(run: (left: number) => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await run(Math.max(1, CODE_S - this.#code_s));
    } finally {
      this.#code_s += (performance.now() - start) / 1000;
    }
  }

  // Saving

  async #save(
    source: Source,
    shaped: Shaped,
    into: string | undefined,
    {
      id,
      count,
      turn,
      record,
    }: { id?: string | undefined; count: number; turn: Turn; record(id: string, name: string): Part } = {
      count: 1,
      turn: AS_DRAWN,
      record: newPart,
    },
  ): Promise<News> {
    const there = into === undefined ? undefined : this.#part(into);
    const partId = there?.id ?? id ?? newCommandId();
    const name = there?.name ?? this.#freeName(stem(source.name).trim() || "Part");
    const old = there && this.files(partId).source;
    let beside = false;
    if (!there) {
      const added = this.#pieces(partId, name, boxOf(shaped.made), count, turn);
      beside = added.beside;
      this.#must(
        await this.session.write([
          { record: "part", value: record(partId, name) },
          ...added.pieces.map((value) => ({ record: "instance" as const, value })),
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
      files: sourceFiles(folder, source.name, source.bytes, source.said),
    });
    if (kept) {
      // Without its file the part is only a name, so it goes again.
      if (!there) await this.#takeAway(partId);
      throw new Refusal(words(kept));
    }
    await this.#saveShape(partId, await this.#sourceAt(sourceId), shaped);
    const text = there
      ? `${name} was made again${isCode(source.name) ? "" : ` from ${source.name}`}.`
      : `${addedText(name, count)}${beside ? BESIDE : ""}`;
    return { good: true, text, ...(into !== undefined && { about: into }) };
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
  async #saveShape(partId: string, sources: SourceAt[], { made, code }: Shaped) {
    const part = this.#part(partId);
    const { made: old, source } = this.files(partId);
    // The box of the shape that goes, to see what hung where on it.
    const before = old && (await this.#shape(old).catch(() => undefined));
    const folder = `${source ? folderOf(source.cad.path) : freeFolder(this.#project(), part.name)}/made`;
    this.#must(
      await this.session.saveResult({
        id: old?.artifact.id ?? newCommandId(),
        name: `${part.name}, the shape`,
        kind: "shape",
        about: { record: "part", id: partId },
        tool: made.from.tool,
        sources,
        files: madeFiles(folder, made, code),
      }),
    );
    if (before) {
      const mates = { was: before.mates ?? {}, is: code?.mates ?? {} };
      await this.#refit(partId, before.box_mm, boxOf(made), mates);
    }
    const now = this.#part(partId);
    if (now.mass.from === "calculated") {
      this.#must(
        await this.session.write([
          { record: "part", value: { ...now, mass: { ...now.mass, geometry: made.geometry } } },
        ]),
      );
    }
  }

  /** What hangs on the part's pieces stays where it was fixed to them. */
  async #refit(partId: string, was: Box, is: Box, mates: Mates) {
    const { instances, joints } = refit(
      this.#project(),
      partId,
      was,
      is,
      (piece) => {
        const box = this.#boxAt(piece);
        return box && (box.min.map((low, n) => (low + (box.max[n] as number)) / 2) as Point);
      },
      mates,
    );
    if (!instances.length && !joints.length) return;
    this.#must(
      await this.session.write([
        ...instances.map((value) => ({ record: "instance" as const, value })),
        ...joints.map((value) => ({ record: "joint" as const, value })),
      ]),
    );
  }

  /** Where a piece reaches, when its shape has been read. */
  #boxAt({ part_id, place }: Instance, made?: { partId: string; box: Box }): Box | undefined {
    const shape = this.#state.shapes[part_id];
    const box = made?.partId === part_id ? made.box : shape?.read === "done" ? shape.shape.box_mm : undefined;
    return box && place.state === "known" ? boxAt(box, { at: place.at_mm, turn: place.turn }) : undefined;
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
          ? { ...part.mass, material_id: material.id, process: processOf(material, part), geometry }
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

  /** How a printed part is to be printed. Its weight is worked out again after. Gives back why it could not. */
  async printAs(partId: string, settings: PrintSettings): Promise<string | undefined> {
    try {
      const part = this.#part(partId);
      if (part.mass.from !== "calculated") throw new Error("It is not a printed part.");
      const mass = { ...part.mass, process: { process: "printed" as const, settings } };
      this.#must(await this.session.write([{ record: "part", value: { ...part, mass } }]));
      return undefined;
    } catch (error) {
      return said(error);
    }
  }

  /**
   * Puts openform's estimate on record for each print that has no weight, so that
   * the run, the checks and the panel all go by how it is to be printed.
   */
  async #weighPrints(project: Project) {
    for (const part of project.parts) {
      const { mass } = part;
      if (mass.from !== "calculated" || mass.process.process !== "printed") continue;
      const material = project.materials.find((m) => m.id === mass.material_id);
      if (!material || massFigure(project, part).state === "known") continue;
      const key = `${part.id} ${madeFor(project, mass, true)}`;
      if (this.#weighed.has(key)) continue;
      this.#weighed.add(key);
      try {
        const mesh = await this.mesh(part.id);
        if (!mesh || this.#closed) {
          this.#weighed.delete(key);
          continue;
        }
        const settings = mass.process.settings ?? DEFAULT_PRINT;
        const found = await this.#client.run({ job: "weigh", mesh, settings, material, date: today() });
        const estimate = found.part;
        if (estimate.state !== "known") continue;
        // Every write reads the project anew, so compare what was weighed, not the object.
        const now = this.#part(part.id);
        const made = now.mass;
        if (made.from !== "calculated" || `${now.id} ${madeFor(this.#opened().project, made, true)}` !== key) {
          this.#weighed.delete(key);
          continue;
        }
        const kept = made.masses.filter(
          (m) => !(m.mass.state === "known" && m.mass.evidence.source === estimate.evidence.source),
        );
        const masses = [...kept, { mass: estimate, made_for: "" }];
        const process = { process: "printed" as const, settings };
        await this.session.write([{ record: "part", value: { ...now, mass: { ...made, process, masses } } }]);
      } catch {
        // The weight stays unknown, and the panel says so.
        this.#weighed.delete(key);
      }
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
  #placeFor(left: number): { at_mm: Point; beside: boolean } {
    const { instances } = this.#project();
    const { shapes } = this.#state;
    let right: number | undefined;
    for (const { part_id, place } of instances) {
      if (place.state !== "known") continue;
      const shape = shapes[part_id];
      const box = shape?.read === "done" ? shape.shape.box_mm : undefined;
      const across = box ? corners(box).map((corner) => turned(corner, place.turn)[0]) : [0];
      right = Math.max(right ?? -Infinity, place.at_mm[0] + Math.max(...across));
    }
    if (right === undefined) return { at_mm: [0, 0, 0], beside: false };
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

  /** How far each joint gets before pieces go into each other, from where the joints are now. */
  swing(project: Project, meshes: Record<string, Mesh>, now: readonly JointAt[], stop?: AbortSignal) {
    return swing(this.#client, project, meshes, now, { ...(stop && { stop }) });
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
    const current = new Set(project.artifacts.flatMap((a) => a.latest.files.map((f) => `${f.sha256} ${f.path}`)));
    for (const key of this.#read.keys()) if (!current.has(key)) this.#read.delete(key);
    const all = project.parts.flatMap((p) => {
      const { made } = filesOf(project, p.id);
      return made ? [{ id: p.id, made }] : [];
    });
    if (!all.length && !fitOf(project) && !this.#state.fit && !exportsOf(project).length) {
      if (Object.keys(this.#state.shapes).length) this.#set({ shapes: {} });
      return;
    }
    // That an older shape was out of date says nothing about the one that has taken its place.
    const { shapes } = this.#state;
    const replaced = all.filter(({ id, made }) => {
      const shape = shapes[id];
      return shape?.read === "done" && shape.late && shape.version !== refOf(made.artifact).version;
    });
    if (replaced.length) {
      const fresh = replaced.map(({ id }) => [id, { ...shapes[id], late: false }]);
      this.#set({ shapes: { ...shapes, ...Object.fromEntries(fresh) } });
    }
    const late = await this.#ask({ command: "list_out_of_date", args: { project_id: project.manifest.id } }).then(
      (answer) =>
        answer.answer === "out_of_date" ? new Map(answer.value.map((l) => [l.artifact_id, l.because])) : undefined,
      () => undefined,
    );
    const read = await Promise.all(
      all.map(async ({ id, made }): Promise<[string, Shape]> => {
        try {
          const { version } = refOf(made.artifact);
          return [
            id,
            { read: "done", shape: await this.#shape(made), version, late: late?.has(made.artifact.id) ?? false },
          ];
        } catch (error) {
          return [id, { read: "failed", why: said(error) }];
        }
      }),
    );
    // A later look has the newer answer.
    const fit = await this.#readFit(project, late);
    const since = Object.fromEntries(
      late ? exportsOf(project).map((a) => [a.id, this.#since(project, a, sourcesNow(project, a), late)]) : [],
    );
    if (this.#seen === project) {
      this.#set({ shapes: Object.fromEntries(read), fit, since });
      void this.#weighPrints(project);
    }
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

/** A point turned about zero by a quaternion. */
function turned([x, y, z]: Point, [a, b, c, w]: Turn): Point {
  const [p, q, r] = [2 * (b * z - c * y), 2 * (c * x - a * z), 2 * (a * y - b * x)];
  return [x + w * p + b * r - c * q, y + w * q + c * p - a * r, z + w * r + a * q - b * p];
}

function boxOf({ view: { positions } }: Made) {
  const [min, max]: [Point, Point] = [
    [Infinity, Infinity, Infinity],
    [-Infinity, -Infinity, -Infinity],
  ];
  for (let at = 0; at < positions.length; at++) {
    const [axis, value] = [(at % 3) as 0 | 1 | 2, positions[at] as number];
    min[axis] = Math.min(min[axis] as number, value);
    max[axis] = Math.max(max[axis] as number, value);
  }
  return { min, max };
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
export const processOf = ({ family }: Material, before?: Part): Process => {
  if (family !== "filament") return { process: "solid" };
  // Settings that were chosen for this part stay with it, whatever filament it moves to.
  const was = before?.mass.from === "calculated" ? before.mass.process : undefined;
  return was?.process === "printed" ? was : { process: "printed" };
};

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
