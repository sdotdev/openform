// The example desk arm with its real shapes, as tests/fixtures/projects/v2-shapes has them, for the core that stands in.
import { readdirSync, readFileSync } from "node:fs";
import type { Artifact, Part } from "../../../../crates/contracts/ts/generated";
import type { Extra } from "./fake-core";

const from = new URL("../../../../tests/fixtures/projects/v2-shapes/", import.meta.url);
const read = <T>(folder: string) =>
  readdirSync(new URL(folder, from))
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(new URL(folder + name, from), "utf8")) as T);

export function deskArm(): Extra {
  const artifacts = read<Artifact>("artifacts/");
  const contents: Extra["contents"] = {};
  for (const { versions } of artifacts) {
    for (const { files, sources } of versions) {
      for (const { path, sha256 } of files) {
        const bytes = readFileSync(new URL(path, from));
        contents[sha256] = path.endsWith(".bin")
          ? { as: "base64", content: bytes.toString("base64") }
          : { as: "text", content: bytes.toString("utf8") };
      }
      // The core that stands in counts revisions in a way of its own.
      for (const one of sources) {
        const { source } = one;
        const made = source.from === "artifact" && artifacts.find((a) => a.id === source.artifact_id);
        if (made) one.revision = made.versions[0]?.files[0]?.sha256 ?? "";
      }
    }
  }
  return { parts: read<Part>("parts/"), artifacts, contents };
}
