import { useEffect, useRef, useState } from "react"
import { ShieldQuestionIcon } from "lucide-react"

import { AgentName } from "@/components/AgentMark"
import { Status } from "@/components/Status"
import { Button } from "@/components/ui/button"

const FACTS = [
  ["Runs in", "~/openform/desk-arm"],
  ["Can change", "build/ inside this project"],
  ["Network", "None"],
]

export function ApprovalCard() {
  const [answer, setAnswer] = useState<"allowed" | "refused" | null>(null)
  const deny = useRef<HTMLButtonElement>(null)

  const again = useRef<HTMLButtonElement>(null)

  // Refusing is the safe default, so it takes focus first. Answering swaps the
  // buttons, so focus follows to whatever replaced them.
  useEffect(() => {
    ;(answer === null ? deny : again).current?.focus()
  }, [answer])

  return (
    <section
      aria-labelledby="approval-title"
      className="rounded-xl border-2 border-status-warn bg-card p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="approval-title"
          className="flex items-center gap-2 font-semibold"
        >
          <ShieldQuestionIcon aria-hidden className="size-4 text-status-warn" />
          Allow this command?
        </h2>
        {answer === null && <Status tone="warn">Waiting for you</Status>}
      </div>
      <p className="mt-2">
        <AgentName id="code" /> wants to compile the sketch so the twin can run
        it.
      </p>
      <pre
        tabIndex={0}
        role="region"
        aria-label="Command"
        className="mt-2 rounded-lg bg-muted p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap"
      >
        arduino-cli compile --fqbn arduino:avr:uno --output-dir build
        firmware/arm.ino
      </pre>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {FACTS.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted-foreground">{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div role="status">
        {answer === "refused" && (
          <p className="mt-3">
            <Status tone="clash">Refused</Status> Nothing ran. Code was told why
            it has stopped.
          </p>
        )}
        {answer === "allowed" && (
          <p className="mt-3">
            <Status tone="ok">Allowed once</Status> This prototype runs nothing.
          </p>
        )}
      </div>
      {answer === null ? (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button
            ref={deny}
            data-autofocus
            variant="outline"
            onClick={() => setAnswer("refused")}
          >
            Deny
          </Button>
          <Button onClick={() => setAnswer("allowed")}>Allow once</Button>
        </div>
      ) : (
        <div className="mt-3 flex justify-end">
          <Button ref={again} variant="ghost" onClick={() => setAnswer(null)}>
            Show the request again
          </Button>
        </div>
      )}
    </section>
  )
}
