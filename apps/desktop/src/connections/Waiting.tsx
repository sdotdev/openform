// openform's own question is asked on the AI connections screen. While that
// screen is closed, this line says that it waits and leads there.

import { Button } from "@openform/ui";
import type { OnBatch } from "../crew";
import type { Ask } from "../session";
import { useConnections } from "./store";

export function Waiting({ ask, onBatch, hidden, open }: Props) {
  const { list, questions } = useConnections(ask, onBatch);
  // Only a connection being worked on asks on that screen.
  const waits = !hidden && questions.length > 0 && list?.some((c) => c.busy !== undefined);
  return (
    <div role="status">
      {waits && (
        <p className="flex flex-wrap items-center gap-2 border-b bg-muted px-3 py-2">
          openform is waiting for your yes or no before it starts an AI program.
          <Button size="sm" onClick={open}>
            Show the question
          </Button>
        </p>
      )}
    </div>
  );
}

interface Props {
  ask: Ask;
  onBatch: OnBatch;
  /** The screen that shows the question is open. */
  hidden: boolean;
  open: () => void;
}
