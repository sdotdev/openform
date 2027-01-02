// The chat beside the product. It talks to a real agent, or says plainly that
// there is none to talk to. It never answers by itself.

import { useContext } from "react";
import { Remembered, useRemember } from "@/components/openform/remembered";
import { ChatSkeleton } from "@/components/openform/skeletons";
import { useProject } from "./context";
import { preloadable } from "./preloadable";
import { SessionsContext } from "./sessions/context";

const Talk = preloadable(async () => (await import("./sessions/SessionPanel")).default);

function NoAgents() {
  const { state } = useProject();
  // The brief may be written in Markdown; its heading marks are not words to read.
  const idea = state.brief.text.replace(/^#+[ \t]+/gm, "").trim();
  return (
    <section
      id="panel-session"
      tabIndex={-1}
      aria-label="Chat"
      className="flex h-full flex-col gap-3 overflow-auto p-4 focus-visible:-outline-offset-2"
    >
      {idea && (
        <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-secondary px-3.5 py-2 whitespace-pre-wrap">
          {idea}
        </p>
      )}
      <p className="m-auto text-center text-muted-foreground">
        Agents do not run in this version. Your idea is kept in the Brief.
      </p>
    </section>
  );
}

export function Chat() {
  const agents = useContext(SessionsContext);
  const remember = useRemember("chat");
  if (!agents) return <NoAgents />;
  // It draws its own section, so that focus moved to it can go on to Deny.
  return (
    <div ref={remember} className="h-full min-h-0">
      <Talk fallback={<Remembered name="chat" or={<ChatSkeleton />} />} />
    </div>
  );
}
