import type { Artifact, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, test } from "vitest";
import { exportOf, exportPath, exportSources, exportsOf, sourcesNow } from "./exports";

const [one, two] = example.parts.map((p) => p.id) as [string, string];
const file = (id: string, path: string, about?: string, tool = "openform export", made_at = "1"): Artifact => ({
  id,
  name: id,
  kind: "other",
  ...(about !== undefined && { about: { record: "part", id: about } }),
  versions: [
    {
      version: 1,
      made_at,
      made_by: { who: "user" },
      tool: { name: tool, version: "1" },
      sources: [],
      files: [{ path, bytes: 1, sha256: path }],
    },
  ],
});
const source: Artifact = {
  ...file("source", "cad/a.step", one, "none"),
  kind: "shape",
};
source.versions[0]?.files.push({ path: "cad/source.json", bytes: 1, sha256: "s" });

const project: Project = {
  ...example,
  artifacts: [
    source,
    file("part stl", "exports/Lid.stl", one),
    file("all stl", "exports/Arm.stl", undefined, "openform export", "3"),
    file("part step", "exports/Lid.step", one, "openform export", "2"),
    file("not ours", "exports/Base.stl", two, "slicer"),
    file("strange", "exports/Base.exe", two),
  ],
};

test("a file is written again in its own place, and not over another one", () => {
  expect(exportsOf(project).map((a) => a.id)).toEqual(["all stl", "part step", "part stl"]);
  expect(exportOf(project, one, "stl")?.id).toBe("part stl");
  expect(exportOf(project, undefined, "stl")?.id).toBe("all stl");
  expect(exportOf(project, two, "stl")).toBeUndefined();
  expect(exportOf(project, one, "glb")).toBeUndefined();
  // Another part can have the same name, and a system can see no difference between a and A.
  expect(exportPath(project, "base", "stl")).toBe("exports/base 2.stl");
  expect(exportPath(project, "base", "glb")).toBe("exports/base.glb");
  expect(exportPath(project, "../con", "stl")).toBe("exports/con 2.stl".replace("con 2", "product"));
});

test("a part's file follows its shape, and the product's follows every place too", () => {
  expect(exportSources(project, one, "stl")).toEqual([{ from: "artifact", artifact_id: "source" }]);
  expect(exportSources(project, two, "stl")).toEqual([]);
  const all = exportSources(project, undefined, "stl");
  expect(all.filter((s) => s.from === "record")).toHaveLength(project.instances.length);
  // Only a GLB file is turned to stand upright, and one part in it is too.
  const up = { from: "record", target: { record: "up" }, fields: [] };
  expect(exportSources(project, undefined, "glb")).toEqual([...all, up]);
  expect(exportSources(project, one, "glb")).toEqual([{ from: "artifact", artifact_id: "source" }, up]);
  expect(sourcesNow(project, project.artifacts[2] as Artifact)).toEqual(all);
  expect(sourcesNow(project, project.artifacts[1] as Artifact)).toEqual(exportSources(project, one, "stl"));
});
