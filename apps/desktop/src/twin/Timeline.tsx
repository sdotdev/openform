/**
 * The run as a measured line: how far it has got, and where each problem began.
 * Hidden from screen readers, which get the same figures in the words beside it.
 */
export function Timeline({ seconds, length, began }: { seconds: number; length: number; began: number[] }) {
  const at = (s: number) => `${Math.min(100, (s / length) * 100)}%`;
  return (
    <div aria-hidden="true" className="relative mx-1 h-4">
      <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
      <div className="absolute top-1/2 left-0 h-px bg-ink" style={{ width: at(seconds) }} />
      <div className="absolute top-0.5 left-0 h-3 w-px bg-line" />
      <div className="absolute top-0.5 right-0 h-3 w-px bg-line" />
      {[...new Set(began)].map((s) => (
        <div
          key={s}
          className="absolute top-1 size-2 -translate-x-1/2 rotate-45 bg-status-clash"
          style={{ left: at(s) }}
        />
      ))}
      <div
        className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink"
        style={{ left: at(seconds) }}
      />
    </div>
  );
}
