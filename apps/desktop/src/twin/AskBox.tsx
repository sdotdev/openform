// General mode: a piece is pressed, and a small box beside it asks what to change. It goes to the AI's chat.
import type { Instance } from "@openform/contracts";
import { Button, Textarea } from "@openform/ui";
import { SendHorizontal as SendHorizontalIcon, X as XIcon } from "@openform/ui/icons";
import { useContext, useState } from "react";
import { useConnections } from "../connections/store";
import { useProject } from "../context";
import { ViewsContext } from "../features/shell/views";
import { pointedText } from "../guide/pointed";
import { PROVIDER, read } from "../own";
import { resolve } from "../sessions/auto";
import { SessionsContext } from "../sessions/context";
import type { SessionStore } from "../sessions/store";

type Props = { piece: Instance; x: number; y: number; close: () => void };

export function AskBox(props: Props) {
  const store = useContext(SessionsContext);
  return store ? <Box {...props} store={store} /> : null;
}

function Box({ piece, x, y, close, store }: Props & { store: SessionStore }) {
  const connections = useConnections(store.ask, store.batches);
  const views = useContext(ViewsContext);
  const { opened } = useProject();
  const [what, setWhat] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const about = pointedText(opened.project, { record: "piece", id: piece.id });
    if (!what.trim() || !about || busy) return;
    setBusy(true);
    const session = store.current();
    const { drafts, unsent } = store.getState();
    const before = (session ? drafts[session.id] : unsent) ?? "";
    // The words for the AI end with "What I want: ".
    const words = `${about}${what.trim()}`;
    views?.chat("prompt");
    // Something is being written in the chat already, so both wait there for the user to send.
    if (before.trim()) store.type(`${before}\n\n${words}`);
    else {
      store.type(words);
      const { choice } = resolve(read(PROVIDER), connections.list ?? [], store.getState().sessions);
      if (!session && choice) await store.start(choice);
      // While the program starts, this marks the words to be sent when it is ready.
      if (store.current()) await store.prompt();
    }
    close();
  };

  // Without an AI, or in a project that is only read, there is nothing to ask.
  if (opened.access.mode !== "read_write") return null;

  return (
    <form
      aria-label={`Change ${piece.name}`}
      className="absolute grid w-64 gap-2 rounded-2xl bg-card p-3 shadow-lg"
      // Beside where it was pressed, and whole inside the picture.
      style={{ left: `clamp(0.5rem, ${x + 12}px, 100% - 16.5rem)`, top: `clamp(0.5rem, ${y}px, 100% - 10rem)` }}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-medium">{piece.name}</p>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="rounded-full"
          aria-label="Close"
          onClick={close}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      <Textarea
        autoFocus
        aria-label="What do you want to change?"
        placeholder="What do you want to change?"
        className="min-h-16 resize-none rounded-lg bg-muted"
        value={what}
        onChange={(e) => setWhat(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void send();
        }}
      />
      <Button type="submit" size="sm" className="justify-self-end rounded-full" disabled={!what.trim() || busy}>
        <SendHorizontalIcon aria-hidden />
        Ask the AI
      </Button>
    </form>
  );
}
