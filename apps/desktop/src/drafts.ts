// Typed text that is not saved yet, kept on this computer as it is typed. The
// window can end without asking (a crash, a shutdown, a forced quit), and then
// this is what brings the text back.
import type { Priority, Revision } from "@openform/contracts";

export interface BriefDraft {
  text: string;
  /** The revision it was typed over. */
  revision: Revision | undefined;
}

export interface NewRequirement {
  /** Set from the first try to add it, so that another try is the same one. */
  id: string | undefined;
  text: string;
  priority: Priority;
}

export interface Drafts {
  /** What is in the editor and not saved. */
  live?: BriefDraft | undefined;
  /** Text from earlier windows, which the user has not yet picked or dropped. */
  kept: BriefDraft[];
  requirement?: NewRequirement | undefined;
}

export interface DraftStore {
  read(projectId: string): Drafts;
  write(projectId: string, drafts: Drafts): void;
}

/** Text typed for a project and never saved to it. It is project work, not a setting. */
export const DRAFT_KEYS = "openform.draft.";
const key = (projectId: string) => `${DRAFT_KEYS}${projectId}`;
const isDraft = (x: unknown): x is BriefDraft => typeof (x as BriefDraft | undefined)?.text === "string";

export const localDrafts: DraftStore = {
  read(projectId) {
    try {
      const found = JSON.parse(localStorage.getItem(key(projectId)) ?? "null") as Partial<Drafts> | null;
      return {
        live: isDraft(found?.live) ? found.live : undefined,
        kept: Array.isArray(found?.kept) ? found.kept.filter(isDraft) : [],
        requirement: typeof found?.requirement?.text === "string" ? found.requirement : undefined,
      };
    } catch {
      return { kept: [] };
    }
  },
  write(projectId, drafts) {
    try {
      if (!drafts.live && !drafts.requirement && drafts.kept.length === 0) localStorage.removeItem(key(projectId));
      else localStorage.setItem(key(projectId), JSON.stringify(drafts));
    } catch {
      // Full or refused storage: the text is still on screen.
    }
  },
};
