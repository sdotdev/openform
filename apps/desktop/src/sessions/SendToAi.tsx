// A key that asks the AI for one thing, in one press. With no session to take it,
// or while the AI is at work, the words wait in the chat's box instead.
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
  const { busy, drafts, unsent } = useSessions(store);
  const session = store.current();
  const turn = session?.turns.at(-1);
  // What the user has begun to write is theirs, so nothing is sent around it.
  const written = (session ? drafts[session.id] : unsent)?.trim();
  if (!session || busy || written || (turn && !turn.ended)) return <PutInChat label={label} text={text} />;
  return (
    <Button
      onClick={() => {
        store.type(text());
        void store.prompt();
      }}
    >
      {label(providerName(session.provider) || "the agent")}
    </Button>
  );
}
