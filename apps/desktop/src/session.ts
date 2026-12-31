// An open project, as the screen knows it. The core holds the truth: this
// holds what it last answered, and the text being typed until it is saved.
import type {
  ArtifactRef,
  Command,
  CommandError,
  Edit,
  NewResult,
  Notice,
  OpenedProject,
  ProjectRecord,
  RecordChange,
  RecordRef,
  Reply,
  Revision,
} from "@openform/contracts";
import { type BriefDraft, type DraftStore, localDrafts, type NewRequirement } from "./drafts";

export interface Brief {
  /** What is in the editor. */
  text: string;
  /** What the core holds, and the revision of it. */
  saved: string;
  revision: Revision | undefined;
  saving: boolean;
  /** Someone else changed it since it was read. Nothing is saved until the user picks one. */
  theirs: { text: string; revision: Revision | undefined } | undefined;
  problem: CommandError | undefined;
}

export interface SessionState {
  opened: OpenedProject | undefined;
  /** What is being waited for, in words. */
  busy: string | undefined;
  /** Why the last open or create failed. */
  error: CommandError | undefined;
  /** Counts the times a close was refused, so that the screen can show why. */
  refused: number;
  /** Which panel holds the text that stopped a close. */
  refusedBy: "brief" | "requirements";
  notices: Notice[];
  brief: Brief;
  /** Text from an earlier window that never reached the disk. Never put there unasked. */
  offered: BriefDraft | undefined;
  /** The requirement being typed. */
  requirement: NewRequirement & { adding: boolean; problem: CommandError | undefined };
}

export type Ask = (command: Command) => Promise<Reply>;

const emptyBrief: Brief = {
  text: "",
  saved: "",
  revision: undefined,
  saving: false,
  theirs: undefined,
  problem: undefined,
};

const noRequirement = { id: undefined, text: "", priority: "must", adding: false, problem: undefined } as const;

const start: SessionState = {
  opened: undefined,
  busy: undefined,
  error: undefined,
  refused: 0,
  refusedBy: "brief",
  notices: [],
  brief: emptyBrief,
  offered: undefined,
  requirement: noRequirement,
};

const strange: CommandError = {
  code: "internal",
  message: "openform gave an answer that this screen does not understand.",
  next_step: "Restart openform. Saved work is safe.",
};

const revisionOf = (changes: RecordChange[], record: "brief") =>
  changes.find((change) => change.target.record === record)?.revision;

/** Without an `id`, for what a project has one of, such as its name. */
const revisionIn = (opened: OpenedProject, record: RecordRef["record"], id: string | undefined) =>
  opened.revisions.find((r) => r.target.record === record && ("id" in r.target ? r.target.id : undefined) === id)
    ?.revision;

const withNew = (have: Notice[], more: Notice[]) => {
  const known = new Set(have.map((n) => JSON.stringify(n)));
  return [...have, ...more.filter((n) => !known.has(JSON.stringify(n)))];
};

const notWritable: CommandError = {
  code: "read_only",
  message: "The project cannot be changed now.",
  next_step: "Reload it once it can be.",
};

const notClosed: CommandError = {
  code: "invalid",
  message: "The project stayed open, because there is typed text that is not saved.",
  next_step: "Save it or add it, choose which text to keep, or copy and discard it.",
};

const READING = "Reading the folder again…";

/** What `busy` says while a project closes. */
export const CLOSING = "Closing…";

const notSaved: CommandError = {
  code: "invalid",
  message: "The window stayed open, because there is typed text that is not saved.",
  next_step: "Save it or add it, choose which text to keep, or copy and discard it. Then close the window again.",
};
export class Session {
  #state = start;
  #listeners = new Set<() => void>();
  #writes = 0;
  /** Counts how often the project was read, so that only the last reading counts. */
  #shows = 0;
  /** The reading that the screen shows as busy, while there is one. */
  #loud: Promise<boolean> | undefined;
  /** The quiet readings that the core has not answered yet. */
  #quiet: Promise<unknown> = Promise.resolve();
  /** Texts sent whose replies have not come. One that comes back from the core is ours. */
  #sent = new Set<string>();
  #saving: Promise<void> | undefined;
  /** Drafts of the open project that wait for the user to pick. */
  #kept: BriefDraft[] = [];

  constructor(
    readonly ask: Ask,
    readonly drafts: DraftStore = localDrafts,
  ) {}

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(change: Partial<SessionState>) {
    const before = this.#projectId;
    this.#state = { ...this.#state, ...change };
    const { error, opened, brief, requirement } = this.#state;
    // A refused close stops being news once the text is safe.
    if ((error === notClosed || error === notSaved) && !this.#unsaved()) {
      this.#state = { ...this.#state, error: undefined };
    }
    if (opened) {
      const id = opened.project.manifest.id;
      // A copy that got its own id takes its drafts with it.
      if (before && before !== id) this.drafts.write(before, { kept: [] });
      this.#state = { ...this.#state, offered: this.#kept[0] };
      this.drafts.write(id, {
        live: brief.text === brief.saved ? undefined : { text: brief.text, revision: brief.revision },
        kept: this.#kept,
        requirement: requirement.text
          ? { id: requirement.id, text: requirement.text, priority: requirement.priority }
          : undefined,
      });
    }
    for (const listener of this.#listeners) listener();
  }

  #setBrief(change: Partial<Brief>) {
    this.#set({ brief: { ...this.#state.brief, ...change } });
  }

  get #projectId() {
    return this.#state.opened?.project.manifest.id;
  }

  create(folder: string, name: string) {
    return this.#show("Creating the project…", { command: "create_project", args: { folder, name } });
  }

  /** A copy of the example that comes with openform, in a new folder in `parent`. */
  createExample(parent: string, example?: string) {
    const args = { parent, ...(example && { example }) };
    return this.#show("Copying the example…", { command: "create_example", args });
  }

  async open(folder: string) {
    return this.#show("Opening the project…", { command: "open_project", args: { folder } });
  }

  /** Reads the folder again. Text that is not saved yet stays in the editor. */
  async reload() {
    const folder = this.#state.opened?.folder;
    if (!folder) return;
    // One that is under way reads again when something was written meanwhile. It is
    // waited for, or the next write would go on top of what is no longer there.
    if (this.#state.busy === READING) return void (await this.#loud);
    this.#loud = this.#show(READING, { command: "open_project", args: { folder } });
    await this.#loud;
  }

  /**
   * The same, after agents or another program changed records. It does not show
   * that it is busy. It says whether the folder was read: not when it gave way.
   */
  async refresh(): Promise<boolean> {
    const folder = this.#state.opened?.folder;
    if (!folder) return false;
    const reading = this.#show(undefined, { command: "open_project", args: { folder } });
    this.#quiet = Promise.all([this.#quiet, reading]);
    return reading;
  }

  async makeIndependent() {
    const project_id = this.#projectId;
    if (project_id) {
      this.#set({ notices: this.#state.notices.filter((n) => n.notice !== "copied") });
      await this.#show("Giving this copy its own id…", { command: "make_independent", args: { project_id } });
    }
  }

  /** Without `busy` it stays unseen: it gives way to all that the user does meanwhile, and its failure is not told. */
  async #show(busy: string | undefined, command: Command): Promise<boolean> {
    if (this.#state.busy) return false;
    const before = this.#state.opened;
    this.#shows += 1;
    const mine = this.#shows;
    if (busy) this.#set({ busy, error: undefined });
    let next = command;
    let opened: OpenedProject | undefined;
    // The core tells of each thing once, so what every reply told is kept.
    let told: Notice[] = [];
    for (;;) {
      const writes = this.#writes;
      const reply = await this.ask(next);
      if (!busy && (this.#shows !== mine || this.#state.busy || reply.result === "failed")) return false;
      if (reply.result === "failed" || reply.answer.answer !== "project") {
        const error = reply.result === "failed" ? reply.error : strange;
        if (opened) {
          this.#set({ error });
          break;
        }
        this.#set({ busy: undefined, error });
        return false;
      }
      opened = reply.answer.value;
      told = withNew(told, opened.notices);
      // A write that finishes while the folder is being read makes what was read
      // out of date, so it is read once more. Only read: not the command again.
      if (writes === this.#writes) break;
      next = { command: "open_project", args: { folder: opened.folder } };
    }
    const text = opened.project.brief;
    const revision = revisionOf(opened.revisions, "brief");
    const { brief, notices } = this.#state;
    const same = before?.folder === opened.folder;
    let requirement: SessionState["requirement"] = this.#state.requirement;
    if (!same) {
      this.#sent.clear();
      const found = this.drafts.read(opened.project.manifest.id);
      this.#kept = [...found.kept, ...(found.live ? [found.live] : [])].filter(
        (draft, at, all) => draft.text !== text && all.findIndex((d) => d.text === draft.text) === at,
      );
      const typed = found.requirement;
      const added = opened.project.requirements.some((r) => r.id === typed?.id && r.text === typed?.text.trim());
      requirement = typed && !added ? { ...noRequirement, ...typed } : noRequirement;
    }
    // The core has what was sent, though its reply never came.
    const ours = same && this.#sent.has(text);
    // Only what was typed here and not saved is worth keeping, and only for this same folder.
    const typed = same && brief.text !== brief.saved && brief.text !== text;
    this.#set({
      busy: undefined,
      opened,
      requirement,
      // Only the user takes a notice away.
      notices: same ? withNew(notices, told) : told,
      brief: typed
        ? {
            ...emptyBrief,
            text: brief.text,
            saved: ours ? text : brief.saved,
            revision: ours ? revision : brief.revision,
            theirs: ours || brief.revision === revision ? undefined : { text, revision },
          }
        : { ...emptyBrief, text, saved: text, revision },
    });
    return true;
  }

  typeRequirement(change: Partial<Pick<NewRequirement, "text" | "priority">>) {
    if (this.#state.busy === CLOSING) return;
    this.#set({ requirement: { ...this.#state.requirement, ...change } });
  }

  discardRequirement() {
    this.#set({ requirement: noRequirement });
  }

  /** Adds the typed requirement, and reads the project again so that it is listed. */
  async addRequirement() {
    const project_id = this.#projectId;
    const typed = this.#state.requirement;
    const text = typed.text.trim();
    if (!project_id || !text || typed.adding || this.#state.busy === CLOSING) return false;
    if (this.#state.opened?.access.mode !== "read_write") return false;
    // Kept for the next try: a first try whose reply was lost must not become a second requirement.
    const id = typed.id ?? crypto.randomUUID();
    this.#set({ requirement: { ...typed, id, adding: true, problem: undefined } });
    const value = { id, text, priority: typed.priority };
    const write = (based_on?: string) =>
      this.ask({
        command: "change_project",
        args: {
          project_id,
          edits: [
            {
              edit: "write",
              record: { record: "requirement", value },
              ...(based_on === undefined ? {} : { based_on }),
            },
          ],
        },
      });
    let reply = await write();
    const there =
      reply.result === "failed"
        ? reply.error.conflicts?.find((c) => c.target.record === "requirement" && c.target.id === id)?.now
        : undefined;
    let done = false;
    if (there?.record.record === "requirement") {
      // The first try did arrive. Change it only if the words have changed since.
      done = there.record.value.text === text && there.record.value.priority === value.priority;
      if (!done) reply = await write(there.revision);
    }
    if (this.#projectId !== project_id) return false;
    const now = this.#state.requirement;
    if (!done && reply.result === "failed") {
      this.#set({ requirement: { ...now, adding: false, problem: reply.error } });
      return false;
    }
    this.#writes += 1;
    if (reply.result === "done" && reply.answer.answer === "changed") {
      this.#set({ notices: withNew(this.#state.notices, reply.answer.value.notices) });
    }
    // Words typed while it was on its way are the next requirement.
    this.#set({ requirement: now.text.trim() === text ? noRequirement : { ...now, id: undefined, adding: false } });
    await this.reload();
    return true;
  }

  /**
   * Writes records, each on top of the revision that was read, and reads the
   * project again. Gives back why it did not happen, in words for the screen.
   * `gone` is taken away with the same change: all of it happens, or none.
   */
  write(records: ProjectRecord[], gone: RecordRef[] = []): Promise<CommandError | undefined> {
    return this.#change((opened) => [
      ...gone.flatMap((target): Edit[] => {
        const based_on = revisionIn(opened, target.record, "id" in target ? target.id : undefined);
        // One that is not there any more needs no taking away.
        return based_on === undefined ? [] : [{ edit: "remove", target, based_on }];
      }),
      ...records.map((record): Edit => {
        const id = typeof record.value === "object" && "id" in record.value ? record.value.id : undefined;
        const based_on = revisionIn(opened, record.record, id);
        return { edit: "write", record, ...(based_on === undefined ? {} : { based_on }) };
      }),
    ]);
  }

  /** Takes records away, all of them or none. */
  remove(targets: RecordRef[]): Promise<CommandError | undefined> {
    return this.write([], targets);
  }

  /** Adds a copy of an older version of a result as its newest one. */
  async restoreResult(result: ArtifactRef): Promise<CommandError | undefined> {
    return this.#send((project_id) => ({ command: "restore_result", args: { project_id, result } }));
  }

  /** Saves something that was made, and reads the project again. */
  async saveResult(result: NewResult): Promise<CommandError | undefined> {
    return this.#send((project_id) => ({ command: "save_result", args: { project_id, result } }));
  }

  #change(edits: (opened: OpenedProject) => Edit[]) {
    return this.#send((project_id, opened) => ({
      command: "change_project",
      args: { project_id, edits: edits(opened) },
    }));
  }

  async #send(command: (project_id: string, opened: OpenedProject) => Command): Promise<CommandError | undefined> {
    const { opened, busy } = this.#state;
    const project_id = this.#projectId;
    if (!opened || !project_id || busy === CLOSING || opened.access.mode !== "read_write") return notWritable;
    const reply = await this.ask(command(project_id, opened));
    if (this.#projectId !== project_id) return undefined;
    if (reply.result === "failed") {
      // What was on screen is old. Read it again, so that the next try is on top of it.
      if (reply.error.conflicts?.length) await this.reload();
      return reply.error;
    }
    this.#writes += 1;
    const { answer } = reply;
    const changed =
      answer.answer === "changed" ? answer.value : answer.answer === "saved" ? answer.value.changed : undefined;
    if (changed) this.#set({ notices: withNew(this.#state.notices, changed.notices) });
    await this.reload();
    return undefined;
  }

  /** Puts an earlier draft into the editor. Where the disk has moved on, both are shown. */
  takeDraft() {
    const draft = this.#kept[0];
    const { brief, opened, busy } = this.#state;
    if (!draft || busy === CLOSING || opened?.access.mode !== "read_write") return;
    this.#kept = this.#kept.slice(1);
    // What is in the editor and not saved waits its turn, and is not written over.
    if (brief.text !== brief.saved) this.#kept.push({ text: brief.text, revision: brief.revision });
    const moved = draft.revision !== brief.revision;
    this.#setBrief({
      text: draft.text,
      theirs: moved ? { text: brief.saved, revision: brief.revision } : brief.theirs,
    });
  }

  dropDraft() {
    this.#kept = this.#kept.slice(1);
    this.#set({});
  }

  /** Saves what can be saved, then closes. Refuses while text would be lost. */
  async close() {
    // A reading that the screen shows ends by itself. Closing waits for it, so that the press is not lost.
    while (this.#state.busy === READING) await this.#loud;
    const project_id = this.#projectId;
    if (!project_id || this.#state.busy) return false;
    // From here the editor takes no more text, so none can arrive after the last save.
    this.#set({ busy: CLOSING });
    await this.save();
    if (this.#unsaved()) {
      this.#refuse(notClosed);
      return false;
    }
    // One that arrives after the project was closed would open it again.
    await this.#quiet;
    const reply = await this.ask({ command: "close_project", args: { project_id } });
    if (reply.result === "failed" && reply.error.code !== "not_found") {
      this.#set({ busy: undefined, error: reply.error });
      return false;
    }
    this.#set(start);
    return true;
  }

  /**
   * Whether the window may close: saves first, and says why not when typed text
   * would be lost.
   */
  async mayClose() {
    // The editor is locked while the answer is found, and stays so if it is yes.
    if (!this.#state.busy) this.#set({ busy: CLOSING });
    await this.save();
    if (!this.#unsaved()) return true;
    this.#refuse(notSaved);
    return false;
  }

  /** Saves the brief, and says whether all of it is on the disk now. */
  async saved() {
    await this.save();
    return this.#state.brief.text === this.#state.brief.saved;
  }

  /** Takes text again, because the window stays open after all. */
  goOn() {
    if (this.#state.busy === CLOSING) this.#set({ busy: undefined });
  }

  /** Typed text that is not on disk, whether or not it can be saved now. */
  #unsaved() {
    const { brief, opened, requirement } = this.#state;
    return opened !== undefined && (brief.text !== brief.saved || requirement.text.trim() !== "");
  }

  #refuse(error: CommandError) {
    const { brief } = this.#state;
    const refusedBy = brief.text === brief.saved ? "requirements" : "brief";
    this.#set({ busy: undefined, error, refused: this.#state.refused + 1, refusedBy });
  }

  /** Puts the typed text aside, so that a project can be closed without it. */
  discard() {
    this.#setBrief({ text: this.#state.brief.saved, theirs: undefined, problem: undefined });
  }

  type(text: string) {
    if (this.#state.busy !== CLOSING) this.#setBrief({ text });
  }

  /** Saves the brief. Runs one at a time, and again when more was typed meanwhile. */
  save(): Promise<void> {
    this.#saving ??= this.#save().finally(() => {
      this.#saving = undefined;
    });
    return this.#saving;
  }

  async #save() {
    for (;;) {
      const { opened, brief } = this.#state;
      const project_id = this.#projectId;
      if (!opened || !project_id || opened.access.mode !== "read_write") return;
      if (brief.theirs || brief.text === brief.saved) return;
      const sent = brief.text;
      // The last failure stays on screen until this one succeeds. Taking it away
      // would take its buttons away from under the pointer.
      this.#setBrief({ saving: true });
      this.#sent.add(sent);
      const reply = await this.ask({
        command: "change_project",
        args: {
          project_id,
          edits: [
            {
              edit: "write",
              record: { record: "brief", value: sent },
              ...(brief.revision === undefined ? {} : { based_on: brief.revision }),
            },
          ],
        },
      });
      // Another project may have been opened while this was on its way.
      if (this.#projectId !== project_id) return;
      if (reply.result === "failed") {
        const conflict = reply.error.conflicts?.find((c) => c.target.record === "brief");
        if (conflict) {
          const record = conflict.now?.record;
          const theirs = record?.record === "brief" ? record.value : "";
          // An earlier save of ours, whose reply came too late. Carry on from it.
          if (this.#sent.delete(theirs)) {
            this.#setBrief({ saved: theirs, revision: conflict.now?.revision });
            continue;
          }
          this.#setBrief({
            saving: false,
            problem: undefined,
            theirs: { text: theirs, revision: conflict.now?.revision },
          });
        } else {
          this.#setBrief({ saving: false, problem: reply.error });
        }
        return;
      }
      if (reply.answer.answer !== "changed") {
        this.#setBrief({ saving: false, problem: strange });
        return;
      }
      const { changes, outside, notices } = reply.answer.value;
      this.#writes += 1;
      this.#sent.clear();
      this.#setBrief({ saving: false, problem: undefined, saved: sent, revision: revisionOf(changes, "brief") });
      this.#set({ notices: withNew(this.#state.notices, notices) });
      // Another program changed other records. Read them, so the lists are right.
      if (outside.length > 0) await this.reload();
    }
  }

  /** After a conflict: keep the typed text, and save it over the other. */
  async keepMine() {
    const { theirs } = this.#state.brief;
    if (!theirs) return;
    this.#setBrief({ theirs: undefined, saved: theirs.text, revision: theirs.revision });
    await this.save();
  }

  keepTheirs() {
    const { theirs } = this.#state.brief;
    if (!theirs) return;
    this.#setBrief({ theirs: undefined, text: theirs.text, saved: theirs.text, revision: theirs.revision });
  }

  /** Something the core told by itself. */
  /** Says why something that went on beside an open project did not work. */
  fail(error: CommandError | undefined) {
    this.#set({ error });
  }

  tell(notice: Notice) {
    this.#set({ notices: withNew(this.#state.notices, [notice]) });
  }

  /** Takes away every notice of a kind, because there is nothing left to do about it. */
  forget(kind: Notice["notice"]) {
    this.#set({ notices: this.#state.notices.filter((n) => n.notice !== kind) });
  }

  dismiss(at: number) {
    this.#set({ notices: this.#state.notices.filter((_, n) => n !== at) });
  }
}
