// The way from a line of the brief to what it is about.
import type { DossierPlace } from "@openform/contracts";
import { Button } from "@openform/ui";
import { BoxLayered, CodeLayered, CpuLayered, ListLayered, ShoppingCartLayered } from "@openform/ui/icons";
import { useContext } from "react";
import { useProject } from "../../context";
import { useKept } from "../../kept";
import { usePicked } from "../../twin/chosen";
import { useTwinStore } from "../../twin/use-twin";
import { ViewsContext } from "../shell/views";
import { linksOf, type PartLink, partLinks } from "./opens";

const PLACE = {
  buy: { view: "buy", words: "Buy", Icon: ShoppingCartLayered },
  circuit: { view: "wiring", words: "Circuit", Icon: CpuLayered },
  code: { view: "files", words: "Code and files", Icon: CodeLayered },
} as const;

export function LineLinks({ line }: { line: string }) {
  const { project } = useProject().opened;
  const { parts, also } = linksOf(line, project);
  return <Row parts={parts} also={also} />;
}

export function PartLinks({ names }: { names: string[] }) {
  const { project } = useProject().opened;
  return <Row parts={partLinks(names, project)} />;
}

function Row({ parts, also = [] }: { parts: PartLink[]; also?: DossierPlace[] }) {
  const views = useContext(ViewsContext);
  const [, pick] = usePicked(useTwinStore());
  // The model may have been left showing the printable parts only, without the one asked for.
  const [, showPieces] = useKept("pieces in the model", "all");
  if (!views || (!parts.length && !also.length)) return null;
  return (
    <span className="ml-2 inline-flex flex-wrap gap-1.5 align-middle">
      {parts.map(({ name, piece }) => (
        <Button
          key={name}
          variant="secondary"
          size="xs"
          title={piece ? `Show ${name} in the 3D model` : `${name} is not in the 3D model yet. Show the parts.`}
          onClick={() => {
            if (!piece) return views.show("parts");
            showPieces("all");
            pick(piece);
            views.show("view3d");
          }}
        >
          {piece ? <BoxLayered aria-hidden className="size-5" /> : <ListLayered aria-hidden className="size-5" />}
          {name}
        </Button>
      ))}
      {also.map((place) => {
        const { view, words, Icon } = PLACE[place];
        return (
          <Button key={place} variant="secondary" size="xs" onClick={() => views.show(view)}>
            <Icon aria-hidden className="size-5" />
            {words}
          </Button>
        );
      })}
    </span>
  );
}
