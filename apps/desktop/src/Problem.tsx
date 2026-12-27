import type { CommandError } from "@openform/contracts";

/** What happened and what to do, as the core said it. */
export function Problem({ error }: { error: CommandError | undefined }) {
  return (
    <div role="alert" className="empty:hidden">
      {error && (
        <p className="rounded-lg bg-status-clash-soft px-3 py-2 text-status-clash">
          {error.message} {error.next_step}
        </p>
      )}
    </div>
  );
}
