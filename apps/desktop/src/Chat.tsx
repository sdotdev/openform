// The chat beside the product. It talks to a real agent, or says plainly that
// there is none to talk to. It never answers by itself.
import { Textarea } from "@openform/ui";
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
      <p className="text-muted-foreground">
        openform cannot run an agent yet, so nothing here will answer.{" "}
        {idea ? "What you want to make is saved in the Brief." : "Write what you want to make in the Brief."}
      </p>
      <Textarea
        aria-label="Request"
        className="mt-auto min-h-12 resize-none"
        disabled
        placeholder="Agents are not connected yet"
      />
    </section>
  );
}

export function Chat() {
  const agents = useContext(SessionsContext);
  if (!agents) return <NoAgents />;
  // It draws its own section, so that focus moved to it can go on to Deny.
  return (
    <Suspense fallback={<p className="p-4 text-muted-foreground">Loading the chat…</p>}>
      <Talk />
    </Suspense>
  );
}
