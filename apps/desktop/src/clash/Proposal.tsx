// The change that an AI asks for against a clash, in the chat. One press tries
// it in a run, and what comes of it is shown where the clash is.
import type { Project } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useContext, useState } from "react";
import type { Remedy } from "../guide/blocks";
import { ShowTab } from "../guide/context";
import { useTwin } from "../twin/use-twin";
import { TRIED } from "./Clashes";
import { useFixes } from "./use-fixes";

/** What it asks for, with the names of the project. */
export function askedFor(project: Project, { sizes, moves, stops }: Remedy): string[] {
  const part = (id: string) => project.parts.find((p) => p.id === id)?.name ?? id;
  const piece = (id: string) => project.instances.find((i) => i.id === id)?.name ?? id;
  const joint = (id: string) => project.joints.find((j) => j.id === id)?.name ?? id;
  return [
    ...sizes.map((s) => `Set the size "${s.size}" of ${part(s.part)} to ${s.to}.`),
    ...moves.map((m) => `Move ${piece(m.piece)} to x ${m.to[0]}, y ${m.to[1]}, z ${m.to[2]} mm.`),
    ...stops.map(
      (s) =>
        `Stop ${joint(s.joint)} ${[s.lowest !== undefined && `at ${s.lowest} at the lowest`, s.highest !== undefined && `at ${s.highest} at the highest`].filter(Boolean).join(" and ")}.`,
    ),
  ];
}

export default function Proposal({ block }: { block: Remedy }) {
  const { store: twin, state: run, project } = useTwin();
  const { store, state } = useFixes(twin);
  const show = useContext(ShowTab);
  const [pressed, setPressed] = useState(false);
  const mine = state.pieces?.every((id) => block.pieces.includes(id)) === true;
  const trying = pressed && state.looking && mine;
  const { simulation } = run;
  return (
    <section aria-label="Proposed change" className="grid gap-3 rounded-2xl border border-border bg-card p-3">
      <p className="font-medium break-words">{block.summary}</p>
      <ul className="list-disc pl-5">
        {askedFor(project, block).map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <Button
        className="justify-self-start"
        disabled={!simulation || state.looking || state.writing}
        onClick={() => {
          void store.propose(block);
          setPressed(true);
          show?.("view3d", TRIED);
        }}
      >
        Try it in a run
      </Button>
      <p className="text-muted-foreground" role="status">
        {!simulation
          ? "This project has no simulated run to try it in."
          : trying
            ? "openform is trying it. What comes of it is shown in the 3D model tab."
            : "It is only a proposal. openform tries it in a simulated run first, and nothing in your project changes before you say so."}
      </p>
    </section>
  );
}
