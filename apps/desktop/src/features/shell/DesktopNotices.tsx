// What openform itself has to say: the keyboard's shortcuts, that a newer version is
// ready, and that it was updated. What changed is in WhatsNew.tsx.
import { Button, PixelLoader } from "@openform/ui";
import { Dialog, DialogContent, DialogTitle } from "@openform/ui/components/dialog";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { keep, RAN, read } from "../../own";
import { UPDATING, updateCheck, updateInstall } from "../../transport";
import { CHANGES } from "./changes";
import { Notify } from "./Notifications";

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

/** Work with the 3D view once it is clicked. The same as in Blender, Fusion and AutoCAD where they agree. */
const VIEW_SHORTCUTS: [string, string][] = [
  ["Turn", "Drag, arrows"],
  ["Slide", "Right drag, Shift+drag"],
  ["Zoom", "Wheel, + and -"],
  ["Front, right, top", "1, 3, 7"],
  ["The opposite sides", "Shift+1, 3, 7"],
  ["Usual view", "0"],
  ["Frame the picked piece", "F, double click"],
  ["Show all", "Home"],
  ["See through", "X"],
  ["Move, rotate (CAD)", "M, R"],
  ["Put down", "Esc"],
];

function Keys({ of }: { of: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5">
      {of.map(([what, keys]) => (
        <div key={what} className="contents">
          <dt>{what}</dt>
          <dd className="font-mono text-muted-foreground">{keys}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Shortcuts({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <div className="grid max-h-[70vh] gap-3 overflow-auto">
          <Keys of={SHORTCUTS} />
          <h3 className="font-medium">3D view</h3>
          <Keys of={VIEW_SHORTCUTS} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

const NEWS = "openform.news";

/** Once after there is something new. Not after the first install. */
export function WasUpdated({ version, onShow }: { version: string | undefined; onShow: () => void }) {
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (!version) return;
    const ran = read(RAN);
    const news = CHANGES[0]?.id;
    // An installer can bring changes under the same version number, so the list is asked too.
    if (ran && (ran !== version || read(NEWS) !== news)) setUpdated(true);
    // Kept at the first press, not on arrival: a profile that nobody has used stores nothing.
    const note = () => {
      keep(RAN, version);
      if (news) keep(NEWS, news);
    };
    addEventListener("pointerdown", note, { once: true, capture: true });
    addEventListener("keydown", note, { once: true, capture: true });
    return () => {
      removeEventListener("pointerdown", note, { capture: true });
      removeEventListener("keydown", note, { capture: true });
    };
  }, [version]);
  if (!updated) return null;
  return (
    <Notify>
      <p data-notice className="flex flex-wrap items-center gap-2 border-b bg-muted px-3 py-2">
        openform was updated.
        <Button size="sm" onClick={onShow}>
          What's new
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setUpdated(false)}>
          Dismiss
        </Button>
      </p>
    </Notify>
  );
}

/** Often enough that a rollout's stage is seen within the hour it begins. */
const LOOK_EVERY_MS = 60 * 60 * 1000;

/** A newer version is downloaded and waits for a press, in the notifications. While it goes in,
    from here or from Settings, openform's own screen covers the app. */
export function UpdateReady() {
  const [found, setFound] = useState<{ next: string; notes?: string | null | undefined }>();
  const [later, setLater] = useState<string>();
  const [updating, setUpdating] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    const now = (event: Event) => setUpdating((event as CustomEvent<boolean>).detail);
    addEventListener(UPDATING, now);
    return () => removeEventListener(UPDATING, now);
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    // A look that fails (offline, say) is tried again at the next one, without a word.
    const look = () =>
      updateCheck(false)
        .then((told) => setFound(told?.next ? { next: told.next, notes: told.notes } : undefined))
        .catch(() => {});
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  if (updating)
    return (
      <div
        role="status"
        className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-background"
      >
        <PixelLoader />
        <p className="font-semibold text-base">Updating openform</p>
        <p className="text-muted-foreground">Saving your work and installing. It opens again by itself.</p>
      </div>
    );
  if (!found || found.next === later) return null;
  const install = () => {
    setProblem(undefined);
    updateInstall().catch((failed) => setProblem(String(failed)));
  };
  return (
    <Notify>
      <div data-notice className="rounded-md bg-muted p-3">
        <p className="font-medium">openform {found.next} is ready</p>
        {found.notes && <p className="mt-1">{found.notes}</p>}
        <p className="mt-1 text-muted-foreground">
          {problem ?? "It restarts to update, and anything an agent is doing stops."}
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setLater(found.next)}>
            Later
          </Button>
          <Button size="sm" onClick={install}>
            Restart to update
          </Button>
        </div>
      </div>
    </Notify>
  );
}
