// The cursors that put new pieces and wires into the model, one to each on its way.
import type { Project } from "@openform/contracts";
import { useEffect, useState } from "react";
import { Hand } from "../features/shell/Hand";
import type { Hand as At, View } from "./scene";

export function Builders({ view, project }: { view: View; project: Project }) {
  const [hands, setHands] = useState<At[]>([]);
  useEffect(() => view.onHands(setHands), [view]);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {hands.map(({ hand, id, to, held, x, y }) => {
        const name = (id: string) =>
          project.parts.find((p) => p.id === project.instances.find((i) => i.id === id)?.part_id)?.name ?? "a piece";
        return to ? (
          <Hand key={`wire-${hand}`} x={x} y={y} agent="electronics" words={`Wiring ${name(id)} to ${name(to)}`} />
        ) : (
          <Hand key={`piece-${hand}`} x={x} y={y} held={held} agent="mechanical" words={`Placing ${name(id)}`} />
        );
      })}
    </div>
  );
}
