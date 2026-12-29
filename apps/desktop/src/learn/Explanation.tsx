// What openform can say of the picked piece. What the project says, what the run
// showed, what is true in general and what nobody knows stand apart.
import type { Instance, Project } from "@openform/contracts";
import type { Frame } from "@openform/twin";
import type { ReactNode } from "react";
import { factsOf } from "./facts";

export function Explanation({
  project,
  piece,
  shaped,
  frame,
  arrows,
}: {
  project: Project;
  piece: Instance;
  shaped: boolean;
  frame: Frame | undefined;
  /** Why an arrow is missing, or dashed. */
  arrows: readonly string[];
}) {
  const facts = factsOf(project, piece.id, shaped, frame);
  if (!facts) return null;
  const none = !shaped
    ? "No arrow, because this piece has no 3D shape yet."
    : piece.place.state !== "known"
      ? "No arrow, because nobody has said where this piece goes."
      : undefined;
  return (
    <div className="@container grid gap-2">
      {none && <p className="text-muted-foreground">{none}</p>}
      {arrows.map((text) => (
        <p key={text} className="text-muted-foreground">
          {text}
        </p>
      ))}
      <dl className="grid gap-x-4 gap-y-1.5 @[30rem]:grid-cols-[9rem_1fr]">
        <Kind name="What it does here" texts={facts.here} />
        {facts.wires.length > 0 && (
          <Row name="Its wires">
            <ul className="grid gap-1.5">
              {facts.wires.map(({ pin, role, can, to }) => (
                <li key={pin}>
                  {/* One line for each pin. What the pin is opens under it. */}
                  <details>
                    <summary className="cursor-pointer">
                      {to.map(({ colour, other }, at) => (
                        <span key={`${colour} ${other}`} className={at ? "block" : undefined}>
                          <span className="font-mono text-xs">{pin}</span>
                          {colour ? ` by the ${colour} wire to ` : " by a wire to "}
                          <span className="font-mono text-xs">{other}</span>
                        </span>
                      ))}
                    </summary>
                    <p className="text-muted-foreground">{[role, ...can].map((t) => t.text).join(" ")}</p>
                  </details>
                </li>
              ))}
            </ul>
          </Row>
        )}
        <Kind
          name="In this run"
          texts={!facts.run ? ["Nothing has run yet."] : facts.run.length ? facts.run : ["Nothing to say of it yet."]}
        />
      </dl>
      <Folded name="In general" texts={facts.general.map((t) => t.text)} />
      <Folded name="Not known" texts={facts.unknown} />
    </div>
  );
}

function Kind({ name, texts }: { name: string; texts: readonly string[] }) {
  if (!texts.length) return null;
  return (
    <Row name={name}>
      {texts.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </Row>
  );
}

function Folded({ name, texts }: { name: string; texts: readonly string[] }) {
  if (!texts.length) return null;
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground">{name}</summary>
      {texts.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </details>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid @[30rem]:col-span-2 @[30rem]:grid-cols-subgrid">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="grid gap-0.5">{children}</dd>
    </div>
  );
}
