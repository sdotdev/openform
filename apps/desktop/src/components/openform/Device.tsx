// The outline of a phone or a computer, around whatever a simulation shows on one.
import type { ReactNode } from "react";

export function Device({ kind, children }: { kind: "phone" | "computer"; children?: ReactNode }) {
  if (kind === "phone")
    return (
      <div data-device="phone" className="w-full max-w-64 rounded-[2.5rem] border-2 bg-muted p-2">
        <div aria-hidden className="mx-auto mb-2 h-4 w-20 rounded-full bg-background" />
        <div className="overflow-hidden rounded-[1.75rem] bg-background">{children}</div>
        <div aria-hidden className="mx-auto mt-2 h-1 w-20 rounded-full bg-muted-foreground" />
      </div>
    );
  return (
    <div data-device="computer" className="w-full max-w-sm">
      <div className="mx-4 rounded-t-2xl border-2 border-b-0 bg-muted p-2">
        <div className="min-h-28 rounded-md bg-background p-2">{children}</div>
      </div>
      <div aria-hidden className="flex h-3 justify-center rounded-b-xl rounded-t-sm border-2 bg-muted">
        <div className="h-1 w-16 rounded-b-md bg-background" />
      </div>
    </div>
  );
}
