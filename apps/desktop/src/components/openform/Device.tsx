// The outline of a phone or a computer, around whatever a simulation shows on one. Its screen
// keeps the device's proportions at any width; what does not fit scrolls inside it.
import type { ReactNode } from "react";

export function Device({ kind, children }: { kind: "phone" | "computer"; children?: ReactNode }) {
  if (kind === "phone")
    return (
      <div
        data-device="phone"
        className="w-full max-w-64 justify-self-center self-start rounded-[2.5rem] border-2 bg-muted p-2"
      >
        <div aria-hidden className="mx-auto mb-2 h-4 w-20 rounded-full bg-background" />
        <div className="relative aspect-[390/844] overflow-hidden rounded-[1.75rem] bg-background">
          <div className="absolute inset-0 overflow-auto">{children}</div>
        </div>
        <div aria-hidden className="mx-auto mt-2 h-1 w-20 rounded-full bg-muted-foreground" />
      </div>
    );
  return (
    <div data-device="computer" className="w-full max-w-sm justify-self-center self-start">
      <div className="mx-4 rounded-t-2xl border-2 border-b-0 bg-muted p-2">
        <div className="relative aspect-[16/10] overflow-hidden rounded-md bg-background">
          <div className="absolute inset-0 overflow-auto p-2">{children}</div>
        </div>
      </div>
      <div aria-hidden className="flex h-3 justify-center rounded-b-xl rounded-t-sm border-2 bg-muted">
        <div className="h-1 w-16 rounded-b-md bg-background" />
      </div>
    </div>
  );
}
