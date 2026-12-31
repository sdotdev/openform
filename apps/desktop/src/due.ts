// Words that the user pressed Send on and that no AI has had yet: from the first
// screen, also with "@" and a project, or while a start needed something first. The chat sends them as soon as
// it can, without a second press. Kept only while the app runs, so nothing goes
// out on a later day.
import type { ProjectId } from "@openform/contracts";

export interface Due {
  words: string;
  /** For the chat that an "@"-named project has. Without it they are a first request. */
  into?: boolean;
  /** No AI could take them at the press, so they wait for one that works. */
  waited?: boolean;
  /** What stood when they were last tried. They are tried again only when it changes. */
  tried?: string;
}

const due = new Map<ProjectId, Due>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

/** CAD files from the first screen, which become parts once their project is on screen. */
const parts = new Map<ProjectId, File[]>();
export const setParts = (id: ProjectId, files: File[]) => {
  if (!files.length) return;
  parts.set(id, files);
  tell();
};
export const hasParts = (id: ProjectId) => parts.has(id);
export const takeParts = (id: ProjectId) => {
  const files = parts.get(id);
  parts.delete(id);
  return files;
};

export const dueFor = (id: ProjectId) => due.get(id);

export function setDue(id: ProjectId, next: Due | undefined) {
  if (next) due.set(id, next);
  else if (!due.delete(id)) return;
  tell();
}

export function onDue(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
