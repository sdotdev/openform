// The directions the product could take. The one looked at is large.
import type { Concept } from "@openform/contracts";
import { useState } from "react";
import { MOST_CONCEPTS } from "../../guide/blocks";
import { Picture } from "./Picture";

export function Concepts({ concepts: all, by }: { concepts: Concept[]; by: string }) {
  const concepts = all.slice(0, MOST_CONCEPTS);
  const [at, setAt] = useState(0);
  const chosen = concepts[at] ?? concepts[0];
  if (!chosen) return null;
  return (
    <section aria-label="Concept sketches" className="space-y-3">
      {chosen.sketch && <Picture svg={chosen.sketch} name={chosen.name} className="aspect-[16/10] max-h-80" />}
      <p className="text-xs text-muted-foreground">
        Concept sketch by {by}. An idea, not the design, and not to scale.
      </p>
      {concepts.length > 1 ? (
        <ul className="grid grid-cols-3 gap-3">
          {concepts.map((concept, n) => (
            <li key={concept.name}>
              <button
                type="button"
                aria-pressed={concept === chosen}
                onClick={() => setAt(n)}
                className="grid h-full w-full content-start gap-1.5 rounded-2xl p-2 text-left hover:bg-card aria-pressed:bg-card"
              >
                {concept.sketch && <Picture svg={concept.sketch} name={concept.name} className="aspect-[4/3]" />}
                <span className="px-1 font-medium">{concept.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="break-words">
        <span className="font-medium">{chosen.name}.</span> <span className="text-muted-foreground">{chosen.idea}</span>
      </p>
    </section>
  );
}
