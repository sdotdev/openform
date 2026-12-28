// The jobs that the chats did: brief, 3D model, circuit and so on. Each comes
// from a step that completed or a record that differs afterwards, so that no
// job and no agent is ever made up.

import type { ArtifactKind, Project } from "@openform/contracts";
import type { TurnWork } from "@openform/crew";
import type { TurnChange } from "../guide/changes";

export const JOBS = {
  brief: { name: "Brief", view: "brief" },
  model: { name: "3D model", view: "view3d" },
  circuit: { name: "Circuit", view: "wiring" },
  program: { name: "Program", view: "files" },
  parts: { name: "Parts and materials", view: "parts" },
  brand: { name: "Brand", view: "brand" },
  checks: { name: "Checks", view: "view3d" },
} as const;
export type JobKind = keyof typeof JOBS;
const ORDER = Object.keys(JOBS) as JobKind[];

export interface Job {
  kind: JobKind;
  /** The chats that did it, in the order they first did. */
  chats: readonly string[];
  /** ISO time of the newest work on it. */
  at: string;
  state: "working" | "answered" | "stopped" | "failed";
  /** What it did, such as "4 pieces added". */
  did: readonly string[];
}

const ARTIFACTS: Partial<Record<ArtifactKind, JobKind>> = {
  shape: "model",
  motion: "model",
  sketch: "program",
  firmware: "program",
  parts_list: "parts",
  cost: "parts",
  mass: "parts",
  packaging: "brand",
  test_report: "checks",
};

/** Where openform keeps each kind of thing in a project, and what programs are written in. */
const FILES: readonly (readonly [RegExp, JobKind])[] = [
  [/(^|\/)(brief\.md|dossier\.json)$|(^|\/)requirements\/[^/]+\.json$/, "brief"],
  [/(^|\/)(instances|joints)\/[^/]+\.json$/, "model"],
  [/(^|\/)wires\/[^/]+\.json$/, "circuit"],
  [/(^|\/)(parts|materials)\/[^/]+\.json$|(^|\/)buying\.json$/, "parts"],
  [/(^|\/)brand\.json$/, "brand"],
  [/\.(ino|cpp|cc|c|h|hpp)$/, "program"],
  [/(^|\/)(cad|artifacts)\/.+\.(js|py|step|stl)$/, "model"],
];
export const jobOfFile = (path: string): JobKind | undefined => {
  const plain = path.replaceAll("\\", "/");
  return FILES.find(([pattern]) => pattern.test(plain))?.[1];
};

/** openform's own tools that check something, and the words for each. */
const CHECKS: Record<string, string> = {
  check: "the files",
  wiring: "the wiring",
  fit: "the fit",
  run: "a simulated run",
};

const RECORDS: Record<string, [JobKind, string] | undefined> = {
  brief: ["brief", "text"],
  requirement: ["brief", "requirement"],
  dossier: ["brief", "page"],
  instance: ["model", "piece"],
  joint: ["model", "joint"],
  wire: ["circuit", "wire"],
  part: ["parts", "part"],
  material: ["parts", "material"],
  simulation: ["checks", "saved run"],
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * `changes` gives what differed in the project after a request, when this computer
 * noted it. Turns are taken oldest first, so that the newest one gives the state.
 */
export function jobsOf(
  turns: readonly TurnWork[],
  changes: (turn: string) => TurnChange | undefined,
  project: Pick<Project, "artifacts">,
): Job[] {
  interface Gathered {
    chats: Set<string>;
    at: string;
    state: Job["state"];
    /** By the record and what happened to it, so that one changed twice counts once. */
    records: Map<string, { verb: string; noun: string }>;
    files: Set<string>;
    checks: Map<string, number>;
  }
  const all = new Map<JobKind, Gathered>();
  for (const turn of [...turns].sort((a, b) => a.at.localeCompare(b.at))) {
    const job = (kind: JobKind) => {
      let found = all.get(kind);
      if (!found) {
        found = {
          chats: new Set(),
          at: turn.at,
          state: turn.outcome,
          records: new Map(),
          files: new Set(),
          checks: new Map(),
        };
        all.set(kind, found);
      }
      found.chats.add(turn.chat);
      found.at = turn.at;
      found.state = turn.outcome;
      return found;
    };
    for (const path of turn.files) {
      const kind = jobOfFile(path);
      if (kind) job(kind).files.add(path.replaceAll("\\", "/"));
    }
    for (const tool of [...turn.tools, ...Object.values(turn.running)]) {
      // A shape that is only tried is still work on the model.
      if (tool === "shape") job("model");
    }
    for (const tool of turn.tools) {
      if (!CHECKS[tool]) continue;
      const { checks } = job("checks");
      checks.set(tool, (checks.get(tool) ?? 0) + 1);
    }
    const change = changes(turn.turn);
    // A turn that was undone left nothing behind. When two answers were at work at
    // once, what differs cannot be told apart, so only each one's own steps count.
    if (!change || change.undone || change.together) continue;
    for (const [verb, list] of [
      ["added", change.added],
      ["changed", change.changed],
      ["removed", change.removed],
    ] as const) {
      for (const { target } of list) {
        const id = "id" in target ? target.id : "";
        const artifact = target.record === "artifact" ? project.artifacts.find((a) => a.id === id) : undefined;
        const [kind, noun] = artifact
          ? [ARTIFACTS[artifact.kind], artifact.kind === "shape" ? "shape" : "result"]
          : (RECORDS[target.record] ?? []);
        if (!kind || !noun) continue;
        const { records } = job(kind);
        const key = `${target.record}/${id}`;
        // What was added and then changed was still added by the chats.
        if (!(verb === "changed" && records.get(key)?.verb === "added")) records.set(key, { verb, noun });
      }
    }
  }
  return ORDER.flatMap((kind) => {
    const found = all.get(kind);
    if (!found) return [];
    const counts = new Map<string, number>();
    for (const { verb, noun } of found.records.values()) {
      const key = `${verb} ${noun}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const did = [...counts].map(([key, count]) => {
      const [verb, ...noun] = key.split(" ");
      return `${plural(count, noun.join(" "))} ${verb}`;
    });
    for (const [tool, count] of found.checks) {
      did.push(`checked ${CHECKS[tool]}${count > 1 ? ` ${count} times` : ""}`);
    }
    if (!found.records.size && found.files.size) did.push(`${plural(found.files.size, "file")} written`);
    return [{ kind, chats: [...found.chats], at: found.at, state: found.state, did }];
  });
}
