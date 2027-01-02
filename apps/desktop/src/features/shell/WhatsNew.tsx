import { Button } from "@openform/ui";
import { Dialog, DialogContent, DialogTitle } from "@openform/ui/components/dialog";
import { isTauri } from "@tauri-apps/api/core";
import { latest } from "./changes";
import { openWeb } from "./desktop";

export function WhatsNew({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] flex-col">
        <DialogTitle>What's new</DialogTitle>
        <ul className="flex min-h-0 flex-col gap-4 overflow-y-auto">
          {latest().map((change) => (
            <li key={change.id}>
              <p className={change.major ? "font-semibold" : "font-medium"}>{change.title}</p>
              <p className="text-xs text-muted-foreground">
                {change.day}
                {change.major ? " · Big change" : ""}
              </p>
              {change.points.map((point) => (
                <p key={point} className="mt-1 text-muted-foreground">
                  {point}
                </p>
              ))}
            </li>
          ))}
        </ul>
        {isTauri() && (
          <Button variant="ghost" size="sm" className="self-start" onClick={() => void openWeb("whats_new")}>
            Every change, on GitHub
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
