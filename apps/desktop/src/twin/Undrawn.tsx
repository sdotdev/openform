// Says which pieces the model leaves out, and offers to have the AI add them.

import { useCad, useCadState } from "../cad/context";
import { useProject } from "../context";
import { anyGap, projectGaps, projectRequest } from "../guide/gaps";
import { SendToAi } from "../sessions/SendToAi";

/** How many names are said before the rest is counted. */
const NAMED = 4;

/** `drawn` says which parts have a shape on screen. */
export function Undrawn({ drawn }: { drawn: (partId: string) => boolean }) {
  const { opened } = useProject();
  // Shapes that are still being made are not missing.
  const working = useCadState(useCad())?.work !== undefined;
  const gaps = projectGaps(opened.project, drawn);
  if (working || !anyGap(gaps)) return null;
  const names = [...gaps.noShape, ...gaps.noPlace];
  const more = names.length - NAMED;
  return (
    <div className="pointer-events-auto grid max-w-xs justify-items-start gap-1 rounded-2xl bg-card p-3">
      <p className="text-sm text-status-warn wrap-anywhere">
        {names.length === 1 ? "1 piece is" : `${names.length} pieces are`} not drawn: {names.slice(0, NAMED).join(", ")}
        {more > 0 && ` and ${more} more`}.
      </p>
      <SendToAi
        label={() => `Have the modelling agent add ${names.length === 1 ? "it" : "them"}`}
        text={() => projectRequest(gaps)}
      />
    </div>
  );
}
