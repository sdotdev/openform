// "Explain" on a line of code: a small model says what it does, in a box on the
// line. Nothing goes into the chat.
import { Button } from "@openform/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@openform/ui/components/popover";
import { useContext, useRef, useState } from "react";
import { SessionsContext, useSessions } from "./context";
import type { SessionStore } from "./store";

interface Props {
  line: number;
  /** The line and what is around it, made when asked. */
  code: () => string;
  onOpenChange: (open: boolean) => void;
}

/** Nothing while there is no session whose AI could be asked. */
export function ExplainLine(props: Props) {
  const store = useContext(SessionsContext);
  return store ? <Key store={store} {...props} /> : null;
}

function Key({ store, line, code, onOpenChange }: Props & { store: SessionStore }) {
  useSessions(store);
  const [said, setSaid] = useState<{ text?: string; problem?: string }>();
  // Only the last asking is shown.
  const asked = useRef(0);
  const session = store.current();
  if (!session) return null;
  const ask = async () => {
    const mine = ++asked.current;
    setSaid({});
    const next = await store.explain(session.id, code());
    if (mine === asked.current) setSaid(next);
  };
  return (
    <Popover
      onOpenChange={(open) => {
        onOpenChange(open);
        if (open) void ask();
        else asked.current++;
      }}
    >
      <PopoverTrigger
        render={<Button variant="outline" size="xs" className="h-5" aria-label={`Explain line ${line + 1}`} />}
      >
        Explain
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" className="max-h-72 overflow-auto font-sans">
        <p role="status" className={said?.text ? "whitespace-pre-wrap" : "text-muted-foreground"}>
          {said?.text ?? said?.problem ?? "Explaining…"}
        </p>
        {said?.problem && (
          <Button variant="outline" size="xs" className="self-start" onClick={() => void ask()}>
            Try again
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
