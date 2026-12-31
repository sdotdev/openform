// The projects that are open at once. Each has a session of its own, which holds its
// typed text whether or not it is on screen. One more session is always there without a
// project: that of the first screen, where the next one is opened.
import type { Notice } from "@openform/contracts";
import type { Session } from "./session";

export interface ProjectsState {
  /** In the order in which they were opened. */
  open: readonly Session[];
  /** The one on screen. Without a project it is the first screen. */
  shown: Session;
}

const idOf = (session: Session) => session.getState().opened?.project.manifest.id;

export class Projects {
  #state: ProjectsState;
  /** The session that has no project yet. */
  #next: Session;
  #listeners = new Set<() => void>();

  constructor(readonly make: () => Session) {
    this.#next = this.#fresh();
    this.#state = { open: [], shown: this.#next };
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(change: Partial<ProjectsState>) {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  /** Whoever opens or closes a project asks its session, so this only follows them. */
  #fresh() {
    const session = this.make();
    const forget = session.subscribe(() => {
      const isOpen = session.getState().opened !== undefined;
      if (session === this.#next) {
        if (isOpen) this.#joined(session, forget);
      } else if (!isOpen) {
        forget();
        this.#left(session);
      }
    });
    return session;
  }

  #joined(session: Session, forget: () => void) {
    const wasShown = this.#state.shown === session;
    this.#next = this.#fresh();
    const { open } = this.#state;
    const same = open.find((one) => idOf(one) === idOf(session));
    if (!same) {
      this.#set({ open: [...open, session], ...(wasShown && { shown: session }) });
      return;
    }
    // It is open already, and the core has read it again. That session has what the user
    // typed, so it stays, and hears what was told only once.
    forget();
    const told: Notice[] = session.getState().notices;
    this.#set({ shown: wasShown ? same : this.#state.shown });
    for (const notice of told) same.tell(notice);
    void same.reload();
  }

  #left(session: Session) {
    const { open, shown } = this.#state;
    const at = open.indexOf(session);
    const rest = open.filter((one) => one !== session);
    // The one that stood after it, as in other programs with tabs.
    const beside = rest[at] ?? rest.at(-1) ?? this.#next;
    this.#set({ open: rest, shown: shown === session ? beside : shown });
  }

  show(session: Session) {
    if (session !== this.#state.shown && this.#state.open.includes(session)) this.#set({ shown: session });
  }

  /** To the first screen. The projects stay open, and what works in them goes on. */
  home() {
    if (this.#state.shown !== this.#next) this.#set({ shown: this.#next });
  }

  /** Sends off all text that is not saved yet. */
  async save() {
    await Promise.all(this.#state.open.map((one) => one.save()));
  }

  /** Whether the window may close. If not, it shows the first project that has a reason. */
  /** Takes text again in all of them, because the window stays open after all. */
  goOn() {
    for (const one of this.#state.open) one.goOn();
  }

  async mayClose() {
    // All at once: from here on none of them takes text that would come too late.
    const all = [...this.#state.open];
    const may = await Promise.all(all.map((one) => one.mayClose()));
    const first = all[may.indexOf(false)];
    if (!first) return true;
    for (const [n, one] of all.entries()) if (may[n]) one.goOn();
    this.show(first);
    return false;
  }
}
