// From affectUI's Thinking Loader (MIT, LICENSE.txt), https://www.affectui.com/r/thinking-loader.json.
// Edited: the label is only ever what is really happening, so the made-up phases, the pill and
// "Thought for 6s" are gone; theme colours; the rays are characters; no <style>, which the CSP blocks.
import { AsciiSpinner } from "./ascii";

export function ThinkingLoader({ label }: { label: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <AsciiSpinner />
      {/* A new label rises in; the light sweeps over it while it works. */}
      <span key={label} className="rise-in min-w-0 truncate">
        <span className="shine">{label}</span>
      </span>
    </span>
  );
}
