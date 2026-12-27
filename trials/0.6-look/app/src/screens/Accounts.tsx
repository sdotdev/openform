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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type Account = {
  id: string
  name: string
  via: string
  note: string
  plan: string
  state: "connected" | "off" | "download"
  download?: string
}

const ACCOUNTS: Account[] = [
  {
    id: "codex",
    name: "ChatGPT",
    via: "Codex app-server",
    plan: "Plus or Pro plan, or API key",
    note: "Uses OpenAI's own sign-in.",
    state: "connected",
  },
  {
    id: "claude",
    name: "Claude",
    via: "Your own Claude Code",
    plan: "API key is the safest choice",
    note: "openform cannot offer a Claude login. You sign in inside Claude Code.",
    state: "off",
  },
  {
    id: "gemini",
    name: "Gemini",
    via: "antigravity-acp, by Google",
    plan: "Personal plan or API key",
    note: "Personal plans are for your own interactive work. Agent crews need a key.",
    state: "download",
    download: "108 MB",
  },
  {
    id: "grok",
    name: "Grok",
    via: "Grok Build",
    plan: "Browser sign-in or API key",
    note: "xAI has not published a rule on using a plan from other apps.",
    state: "off",
  },
  {
    id: "opencode",
    name: "OpenCode",
    via: "OpenCode",
    plan: "Whatever you connected in OpenCode",
    note: "Also the way to use local models.",
    state: "download",
    download: "125 MB",
  },
]

export default function Accounts() {
  const [open, setOpen] = useState<Account | null>(null)
  const [note, setNote] = useState("")

  const show = (a: Account) => {
    setNote("")
    setOpen(a)
  }

  return (
    <div className="mx-auto max-w-3xl px-6 py-6">
      <h1 className="text-xl font-semibold">AI accounts</h1>
      <p className="mt-1 text-muted-foreground">
        openform runs each maker's own program on this computer. It never reads
        or stores their sign-in tokens, and never moves you to a paid key
        without asking.
      </p>
      <ul className="mt-4 divide-y rounded-xl border bg-card">
        {ACCOUNTS.map((a) => (
          <li key={a.id} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-medium">{a.name}</h2>
                {a.state === "connected" ? (
                  <Status tone="ok">Connected (sample)</Status>
                ) : a.state === "download" ? (
                  <Status tone="idle">
                    Downloads on connect, {a.download}
                  </Status>
                ) : (
                  <Status tone="idle">Not connected</Status>
                )}
              </div>
              <p>
                {a.via} · {a.plan}
              </p>
              <p className="text-muted-foreground">{a.note}</p>
              {a.state === "connected" && (
                <p className="text-muted-foreground">
                  Usage limit: shown only when the provider reports it.
                </p>
              )}
            </div>
            <Button
              variant={a.state === "connected" ? "outline" : "default"}
              className="w-24"
              aria-label={`${a.state === "connected" ? "Manage" : "Connect"} ${a.name}`}
              onClick={() => show(a)}
            >
              {a.state === "connected" ? "Manage" : "Connect"}
            </Button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-muted-foreground">
        Another agent that speaks the Agent Client Protocol can be added from
        its registry.{" "}
        <Button
          variant="link"
          className="h-auto p-0 text-foreground underline"
          onClick={() =>
            show({
              id: "acp",
              name: "another agent",
              via: "ACP registry",
              plan: "Depends on the maker",
              note: "",
              state: "off",
            })
          }
        >
          Add an agent
        </Button>
      </p>

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {open?.state === "connected" ? "Manage" : "Connect"} {open?.name}
            </DialogTitle>
            <DialogDescription>
              {open?.download && open.state === "download"
                ? `The maker's program, ${open.download}, is fetched first. An install you already have is reused. `
                : ""}
              A key is kept in your system keychain, not in the project.
            </DialogDescription>
          </DialogHeader>
          <form
            id="key-form"
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              setNote("This prototype connects nothing and saves no key.")
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="key">API key</Label>
              <Input id="key" type="password" autoComplete="off" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="address">
                Address (leave empty for the standard one)
              </Label>
              <Input id="address" type="url" placeholder="https://" />
            </div>
          </form>
          <p className="text-muted-foreground">
            Prefer your plan? Choose sign in and finish in your browser.
          </p>
          <p role="status" className="text-status-warn empty:hidden">
            {note}
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setNote("This prototype opens no sign-in page.")}
            >
              Sign in instead
            </Button>
            <Button type="submit" form="key-form">
              Save key
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
