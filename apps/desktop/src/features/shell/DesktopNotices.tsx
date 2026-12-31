// What openform itself has to say: the keyboard's shortcuts, that it was updated,
// and that updating would stop an AI at work.
import { Button } from "@openform/ui";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@openform/ui/components/dialog";
import { useEffect, useState } from "react";
import { keep, RAN, read } from "../../own";
import { openWeb } from "./desktop";

const MAC = navigator.platform.startsWith("Mac");
const MOD = MAC ? "⌘" : "Ctrl+";

const SHORTCUTS: [string, string][] = [
  ["Commands", `${MOD}K`],
  ["New project", `${MOD}N`],
  ["Open folder", `${MOD}O`],
  ["Save", `${MOD}S`],
  ["Close project", `${MOD}W`],
  ["Next project", "Ctrl+Tab"],
  ["Previous project", "Ctrl+Shift+Tab"],
  ["Settings", `${MOD},`],
  ["Larger", `${MOD}+`],
  ["Smaller", `${MOD}-`],
  ["Usual size", `${MOD}0`],
  ["Full screen", MAC ? "⌃⌘F" : "F11"],
  ["This list", `${MOD}/`],
];

export function Shortcuts({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5">
          {SHORTCUTS.map(([what, keys]) => (
            <div key={what} className="contents">
              <dt>{what}</dt>
              <dd className="font-mono text-muted-foreground">{keys}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

export function StopWork({ open, onAnswer }: { open: boolean; onAnswer: (update: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => next || onAnswer(false)}>
      <DialogContent showCloseButton={false}>
        <DialogTitle>Update now?</DialogTitle>
        <DialogDescription>An AI is still working. Updating stops it.</DialogDescription>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onAnswer(false)}>
            Keep working
          </Button>
          <Button onClick={() => onAnswer(true)}>Update</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Once after the version has changed. Not after the first install. */
export function WasUpdated({ version }: { version: string | undefined }) {
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (!version) return;
    const ran = read(RAN);
    if (ran && ran !== version) setUpdated(true);
    keep(RAN, version);
  }, [version]);
  if (!updated) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-2 border-b bg-muted px-3 py-2">
      openform was updated to {version}.
      <Button size="sm" onClick={() => void openWeb("whats_new")}>
        What's new
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setUpdated(false)}>
        Dismiss
      </Button>
    </p>
  );
}
