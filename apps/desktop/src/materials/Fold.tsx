import type { ReactNode } from "react";
import { useKept } from "../kept";

/** A tool that is not needed on every visit: one line until the user opens it. */
export function Fold({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useKept(`${id}.open`, false);
  return (
    <section aria-labelledby={id}>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer">
          <h2 id={id} className="inline font-medium">
            {title}
          </h2>
        </summary>
        <div className="grid gap-2 pt-2">{children}</div>
      </details>
    </section>
  );
}
