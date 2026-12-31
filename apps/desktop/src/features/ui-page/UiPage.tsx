// Every component of the new look, in one place, for checking both themes. It is
// in development and test builds only. What it shows are examples.
import { type AppendMessage, AssistantRuntimeProvider, useExternalStoreRuntime } from "@assistant-ui/react";
import { Button, Input, Status, Textarea, useTheme } from "@openform/ui";
import { Skeleton } from "@openform/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@openform/ui/components/tooltip";
import { FolderOpen, Plus } from "@openform/ui/icons";
import { type ReactNode, useState } from "react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import AIComposer from "@/components/kokonutui/ai-composer";
import AIFileTree from "@/components/kokonutui/ai-file-tree";
import AIPlan from "@/components/kokonutui/ai-plan";
import AIToolApproval from "@/components/kokonutui/ai-tool-approval";
import EmptyState from "@/components/kokonutui/empty-state";

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="grid content-start gap-3">
    <h2 className="font-medium text-muted-foreground">{title}</h2>
    {children}
  </section>
);

const EXAMPLE = [
  { role: "user" as const, content: [{ type: "text" as const, text: "An example request." }] },
  {
    role: "assistant" as const,
    content: [{ type: "text" as const, text: "An example answer, with **bold** words and `code`." }],
  },
];

function ExampleThread() {
  const runtime = useExternalStoreRuntime({
    messages: EXAMPLE,
    convertMessage: (m: (typeof EXAMPLE)[number]) => m,
    onNew: async (_: AppendMessage) => {},
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div className="flex h-96 flex-col overflow-hidden rounded-2xl border">
        <Thread label="Example conversation" listLabel="Example messages" />
      </div>
    </AssistantRuntimeProvider>
  );
}

export function UiPage() {
  const { setTheme } = useTheme();
  const [answered, setAnswered] = useState<boolean>();
  return (
    <main className="h-full overflow-auto">
      <div className="mx-auto grid max-w-5xl gap-8 p-6 md:grid-cols-2">
        <div className="flex items-center gap-2 md:col-span-2">
          <h1 className="mr-auto font-semibold text-2xl tracking-tight">Components, with examples</h1>
          <Button variant="outline" onClick={() => setTheme("dark")}>
            Dark
          </Button>
          <Button variant="outline" onClick={() => setTheme("light")}>
            Light
          </Button>
        </div>
        <Section title="Buttons">
          <div className="flex flex-wrap items-center gap-2">
            <Button>Start building</Button>
            <Button variant="inverse">Allow</Button>
            <Button variant="secondary">Open folder</Button>
            <Button variant="outline">Record</Button>
            <Button variant="ghost">Deny</Button>
            <Button variant="destructive">Remove</Button>
            <Button variant="link">What it said</Button>
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Add" />}>
                <Plus aria-hidden />
              </TooltipTrigger>
              <TooltipContent>Add</TooltipContent>
            </Tooltip>
          </div>
        </Section>
        <Section title="Fields and states">
          <Input aria-label="Name" placeholder="Name" />
          <Textarea aria-label="Words" placeholder="What do you want to make?" />
          <div className="flex flex-wrap gap-2">
            <Status tone="ok">Done</Status>
            <Status tone="warn">Waiting</Status>
            <Status tone="clash">Problem</Status>
            <Status tone="info">Working</Status>
            <Status tone="locked">Read only</Status>
            <Status tone="idle">Idle</Status>
          </div>
          <Skeleton className="h-8 w-full" />
        </Section>
        <Section title="Composer">
          <AIComposer
            placeholder="Ask for a change, or @ a part"
            sources={[{ id: "lid", label: "Lid", kind: "file", detail: "Part" }]}
            models={[{ name: "Codex" }, { name: "OpenCode" }]}
            defaultModel="Codex"
            onSubmit={async () => {}}
          />
        </Section>
        <Section title="Approval">
          <AIToolApproval
            calls={[
              {
                id: "1",
                tool: "Code agent",
                title: "Build the keyboard code?",
                input: { Where: "Your project folder", Internet: "Not stated" },
                state: answered === undefined ? "approval-requested" : answered ? "output-available" : "output-denied",
              },
            ]}
            onRespond={(_, approved) => setAnswered(approved)}
          />
        </Section>
        <Section title="Plan">
          <AIPlan
            steps={[
              { id: "1", title: "Case and top plate", status: "done" },
              { id: "2", title: "Wiring", status: "running" },
              { id: "3", title: "Keyboard code", status: "pending" },
            ]}
          />
        </Section>
        <Section title="Files">
          <AIFileTree files={[{ path: "code/macropad.ino", status: "added", additions: 24, deletions: 0 }]} />
        </Section>
        <Section title="Empty state">
          <EmptyState
            label="Projects"
            title="No projects yet"
            description="Describe something above, or start from one of these."
            actions={
              <>
                <Button variant="inverse" size="lg">
                  <Plus aria-hidden />
                  Open an example
                </Button>
                <Button variant="secondary" size="lg">
                  <FolderOpen aria-hidden />
                  Open folder
                </Button>
              </>
            }
          />
        </Section>
        <Section title="Chat">
          <ExampleThread />
        </Section>
      </div>
    </main>
  );
}
