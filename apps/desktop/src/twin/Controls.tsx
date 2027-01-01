// The parts that a person works, as buttons: the same as taking hold of them in the model.
import type { Project } from "@openform/contracts";
import { Button } from "@openform/ui";

import { controlOf, flick, push, tap } from "./hands";
import type { TwinStore } from "./store";

const PUSHES = [
  ["Left", "x", 0],
  ["Right", "x", 1],
  ["Down", "y", 0],
  ["Up", "y", 1],
] as const;

export function Controls({ store, project }: { store: TwinStore; project: Project }) {
  const parts = project.instances.flatMap((i) => {
    const kind = controlOf(project, i.id);
    return kind ? [{ id: i.id, name: i.name, kind }] : [];
  });
  if (!parts.length) return null;
  const share = (id: string) => {
    const reading = store.getState().frame?.readings[id as keyof object];
    return reading && "share" in reading
      ? (reading.share as number)
      : reading && "turns" in reading
        ? reading.turns
        : 0.5;
  };
  return (
    <section aria-label="Work the parts">
      <p className="font-medium">Work the parts</p>
      <p className="text-xs text-muted-foreground">Or drag them in the model.</p>
      <ul className="mt-1 grid gap-1">
        {parts.map(({ id, name, kind }) => (
          <li key={id} className="flex flex-wrap items-center gap-1">
            <span className="mr-auto">{name}</span>
            {kind === "stick" &&
              PUSHES.map(([word, axis, to]) => (
                <Button
                  key={word}
                  size="sm"
                  variant="secondary"
                  aria-label={`Push ${name} ${word.toLowerCase()}`}
                  onClick={() => flick(store, id, axis, to)}
                >
                  {word}
                </Button>
              ))}
            {(kind === "dial" || kind === "endless") &&
              [-0.1, 0.1].map((by) => (
                <Button
                  key={by}
                  size="sm"
                  variant="secondary"
                  aria-label={`Turn ${name} ${by < 0 ? "down" : "up"}`}
                  onClick={() => push(store, id, Math.min(1, Math.max(0, share(id) + by)))}
                >
                  {by < 0 ? "Less" : "More"}
                </Button>
              ))}
            {kind !== "dial" && (
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Press ${name}`}
                onClick={() => {
                  const reading = store.getState().frame?.readings[id as keyof object];
                  if (kind !== "slide") tap(store, id);
                  else
                    store.act({
                      input: reading && "closed" in reading && reading.closed ? "let_go" : "press",
                      instance_id: id,
                    });
                }}
              >
                {kind === "slide" ? "Slide" : "Press"}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
