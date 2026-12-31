// Words marked on the page go to the chat's box as a quote. The user writes what
// they want done with them, and sends it.
import { Button } from "@openform/ui";
import { MessageSquarePlus as MessageSquarePlusIcon } from "@openform/ui/icons";
import { type RefObject, useContext, useEffect, useState } from "react";
import { SessionsContext } from "../../sessions/context";
import { focusWhenDrawn, ViewsContext } from "../shell/views";

/** Puts words in the chat's box, after what is typed there. The user sends them. */
export function useToChat() {
  const store = useContext(SessionsContext);
  const views = useContext(ViewsContext);
  return (words: string) => {
    if (!store) return;
    const { drafts, unsent } = store.getState();
    const session = store.current();
    const typed = (session ? drafts[session.id] : unsent) ?? "";
    store.type(typed.trim() ? `${typed.trimEnd()}\n\n${words}` : words);
    if (views) views.chat("prompt");
    else focusWhenDrawn("prompt");
  };
}

export function AddToChat({ within }: { within: RefObject<HTMLElement | null> }) {
  const store = useContext(SessionsContext);
  const toChat = useToChat();
  const [marked, setMarked] = useState<{ words: string; top: number; left: number }>();
  useEffect(() => {
    const look = () => {
      const page = within.current;
      const selection = getSelection();
      const words = selection?.toString().trim();
      if (!page || !words || !selection?.rangeCount || !page.contains(selection.anchorNode))
        return setMarked(undefined);
      const at = selection.getRangeAt(0).getBoundingClientRect();
      const base = page.getBoundingClientRect();
      setMarked({ words, top: at.bottom - base.top + 6, left: Math.max(0, at.left - base.left) });
    };
    document.addEventListener("selectionchange", look);
    return () => document.removeEventListener("selectionchange", look);
  }, [within]);
  if (!marked || !store) return null;
  const add = () => {
    toChat(`${marked.words.replace(/^/gm, "> ")}\n\n`);
    getSelection()?.removeAllRanges();
  };
  return (
    <Button
      size="sm"
      className="absolute z-10 shadow-md"
      style={{ top: marked.top, left: marked.left }}
      // The press must not let go of the marked words before it is heard.
      onPointerDown={(e) => e.preventDefault()}
      onClick={add}
    >
      <MessageSquarePlusIcon aria-hidden />
      Add to chat
    </Button>
  );
}
