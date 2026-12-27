// Says at the top of the project that a question waits, wherever the user is.

import { Button } from "@openform/ui";
import { useSessions } from "./context";
import type { SessionStore } from "./store";

export function Waiting({ store, onReview }: { store: SessionStore; onReview: () => void }) {
  const [first, ...more] = useSessions(store).approvals;
  return (
    <div aria-live="assertive">
      {first && (
        <p className="flex flex-wrap items-center gap-2 border-b bg-status-warn-soft px-3 py-1.5 text-status-warn">
          Waiting for your answer: {first.title}
          {more.length > 0 && ` (and ${more.length} more)`}
          <Button size="sm" variant="outline" onClick={onReview}>
            Review
          </Button>
        </p>
      )}
    </div>
  );
}
