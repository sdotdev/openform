// Keeps the open project on screen as it is on the disk while agents work on it.
import { isKnown, type ProjectId } from "@openform/contracts";
import { useEffect } from "react";
import type { OnBatch } from "./crew";
import type { Session } from "./session";

/** Many changes come together, so the project is read once for all of them. */
export const READ_AFTER_MS = 500;

export function useFollow(
  session: Session,
  projectId: ProjectId | undefined,
  onBatch: OnBatch,
  /** For a view's own window, which changes nothing itself: the user's changes are news to it too. */
  everyChange = false,
) {
  useEffect(() => {
    if (!projectId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      timer ??= setTimeout(async () => {
        timer = undefined;
        // What is being read now may have been read before the change.
        if (session.getState().busy) later();
        else await session.refresh();
      }, READ_AFTER_MS);
    };
    const deafen = onBatch(({ stream, events }) => {
      if (stream.stream !== "project" || stream.project_id !== projectId) return;
      // The screen reads its own changes itself.
      if (
        events.some((e) => isKnown(e) && e.kind === "project.changed" && (everyChange || e.payload.by.who !== "user"))
      )
        later();
    });
    return () => {
      deafen();
      clearTimeout(timer);
    };
  }, [session, projectId, onBatch, everyChange]);
}
