// What was sent while the agent worked and has not reached it yet.

import { Button } from "@openform/ui";
import { X } from "@openform/ui/icons";
import type { Queued } from "./store";
import { visible } from "./visible";

export function Lined({
  queued,
  onSend,
  onTakeBack,
}: {
  queued: Queued[];
  /** Only where the agent takes words while it works. */
  onSend: ((id: number) => void) | undefined;
  onTakeBack: (id: number) => void;
}) {
  if (!queued.length) return null;
  const sending = queued.some((q) => q.sending);
  return (
    <ul
      aria-label="Waiting for the agent"
      className="grid max-h-32 shrink-0 grid-cols-[minmax(0,1fr)] gap-1 overflow-auto text-sm"
    >
      {queued.map((q) => (
        <li key={q.id} className="flex items-center gap-2 rounded-xl bg-muted py-1 pr-1 pl-3">
          <span className="shrink-0 text-xs text-muted-foreground">{q.sending ? "Sending" : "Waiting"}</span>
          <span className="min-w-0 flex-1 truncate">{visible(q.text)}</span>
          {!q.sending && (
            <>
              {onSend && (
                <Button variant="ghost" size="sm" disabled={sending} onClick={() => onSend(q.id)}>
                  Send now
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Take back"
                title="Take back"
                onClick={() => onTakeBack(q.id)}
              >
                <X aria-hidden />
              </Button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
