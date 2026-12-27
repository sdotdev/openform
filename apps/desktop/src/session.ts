// The one open project, as the screen knows it. The core holds the truth: this
// holds what it last answered, and the text being typed until it is saved.
import type {
  Command,
  CommandError,
  Notice,
  OpenedProject,
  Priority,
  RecordChange,
  Reply,
  Revision,
} from "@openform/contracts";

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
  notices: Notice[];
  brief: Brief;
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

const start: SessionState = { opened: undefined, busy: undefined, error: undefined, notices: [], brief: emptyBrief };

const strange: CommandError = {
  code: "internal",
  message: "openform gave an answer that this screen does not understand.",
  next_step: "Restart openform. Saved work is safe.",
};

const revisionOf = (changes: RecordChange[], record: "brief") =>
  changes.find((change) => change.target.record === record)?.revision;

export class Session {
  #state = start;
  #listeners = new Set<() => void>();
  #saving: Promise<void> | undefined;

  constructor(readonly ask: Ask) {}

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(change: Partial<SessionState>) {
    this.#state = { ...this.#state, ...change };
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

  async open(folder: string) {
    return this.#show("Opening the project…", { command: "open_project", args: { folder } });
  }

  /** Reads the folder again. Text that is not saved yet stays in the editor. */
  async reload() {
    const folder = this.#state.opened?.folder;
    if (folder) await this.#show("Reading the folder again…", { command: "open_project", args: { folder } });
  }

  async makeIndependent() {
    const project_id = this.#projectId;
    if (project_id) {
      await this.#show("Giving this copy its own id…", { command: "make_independent", args: { project_id } });
    }
  }

  async #show(busy: string, command: Command): Promise<boolean> {
    if (this.#state.busy) return false;
    const before = this.#state.opened;
    this.#set({ busy, error: undefined });
    const reply = await this.ask(command);
    if (reply.result === "failed") {
      this.#set({ busy: undefined, error: reply.error });
      return false;
    }
    if (reply.answer.answer !== "project") {
      this.#set({ busy: undefined, error: strange });
      return false;
    }
    const opened = reply.answer.value;
    const text = opened.project.brief;
    const revision = revisionOf(opened.revisions, "brief");
    const { brief } = this.#state;
    // Only what was typed here and not saved is worth keeping, and only for this same folder.
    const typed = before?.folder === opened.folder && brief.text !== brief.saved && brief.text !== text;
    this.#set({
      busy: undefined,
      opened,
      notices: opened.notices,
      brief: typed
        ? {
            ...emptyBrief,
            text: brief.text,
            saved: brief.saved,
            revision: brief.revision,
            theirs: brief.revision === revision ? undefined : { text, revision },
          }
        : { ...emptyBrief, text, saved: text, revision },
    });
    return true;
  }

  /** Saves what can be saved, then closes. Refuses while text would be lost. */
  /** Adds one requirement, and reads the project again so that it is listed. */
  async addRequirement(text: string, priority: Priority) {
    const project_id = this.#projectId;
    if (!project_id || this.#state.opened?.access.mode !== "read_write") return false;
    const reply = await this.ask({
      command: "change_project",
      args: {
        project_id,
        edits: [
          { edit: "write", record: { record: "requirement", value: { id: crypto.randomUUID(), text, priority } } },
        ],
      },
    });
    if (this.#projectId !== project_id) return false;
    if (reply.result === "failed") {
      this.#set({ error: reply.error });
      return false;
    }
    await this.reload();
    return true;
  }

  async close() {
    const project_id = this.#projectId;
    if (!project_id || this.#state.busy) return false;
    await this.save();
    const { brief } = this.#state;
    if (brief.text !== brief.saved && this.#state.opened?.access.mode === "read_write") return false;
    this.#set({ busy: "Closing…" });
    const reply = await this.ask({ command: "close_project", args: { project_id } });
    if (reply.result === "failed" && reply.error.code !== "not_found") {
      this.#set({ busy: undefined, error: reply.error });
      return false;
    }
    this.#set(start);
    return true;
  }

  /** Puts the typed text aside, so that a project can be closed without it. */
  discard() {
    this.#setBrief({ text: this.#state.brief.saved, theirs: undefined, problem: undefined });
  }

  type(text: string) {
    this.#setBrief({ text });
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
      this.#setBrief({ saving: true, problem: undefined });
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
          this.#setBrief({ saving: false, theirs: { text: theirs, revision: conflict.now?.revision } });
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
      this.#setBrief({ saving: false, saved: sent, revision: revisionOf(changes, "brief") });
      this.#set({ notices: [...this.#state.notices, ...notices] });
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

  dismiss(at: number) {
    this.#set({ notices: this.#state.notices.filter((_, n) => n !== at) });
  }
}
