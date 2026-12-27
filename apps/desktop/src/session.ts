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
  /** Counts the times a close was refused, so that the screen can show why. */
  refused: number;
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

const start: SessionState = {
  opened: undefined,
  busy: undefined,
  error: undefined,
  refused: 0,
  notices: [],
  brief: emptyBrief,
};

const strange: CommandError = {
  code: "internal",
  message: "openform gave an answer that this screen does not understand.",
  next_step: "Restart openform. Saved work is safe.",
};

const revisionOf = (changes: RecordChange[], record: "brief") =>
  changes.find((change) => change.target.record === record)?.revision;

const withNew = (have: Notice[], more: Notice[]) => {
  const known = new Set(have.map((n) => JSON.stringify(n)));
  return [...have, ...more.filter((n) => !known.has(JSON.stringify(n)))];
};

const notClosed: CommandError = {
  code: "invalid",
  message: "The project stayed open, because the brief has text that is not saved.",
  next_step: "In the Brief panel, save it, choose which text to keep, or copy and discard it.",
};

/** What `busy` says while a project closes. */
export const CLOSING = "Closing…";

const notSaved: CommandError = {
  code: "invalid",
  message: "The window stayed open, because the brief has text that is not saved.",
  next_step:
    "In the Brief panel, save it, choose which text to keep, or copy and discard it. Then close the window again.",
};
export class Session {
  #state = start;
  #listeners = new Set<() => void>();
  #writes = 0;
  /** Texts sent whose replies have not come. One that comes back from the core is ours. */
  #sent = new Set<string>();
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
      this.#set({ notices: this.#state.notices.filter((n) => n.notice !== "copied") });
      await this.#show("Giving this copy its own id…", { command: "make_independent", args: { project_id } });
    }
  }

  async #show(busy: string, command: Command): Promise<boolean> {
    if (this.#state.busy) return false;
    const before = this.#state.opened;
    this.#set({ busy, error: undefined });
    let reply: Awaited<ReturnType<Ask>>;
    let writes: number;
    // A save that finishes while the folder is being read makes what was read
    // out of date, so it is read once more.
    do {
      writes = this.#writes;
      reply = await this.ask(command);
    } while (reply.result === "done" && writes !== this.#writes);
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
    const { brief, notices } = this.#state;
    const same = before?.folder === opened.folder;
    if (!same) this.#sent.clear();
    // The core has what was sent, though its reply never came.
    const ours = same && this.#sent.has(text);
    // Only what was typed here and not saved is worth keeping, and only for this same folder.
    const typed = same && brief.text !== brief.saved && brief.text !== text;
    this.#set({
      busy: undefined,
      opened,
      // The core tells of each thing once, so only the user takes a notice away.
      notices: same ? withNew(notices, opened.notices) : opened.notices,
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

  /** Saves what can be saved, then closes. Refuses while text would be lost. */
  async close() {
    const project_id = this.#projectId;
    if (!project_id || this.#state.busy) return false;
    // From here the editor takes no more text, so none can arrive after the last save.
    this.#set({ busy: CLOSING });
    await this.save();
    if (this.#unsaved()) {
      this.#refuse(notClosed);
      return false;
    }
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
    await this.save();
    if (!this.#unsaved()) return true;
    this.#refuse(notSaved);
    return false;
  }

  /** Typed text that is not on disk, whether or not it can be saved now. */
  #unsaved() {
    const { brief, opened } = this.#state;
    return opened !== undefined && brief.text !== brief.saved;
  }

  #refuse(error: CommandError) {
    this.#set({ busy: undefined, error, refused: this.#state.refused + 1 });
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

  dismiss(at: number) {
    this.#set({ notices: this.#state.notices.filter((_, n) => n !== at) });
  }
}
