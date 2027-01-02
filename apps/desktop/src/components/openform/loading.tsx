// What stands where something is still on its way. The bar and the rows move by
// transform and opacity alone, so they go on while the page is busy drawing.
import { Skeleton } from "@openform/ui/components/skeleton";

/** Work whose length is not known. */
export function ProgressBar({ label }: { label: string }) {
  return (
    <div role="progressbar" aria-label={label} className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="progress-slide h-full w-1/3 rounded-full bg-primary" />
    </div>
  );
}

/** The shape of a list that is being read. */
export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" aria-busy className="grid w-full gap-3 rounded-2xl bg-card p-5">
      {Array.from({ length: rows }, (_, n) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: they are all alike and never move.
        <div key={n} className="grid gap-2">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      ))}
    </div>
  );
}

/** Over the whole of the work while a project is made or opened. */
export function Opening({ label }: { label: string }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col gap-4 bg-background p-4">
      <div className="mx-auto grid w-full max-w-sm gap-2 py-4 text-center">
        <p role="status">{label}</p>
        <ProgressBar label={label} />
      </div>
      <div aria-hidden className="flex min-h-0 flex-1 gap-4">
        <Skeleton className="h-full flex-1 rounded-2xl" />
        <div className="flex w-80 flex-col gap-3 max-md:hidden">
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="mt-auto h-20 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
