// The chat beside the product. It talks to a real agent, or says plainly that
// there is none to talk to. It never answers by itself.
import { AgentCharacter } from "@openform/crew";
import { PixelLoader } from "@openform/ui";
import { lazy, Suspense, useContext } from "react";
import { useProject } from "./context";
import { SessionsContext } from "./sessions/context";

const Talk = lazy(() => import("./sessions/SessionPanel"));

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
      <div className="m-auto grid justify-items-center gap-3 text-center text-muted-foreground">
        <AgentCharacter discipline="chat" status="ready" size={56} />
        <p>Agents do not run in this version. Your idea is kept in the Brief.</p>
      </div>
    </section>
  );
}

export function Chat() {
  const agents = useContext(SessionsContext);
  if (!agents) return <NoAgents />;
  // It draws its own section, so that focus moved to it can go on to Deny.
  return (
    <Suspense
      fallback={
        <p className="flex items-center gap-2 p-4 text-muted-foreground">
          <PixelLoader />
          Loading the chat…
        </p>
      }
    >
      <Talk />
    </Suspense>
  );
}
