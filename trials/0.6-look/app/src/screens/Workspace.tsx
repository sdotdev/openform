import { useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import {
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  PlayIcon,
} from "lucide-react"

import { AgentName } from "@/components/AgentMark"
import { ApprovalCard } from "@/components/ApprovalCard"
import { CrewSlot } from "@/components/CrewSlot"
import { Status } from "@/components/Status"
import { armTouchesLid, LID } from "@/components/twin/geometry"
import { TwinView } from "@/components/twin/TwinView"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CODE, CONTACT, CONVERSATION, FILES, STEPS } from "@/lib/sample-data"

function Conversation({ approval }: { approval: boolean }) {
  const [sent, setSent] = useState<string[]>([])
  const log = useRef<HTMLDivElement>(null)

  // Keep the newest message in view.
  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [sent, approval])
  return (
    <section
      aria-label="Conversation"
      className="flex min-h-0 flex-col border-r bg-surface"
    >
      <div
        ref={log}
        tabIndex={0}
        role="log"
        aria-label="Messages"
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 focus-visible:-outline-offset-2"
      >
        {CONVERSATION.map((m) => (
          <article key={m.time + m.from}>
            <p className="flex items-baseline gap-2">
              {m.from === "you" ? (
                <span className="font-medium">You</span>
              ) : (
                <AgentName id={m.from} />
              )}
              <time className="text-xs text-muted-foreground">{m.time}</time>
            </p>
            <p
              className={
                m.from === "you"
                  ? "mt-1 rounded-lg bg-muted px-3 py-2"
                  : "mt-0.5"
              }
            >
              {m.text}
            </p>
          </article>
        ))}
        {sent.map((text, i) => (
          <article key={i}>
            <p className="font-medium">You</p>
            <p className="mt-1 rounded-lg bg-muted px-3 py-2 break-words">
              {text}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              No AI is connected in this prototype.
            </p>
          </article>
        ))}
      </div>
      {approval && (
        <div className="max-h-[75%] shrink-0 overflow-auto border-t p-2">
          <ApprovalCard />
        </div>
      )}
      <form
        className="flex gap-2 border-t p-2"
        onSubmit={(e) => {
          e.preventDefault()
          const input = e.currentTarget.elements.namedItem(
            "message"
          ) as HTMLInputElement
          if (input.value.trim()) setSent((s) => [...s, input.value.trim()])
          input.value = ""
        }}
      >
        <Input
          name="message"
          aria-label="Message the crew"
          placeholder="Ask the crew for a change"
          autoComplete="off"
        />
        <Button type="submit" size="icon" aria-label="Send message">
          <ArrowUpIcon aria-hidden />
        </Button>
      </form>
    </section>
  )
}

function SidePanel() {
  return (
    <Tabs defaultValue="changes" className="min-h-0 gap-0">
      <div className="border-b p-2">
        <TabsList className="w-full">
          <TabsTrigger value="changes">Changes</TabsTrigger>
          <TabsTrigger value="code">Code</TabsTrigger>
          <TabsTrigger value="steps">Workflow</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="changes" className="overflow-auto p-2">
        <ul>
          {FILES.map((f) => (
            <li
              key={f.path}
              className="flex items-center gap-2 rounded-md px-2 py-1.5"
            >
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs"
                title={f.path}
              >
                {f.path}
              </span>
              <span className="font-mono text-xs text-status-ok">
                <span className="sr-only">added </span>+{f.added}
              </span>
              <span className="font-mono text-xs text-status-clash">
                <span className="sr-only">removed </span>−{f.removed}
              </span>
            </li>
          ))}
        </ul>
        <Button
          variant="outline"
          className="mt-2 w-full"
          nativeButton={false}
          render={<Link to="/clash" />}
        >
          Review the proposed fix
        </Button>
      </TabsContent>
      <TabsContent value="code" className="min-h-0 overflow-auto">
        <p className="border-b px-3 py-1.5 font-mono text-xs text-muted-foreground">
          firmware/arm.ino
        </p>
        <pre
          tabIndex={0}
          role="region"
          aria-label="firmware/arm.ino"
          className="p-3 font-mono text-xs leading-relaxed focus-visible:-outline-offset-2"
        >
          <code>{CODE}</code>
        </pre>
      </TabsContent>
      <TabsContent value="steps" className="overflow-auto p-3">
        <ol className="space-y-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-2.5">
              <span
                aria-hidden
                className="grid size-5 shrink-0 place-items-center rounded-full border text-xs"
              >
                {i + 1}
              </span>
              <span className="min-w-0">
                <span className="block font-medium">{s.title}</span>
                <span className="mt-0.5 flex flex-wrap items-center gap-2">
                  <AgentName id={s.who} />
                  <Status
                    tone={
                      s.state === "Done"
                        ? "ok"
                        : s.state === "Clash found"
                          ? "clash"
                          : s.state === "Waiting for you"
                            ? "warn"
                            : "idle"
                    }
                  >
                    {s.state}
                  </Status>
                </span>
              </span>
            </li>
          ))}
        </ol>
      </TabsContent>
    </Tabs>
  )
}

export default function Workspace({
  approval = false,
}: {
  approval?: boolean
}) {
  const [angle, setAngle] = useState(20)
  const [crewNote, setCrewNote] = useState(false)
  const [logOpen, setLogOpen] = useState(true)
  const clash = armTouchesLid(angle, LID.longLength)

  return (
    <div className="grid h-full min-h-[520px] min-w-[960px] grid-cols-[minmax(280px,340px)_1fr_minmax(260px,320px)]">
      <h1 className="sr-only">
        {approval ? "Workspace: approval request" : "Workspace: Desk arm demo"}
      </h1>
      <Conversation approval={approval} />
      <section aria-label="Twin" className="flex min-h-0 min-w-0 flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <h2 className="truncate font-medium">Desk arm</h2>
          {clash ? (
            <Status tone="clash">Clash</Status>
          ) : (
            <Status tone="ok">Clear at this pose</Status>
          )}
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            aria-describedby="crew-note"
            onClick={() => setCrewNote(true)}
          >
            <PlayIcon aria-hidden data-icon="inline-start" />
            Run crew
          </Button>
        </div>
        <p
          id="crew-note"
          role="status"
          className="border-b px-3 py-1.5 text-status-warn empty:hidden"
        >
          {crewNote ? "No crew runs in this prototype." : ""}
        </p>
        <TwinView angle={angle} lidLength={LID.longLength} className="flex-1" />
        <div className="shrink-0 border-t bg-surface px-3 py-2">
          <label className="flex items-center gap-3">
            <span className="whitespace-nowrap">Pose by hand</span>
            <input
              type="range"
              min={0}
              max={90}
              value={angle}
              onChange={(e) => setAngle(Number(e.target.value))}
              className="min-w-0 flex-1 accent-[var(--ring)]"
              aria-valuetext={`${angle} degrees`}
            />
            <output className="w-9 text-right font-mono">{angle}°</output>
          </label>
          <p className="text-xs text-muted-foreground">
            No firmware is running. The arm meets the lid from {CONTACT}° in
            this sample model.
          </p>
        </div>
        <div className="shrink-0 border-t bg-surface">
          <Button
            variant="ghost"
            className="w-full justify-start rounded-none focus-visible:-outline-offset-2"
            aria-expanded={logOpen}
            aria-controls="log"
            onClick={() => setLogOpen((o) => !o)}
          >
            {logOpen ? (
              <ChevronDownIcon aria-hidden />
            ) : (
              <ChevronUpIcon aria-hidden />
            )}
            Activity
          </Button>
          <div id="log" hidden={!logOpen} className="border-t">
            <pre
              tabIndex={0}
              role="region"
              aria-label="Sample activity log"
              className="max-h-28 overflow-auto px-3 py-1.5 font-mono text-xs leading-relaxed text-muted-foreground focus-visible:-outline-offset-2"
            >
              {`10:04  code        wrote firmware/arm.ino
10:05  code        servo sweep 0° to 90° (sample result)
10:06  mechanical  clash: arm and lid at ${CONTACT}°
10:06  lead        asked for a fix proposal`}
            </pre>
          </div>
        </div>
      </section>
      <div className="flex min-h-0 flex-col border-l bg-surface">
        <div className="min-h-0 flex-1 *:h-full">
          <SidePanel />
        </div>
        <CrewSlot title="Crew" className="m-2 shrink-0 p-3 text-xs">
          Characters and cursors appear here once Crew visuals is connected.
        </CrewSlot>
      </div>
    </div>
  )
}
