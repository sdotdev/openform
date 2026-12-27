import { useState } from "react"

import { Status } from "@/components/Status"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/* Sizes are the build plan's figures, not measurements of this computer. */
const BUILT_IN = [
  { name: "CAD engine", size: "22 MB" },
  { name: "Arduino Uno compiler", size: "102 MB" },
  { name: "Circuit and board design", size: "6 MB download" },
  {
    name: "Uno simulator, 3D and physics",
    size: "Under 1 MB for the simulator",
  },
]

type Extra = {
  id: string
  name: string
  size: string
  licence: string
  when: string
  /* No size, no consent: Download stays off until it has been measured. */
  unmeasured?: boolean
  installed: boolean
}

const EXTRAS: Extra[] = [
  {
    id: "esp32",
    name: "ESP32-S3 tools",
    size: "About 620 MB download",
    licence: "GPL and others, run separately",
    when: "Arrives with your first ESP32 project",
    installed: true,
  },
  {
    id: "kicad",
    name: "KiCad engine",
    size: "Size not measured yet",
    unmeasured: true,
    licence: "GPL-3.0, run separately",
    when: "Arrives with your first board project",
    installed: false,
  },
  {
    id: "web",
    name: "Web app tools",
    size: "Size not measured yet",
    unmeasured: true,
    licence: "MIT and others",
    when: "Arrives with your first software project",
    installed: false,
  },
  {
    id: "opencode",
    name: "OpenCode",
    size: "125 MB download",
    licence: "MIT",
    when: "Arrives when you connect OpenCode",
    installed: false,
  },
]

const LIMITS = [
  ["First download", "150 MB"],
  ["Installed, before extras", "400 MB"],
  ["Memory when idle", "350 MB"],
  ["Memory running the demo", "700 MB"],
  ["Temporary files", "1 GB, oldest cleared first"],
]

export default function Storage() {
  const [installed, setInstalled] = useState(
    () => new Set(EXTRAS.filter((e) => e.installed).map((e) => e.id))
  )
  const [ask, setAsk] = useState<Extra | null>(null)
  const removing = ask !== null && installed.has(ask.id)

  const confirm = () => {
    if (!ask) return
    setInstalled((s) => {
      const next = new Set(s)
      if (removing) next.delete(ask.id)
      else next.add(ask.id)
      return next
    })
    setAsk(null)
  }

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)_280px] items-start gap-6 px-6 py-6">
      <div>
        <h1 className="text-xl font-semibold">Storage</h1>
        <p className="mt-1 text-muted-foreground">
          Engines start when needed, stop when idle and are shared by every
          project.
        </p>

        <h2 className="mt-5 text-base font-medium">
          Added when a project needs it
        </h2>
        <ul className="mt-2 divide-y rounded-xl border bg-card">
          {EXTRAS.map((e) => {
            const has = installed.has(e.id)
            return (
              <li key={e.id} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{e.name}</span>
                    {has ? (
                      <Status tone="ok">On this computer (sample)</Status>
                    ) : (
                      <Status tone="idle">Not downloaded</Status>
                    )}
                  </p>
                  <p className="text-muted-foreground">
                    {e.size} · {has ? "Remove it any time" : e.when}
                  </p>
                </div>
                <Button
                  variant="outline"
                  className="w-24"
                  aria-label={`${has ? "Remove" : "Get"} ${e.name}`}
                  onClick={() => setAsk(e)}
                >
                  {has ? "Remove" : "Get"}
                </Button>
              </li>
            )
          })}
        </ul>

        <h2 className="mt-5 text-base font-medium">Inside the app</h2>
        <ul className="mt-2 divide-y rounded-xl border bg-card">
          {BUILT_IN.map((b) => (
            <li
              key={b.name}
              className="flex items-center justify-between gap-4 px-4 py-2.5"
            >
              <span>{b.name}</span>
              <span className="text-muted-foreground">{b.size}</span>
            </li>
          ))}
        </ul>
      </div>

      <aside
        aria-labelledby="limits"
        className="rounded-xl border bg-surface p-4"
      >
        <h2 id="limits" className="font-medium">
          Limits openform keeps to
        </h2>
        <p className="text-muted-foreground">
          Targets from the build plan. Not yet measured.
        </p>
        <dl className="mt-3 space-y-2">
          {LIMITS.map(([term, value]) => (
            <div key={term}>
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </aside>

      <Dialog open={ask !== null} onOpenChange={(o) => !o && setAsk(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {removing ? "Remove" : "Get"} {ask?.name}?
            </DialogTitle>
            <DialogDescription>
              {removing
                ? "Your project files stay. It downloads again if a project needs it."
                : "openform downloads, checks and sets it up. This prototype downloads nothing."}
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Size</dt>
            <dd>{ask?.size}</dd>
            <dt className="text-muted-foreground">Licence</dt>
            <dd>{ask?.licence}</dd>
          </dl>
          {!removing && ask?.unmeasured && (
            <p id="no-size" className="text-status-warn">
              Download is off until the size has been measured.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsk(null)}>
              Cancel
            </Button>
            <Button
              variant={removing ? "destructive" : "default"}
              onClick={confirm}
              disabled={!removing && ask?.unmeasured}
              aria-describedby={
                !removing && ask?.unmeasured ? "no-size" : undefined
              }
            >
              {removing ? "Remove" : "Download"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
