import { useState } from "react"
import { Link, useNavigate } from "react-router"
import {
  ArrowRightIcon,
  FolderInputIcon,
  PlayIcon,
  SquarePenIcon,
  UploadIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

const CHOICES = [
  {
    id: "demo",
    icon: PlayIcon,
    title: "Try the desk arm demo",
    text: "Move the arm by hand, find where it hits its lid, and review the fix. No account, no internet.",
  },
  {
    id: "new",
    icon: SquarePenIcon,
    title: "Start fresh",
    text: "Describe an app, a device or both. openform asks what it needs to know.",
  },
  {
    id: "import",
    icon: FolderInputIcon,
    title: "Import your work",
    text: "Bring CAD, circuits or code you already have. Your files stay as they are.",
  },
] as const

export function Welcome() {
  const [dialog, setDialog] = useState<"new" | "import" | null>(null)
  const [note, setNote] = useState("")
  const navigate = useNavigate()

  const choose = (id: (typeof CHOICES)[number]["id"]) => {
    setNote("")
    if (id === "demo") navigate("/workspace")
    else setDialog(id)
  }

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-6 px-6 py-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-balance">
          Your product runs before it exists.
        </h1>
        <p className="mt-2 text-muted-foreground">
          Design it, simulate it, fix it, then build it. Your files stay on this
          computer.
        </p>
      </div>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {CHOICES.map(({ id, icon: Icon, title, text }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => choose(id)}
              className="group flex w-full items-center gap-4 p-5 text-left hover:bg-accent focus-visible:-outline-offset-4"
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-muted">
                <Icon aria-hidden className="size-5" />
              </span>
              <span className="flex-1">
                <span className="block text-base font-medium">{title}</span>
                <span className="block text-muted-foreground group-hover:text-foreground">
                  {text}
                </span>
              </span>
              <ArrowRightIcon
                aria-hidden
                className="size-4 text-muted-foreground"
              />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">
        You can{" "}
        <Link
          to="/accounts"
          className="text-foreground underline underline-offset-4"
        >
          connect an AI
        </Link>{" "}
        now or later.
      </p>

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => !open && setDialog(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog === "import" ? "Import your work" : "Start fresh"}
            </DialogTitle>
            <DialogDescription>
              {dialog === "import"
                ? "STEP, STL, KiCad files or a code folder. Originals are never changed."
                : "A sentence or two is enough. You can change everything later."}
            </DialogDescription>
          </DialogHeader>
          {dialog === "import" ? (
            <Button
              variant="outline"
              className="h-24 flex-col border-dashed border-input"
              onClick={() => setNote("This prototype does not open files.")}
            >
              <UploadIcon aria-hidden />
              Choose files or a folder
            </Button>
          ) : (
            <div className="grid gap-1.5">
              <Label htmlFor="idea">What are you making?</Label>
              <Textarea
                id="idea"
                rows={4}
                placeholder="A desk arm that lifts a flag when I press a button"
              />
            </div>
          )}
          <p role="status" className="text-status-warn empty:hidden">
            {note}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button onClick={() => navigate("/workspace")}>
              Open the sample workspace
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
