// The CAD work of each project that is on screen, so that an agent's question can
// be saved into the project that it is about, and into no other.

import type { Session } from "../session";
import type { CadHolder } from "./context";

const all = new Map<CadHolder, Session>();

/** Notes one. Gives back how it is forgotten again. */
export function opened(session: Session, holder: CadHolder): () => void {
  all.set(holder, session);
  return () => void all.delete(holder);
}

export const sessionOf = (projectId: string) =>
  [...all.values()].find((s) => s.getState().opened?.project.manifest.id === projectId);

export async function cadOf(projectId: string) {
  for (const [holder, session] of all) {
    if (session.getState().opened?.project.manifest.id === projectId) return holder.get();
  }
  return undefined;
}
