// A key that asks the AI for one thing, in one press. While the AI is at work it
// is sent as soon as that ends. With no session, or with words of the user's own
// in the chat's box, it waits there instead.
import { Button } from "@openform/ui";
import { useContext, useEffect, useState } from "react";
import { SessionsContext, useSessions } from "./context";
import { PutInChat } from "./PutInChat";
import type { SessionStore } from "./store";
import { providerName } from "./words";

interface Asking {
  label: (agent: string) => string;
  text: () => string;
}

/** Nothing when this project can have no agent. */
export function SendToAi(asking: Asking) {
  const store = useContext(SessionsContext);
  return store ? <Key store={store} {...asking} /> : null;
}

function Key({ store, label, text }: Asking & { store: SessionStore }) {
  const { busy, drafts, unsent } = useSessions(store);
  const session = store.current();
  const turn = session?.turns.at(-1);
  // What the user has begun to write is theirs, so nothing is sent around it.
  const written = (session ? drafts[session.id] : unsent)?.trim();
  const atWork = busy || (turn !== undefined && !turn.ended);
  const [queued, setQueued] = useState<string>();
  useEffect(() => {
    if (queued === undefined || atWork || written) return;
    setQueued(undefined);
    store.type(queued);
    void store.prompt();
  }, [queued, atWork, written, store]);
  if (!session || written) return <PutInChat label={label} text={text} />;
  return (
    <Button
      disabled={queued !== undefined}
      onClick={() => {
        if (atWork) return setQueued(text());
        store.type(text());
        void store.prompt();
      }}
    >
      {queued === undefined ? label(providerName(session.provider) || "the agent") : "Next, after this answer"}
    </Button>
  );
}
