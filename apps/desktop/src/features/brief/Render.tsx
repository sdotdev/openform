// The product as its own geometry makes it, lit like a photograph. Opens the model.
import { useContext, useEffect, useState } from "react";
import { useMeshes } from "../../cad/use-meshes";
import { useProject } from "../../context";
import { ViewsContext } from "../shell/views";
import { render } from "./studio";

export default function Render() {
  const { project } = useProject().opened;
  const views = useContext(ViewsContext);
  const meshes = useMeshes();
  const [picture, setPicture] = useState<ReturnType<typeof render>>();
  // After the page is on screen, because a detailed part takes a moment.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setPicture(render(project, meshes)));
    return () => cancelAnimationFrame(frame);
  }, [project, meshes]);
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
