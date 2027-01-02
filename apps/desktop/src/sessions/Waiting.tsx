// Says at the top of the project that a question waits, while the question
// itself is not on screen, so that nothing is asked twice.

import { Button } from "@openform/ui";
import { useEffect, useState } from "react";
import { Notify } from "../features/shell/Notifications";
import { useSessions } from "./context";
import { explain } from "./explain";
import type { SessionStore } from "./store";

/** Whether the question's card can be seen. Until it is known, it counts as seen. */
function useSeen(id: string | undefined) {
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    if (!id) return;
    const card = document.querySelector(`[data-approval="${CSS.escape(id)}"]`);
    if (!card) return setSeen(false);
    const watch = new IntersectionObserver((all) => setSeen(all.at(-1)?.isIntersecting ?? false));
    watch.observe(card);
    return () => {
      watch.disconnect();
      setSeen(true);
    };
  }, [id]);
  return seen;
}

export function Waiting({ store, folder, onReview }: { store: SessionStore; folder: string; onReview: () => void }) {
  const [first, ...more] = useSessions(store).approvals;
  const seen = useSeen(first?.id);
  return (
    <Notify>
      {first && !seen && (
        <p
          data-notice="warn"
          className="flex flex-wrap items-center gap-2 border-b bg-status-warn-soft px-3 py-1.5 text-status-warn"
        >
          <span className="min-w-0">
            Waiting for your answer. {explain(first, folder).sentence}
            {more.length > 0 && ` (and ${more.length} more)`}
          </span>
          <Button size="sm" variant="outline" className="ml-auto shrink-0" data-leaves onClick={onReview}>
            Review
          </Button>
        </p>
      )}
    </Notify>
  );
}
