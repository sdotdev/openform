import { useEffect, useRef, useState } from "react"
import { CheckIcon, XIcon } from "lucide-react"

import { AgentName } from "@/components/AgentMark"
import { Status } from "@/components/Status"
import { armTouchesLid, LID } from "@/components/twin/geometry"
import { TwinView } from "@/components/twin/TwinView"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CONTACT } from "@/lib/sample-data"

const POSE = CONTACT + 2

const CHANGES = [
  {
    id: "lid",
    file: "mechanical/lid.ts",
    why: "Shortens the lid so the arm passes it.",
    before: `lidLength: ${LID.longLength},`,
    after: `lidLength: ${LID.shortLength},`,
  },
  {
    id: "test",
    file: "tests/arm-sweep.test.ts",
    why: "Fails if the arm touches the lid anywhere from 0° to 90°.",
    before: `expect(firstContact()).toBe(${CONTACT})`,
    after: `expect(firstContact()).toBeNull()`,
  },
]

type Decision = "accepted" | "rejected"

export default function Clash() {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({})
  const fixed = decisions.lid === "accepted"
  const lidLength = fixed ? LID.shortLength : LID.longLength
  const [angle, setAngle] = useState(POSE)
  const clash = armTouchesLid(angle, lidLength)
  const decided = CHANGES.every((c) => decisions[c.id])
  const allAccepted = CHANGES.every((c) => decisions[c.id] === "accepted")

  // Choosing removes the buttons just pressed, so move focus to what is next.
  const panel = useRef<HTMLDivElement>(null)
  const undo = useRef<HTMLButtonElement>(null)
  const chosen = useRef(false)
  useEffect(() => {
    // Not on first load, but again after "Undo choices".
    if (!chosen.current && Object.keys(decisions).length === 0) return
    chosen.current = true
    const next = panel.current?.querySelector<HTMLElement>("[data-decide]")
    ;(next ?? undo.current)?.focus()
  }, [decisions])

  return (
    <div className="grid h-full min-h-[520px] min-w-[880px] grid-cols-[1fr_minmax(380px,460px)]">
      <section aria-label="Twin" className="flex min-h-0 min-w-0 flex-col">
        <Tabs
          value={String(angle)}
          onValueChange={(v) => setAngle(Number(v))}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="flex items-center gap-3 border-b px-3 py-1.5">
            <TabsList aria-label="Arm pose">
              <TabsTrigger value="0">At rest, 0°</TabsTrigger>
              <TabsTrigger value={String(POSE)}>
                In the clash, {POSE}°
              </TabsTrigger>
              <TabsTrigger value="90">Full swing, 90°</TabsTrigger>
            </TabsList>
            <span role="status" className="ml-auto">
              {clash ? (
                <Status tone="clash">Arm overlaps lid</Status>
              ) : (
                <Status tone="ok">Clear at this pose</Status>
              )}
            </span>
          </div>
          <TabsContent value={String(angle)} className="flex min-h-0 flex-col">
            <TwinView
              angle={angle}
              lidLength={lidLength}
              ghostLidLength={fixed ? undefined : LID.shortLength}
              className="flex-1"
            />
          </TabsContent>
        </Tabs>
        <p className="border-t bg-surface px-3 py-2 text-xs text-muted-foreground">
          {fixed
            ? "Showing the accepted lid."
            : `${clash ? "Red" : "Grey"} is today's lid. Blue is the proposed, shorter one.`}{" "}
          Sample model, not a simulation result.
        </p>
      </section>

      <section
        aria-labelledby="clash-title"
        className="flex min-h-0 flex-col border-l bg-surface"
      >
        <div
          ref={panel}
          tabIndex={0}
          role="region"
          aria-label="Proposed fix"
          className="min-h-0 flex-1 overflow-auto p-4 focus-visible:-outline-offset-2"
        >
          <h1 id="clash-title" className="text-lg font-semibold text-balance">
            {allAccepted
              ? "Fix accepted, not retested yet"
              : fixed
                ? "Lid shortened, not retested yet"
                : `The arm hits its lid at ${CONTACT}°`}
          </h1>
          <p className="mt-1">
            <AgentName id="mechanical" /> suggests shortening the lid, so the
            arm keeps its full swing.
          </p>
          <p className="mt-1 text-muted-foreground">
            Also considered: stopping the servo at {CONTACT - 1}°. It needs no
            new part, but the flag would not stand up.
          </p>

          <ul className="mt-4 space-y-3">
            {CHANGES.map((c) => (
              <li
                key={c.id}
                className="overflow-hidden rounded-lg border bg-card"
              >
                <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
                  <h2 className="truncate font-mono text-xs">{c.file}</h2>
                  {decisions[c.id] && (
                    <Status
                      tone={decisions[c.id] === "accepted" ? "ok" : "idle"}
                    >
                      {decisions[c.id] === "accepted" ? "Accepted" : "Rejected"}
                    </Status>
                  )}
                </div>
                <div className="font-mono text-xs leading-relaxed">
                  <p className="bg-status-clash-soft px-3 py-1 text-status-clash">
                    <span aria-hidden>− </span>
                    <span className="sr-only">Before: </span>
                    {c.before}
                  </p>
                  <p className="bg-status-ok-soft px-3 py-1 text-status-ok">
                    <span aria-hidden>+ </span>
                    <span className="sr-only">After: </span>
                    {c.after}
                  </p>
                </div>
                <div className="flex items-center gap-2 px-3 py-2">
                  <p className="min-w-0 flex-1 text-muted-foreground">
                    {c.why}
                  </p>
                  {!decisions[c.id] && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        data-decide
                        aria-label={`Reject change to ${c.file}`}
                        onClick={() =>
                          setDecisions((d) => ({ ...d, [c.id]: "rejected" }))
                        }
                      >
                        <XIcon aria-hidden data-icon="inline-start" />
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        data-decide
                        aria-label={`Accept change to ${c.file}`}
                        onClick={() =>
                          setDecisions((d) => ({ ...d, [c.id]: "accepted" }))
                        }
                      >
                        <CheckIcon aria-hidden data-icon="inline-start" />
                        Accept
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="border-t p-3">
          <p role="status" className="mb-2 text-muted-foreground">
            {decided
              ? Object.values(decisions).includes("accepted")
                ? "Not retested yet. In openform the sweep would run again now."
                : "Nothing changed. The clash is still open."
              : "Nothing changes until you accept it."}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              ref={undo}
              variant="ghost"
              disabled={Object.keys(decisions).length === 0}
              onClick={() => setDecisions({})}
            >
              Undo choices
            </Button>
            {!decided && (
              <>
                <Button
                  variant="outline"
                  onClick={() =>
                    setDecisions({ lid: "rejected", test: "rejected" })
                  }
                >
                  Reject all
                </Button>
                <Button
                  onClick={() =>
                    setDecisions({ lid: "accepted", test: "accepted" })
                  }
                >
                  Accept all
                </Button>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
