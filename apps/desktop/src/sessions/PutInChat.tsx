// A key that writes a request about what is on screen into the chat's box. The
// user reads it there, can change it, and sends it.
import { Button } from "@openform/ui";
import { MessageSquare as MessageSquareIcon } from "@openform/ui/icons";
import { type ComponentProps, useContext, useState } from "react";
import { focusWhenDrawn, ViewsContext } from "../features/shell/views";
import { SessionsContext, useSessions } from "./context";
import type { SessionStore } from "./store";
import { providerName } from "./words";

interface Asking {
  /** One of many in a list: only the key, and only while there is a session. */
  quiet?: boolean;
  /** Only the key, also with no session: the place has no room for the note under it. */
  bare?: boolean;
  /** What the key says, given the name of the AI. */
  label: (agent: string) => string;
  /** For a screen reader, when the same key is there more than once. */
  about?: string | undefined;
  /** Where there is no room for words beside what it is about. */
  icon?: boolean | undefined;
  text: () => string | Promise<string>;
  look?: Pick<ComponentProps<typeof Button>, "size" | "className">;
}

/** Nothing when this project can have no agent. */
export function PutInChat(asking: Asking) {
  const store = useContext(SessionsContext);
  return store ? <Key store={store} {...asking} /> : null;
}

function Key({ store, quiet, bare, label, about, icon, text, look }: Asking & { store: SessionStore }) {
  // Drawn again when a session starts or ends.
  useSessions(store);
  const [busy, setBusy] = useState(false);
  const views = useContext(ViewsContext);
  const session = store.current();
  if (!session && quiet) return null;
  const says = label((session && providerName(session.provider)) || "the agent");
  const ask = async () => {
    setBusy(true);
    try {
      const words = await text();
      // What the user was writing stays, also what they typed meanwhile, and a second press adds nothing.
      const { drafts, unsent } = store.getState();
      const id = store.current()?.id;
      const typed = (id ? drafts[id] : unsent) ?? "";
      if (!typed.includes(words)) store.type(typed.trim() ? `${typed}\n\n${words}` : words);
      if (views) views.chat("prompt");
      else focusWhenDrawn("prompt");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        variant={icon ? "ghost" : "outline"}
        {...look}
        {...(icon && { title: says })}
        disabled={busy}
        {...(about ? { "aria-label": `${says}: ${about}` } : icon && { "aria-label": says })}
        onClick={() => void ask()}
      >
        {icon ? <MessageSquareIcon aria-hidden /> : says}
      </Button>
      {!quiet && !bare && (
        <p className="basis-full text-muted-foreground">It puts the request in the chat. You read it and send it.</p>
      )}
    </>
  );
}
