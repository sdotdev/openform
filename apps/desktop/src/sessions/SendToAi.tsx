// A key that asks the AI for one thing, in one press. With no session to take it,
// or with words of the user's own in the chat's box, it waits there instead.
import { Button } from "@openform/ui";
import { useContext } from "react";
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
  const { busy, drafts, unsent, queued } = useSessions(store);
  const session = store.current();
  // What the user has begun to write is theirs, so nothing is sent around it.
  if (!session || busy || (session ? drafts[session.id] : unsent)?.trim())
    return <PutInChat label={label} text={text} />;
  const waits = queued[session.id]?.some((q) => q.text === text());
  return (
    <Button
      disabled={waits}
      onClick={() => {
        // While the AI is at work, the store puts it in line in this session's chat.
        store.type(text());
        void store.prompt();
      }}
    >
      {waits ? "Next, after this answer" : label(providerName(session.provider) || "the agent")}
    </Button>
  );
}
