// The cursors that put new pieces into the model, one to each piece on its way.
import type { Project } from "@openform/contracts";
import { useEffect, useState } from "react";
import { Hand } from "../features/shell/Hand";
import type { Hand as At, View } from "./scene";

export function Builders({ view, project }: { view: View; project: Project }) {
  const [hands, setHands] = useState<At[]>([]);
  useEffect(() => view.onHands(setHands), [view]);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {hands.map(({ hand, id, x, y }) => {
        const part = project.parts.find((p) => p.id === project.instances.find((i) => i.id === id)?.part_id);
        return <Hand key={hand} x={x} y={y} agent="mechanical" words={`Placing ${part?.name ?? "a piece"}`} />;
      })}
    </div>
  );
}
