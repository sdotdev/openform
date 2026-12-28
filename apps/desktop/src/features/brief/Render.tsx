// The product as its own geometry makes it, lit like a photograph. Opens the model.
import { useContext, useEffect, useState } from "react";
import { useMeshes } from "../../cad/use-meshes";
import { useProject } from "../../context";
import { colourOf } from "../../twin/colours";
import { ViewsContext } from "../shell/views";
import { render } from "./studio";

type Picture = ReturnType<typeof render>;
/** The last one drawn. Drawing takes a moment, and the page is left and opened often. */
let last: { key: string; meshes: unknown[]; picture: Picture } | undefined;
/** A design lands record by record, so the picture waits for them to stop. */
const SETTLE_MS = 600;

export default function Render() {
  const { project } = useProject().opened;
  const views = useContext(ViewsContext);
  const meshes = useMeshes();
  // Everything the picture shows, apart from the shapes themselves.
  const key = JSON.stringify([
    project.manifest.up,
    project.instances.map((i) => [i.part_id, i.place]),
    project.parts.map((p) => [p.id, colourOf(project, p)]),
  ]);
  const shapes = Object.values(meshes);
  const known = last?.key === key && same(last.meshes, shapes) ? last.picture : undefined;
  const [picture, setPicture] = useState<Picture>(known);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key says what of the project is drawn.
  useEffect(() => {
    if (last?.key === key && same(last.meshes, Object.values(meshes))) return setPicture(last.picture);
    const timer = setTimeout(() => {
      last = { key, meshes: Object.values(meshes), picture: render(project, meshes) };
      setPicture(last.picture);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key, meshes]);
  if (!picture) return null;
  const without = project.instances.length - picture.pieces;
  return (
    <figure className="space-y-2">
      <button type="button" className="block w-full" onClick={() => views?.show("view3d")}>
        <img
          src={picture.url}
          alt="The product, rendered from the shapes of its parts. Opens the 3D model."
          className="aspect-[16/10] w-full rounded-2xl object-cover"
        />
      </button>
      <figcaption className="text-xs text-muted-foreground">
        Made from the real shapes of the parts. The finish will differ.
        {without > 0 && ` ${without} of ${project.instances.length} pieces have no shape or place yet.`}
      </figcaption>
    </figure>
  );
}

const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((each, i) => each === b[i]);
