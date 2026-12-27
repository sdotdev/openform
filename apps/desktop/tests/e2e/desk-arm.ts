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
    for (const { files } of versions) {
      for (const { path, sha256 } of files) {
        const bytes = readFileSync(new URL(path, from));
        contents[sha256] = path.endsWith(".bin")
          ? { as: "base64", content: bytes.toString("base64") }
          : { as: "text", content: bytes.toString("utf8") };
      }
    }
  }
  return { parts: read<Part>("parts/"), artifacts, contents };
}
