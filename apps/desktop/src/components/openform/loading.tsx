// What stands where something is still on its way. The bar moves by transform alone, so it goes
// on while the page is busy drawing. The shapes of the views are in skeletons.tsx.
import { FrameSkeleton } from "./skeletons";

/** Work whose length is not known. */
export function ProgressBar({ label }: { label: string }) {
  return (
    <div role="progressbar" aria-label={label} className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="progress-slide h-full w-1/3 rounded-full bg-primary" />
    </div>
  );
}

/** Over the whole of the work while a project is made or opened. */
export function Opening({ label }: { label: string }) {
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-background">
      {/* Floats over the frame, so that it pushes none of it down. */}
      <div className="absolute top-1/2 left-1/2 z-10 grid w-full max-w-sm -translate-x-1/2 -translate-y-1/2 gap-2 rounded-2xl bg-card p-4 text-center">
        <p role="status">{label}</p>
        <ProgressBar label={label} />
      </div>
      <FrameSkeleton />
    </div>
  );
}
