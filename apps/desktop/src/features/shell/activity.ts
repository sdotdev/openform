// What the chat's agent is doing now, read from what its turn has said so far.
// Every word comes from a tool it used or a reply it is writing, so that the
// cursor never shows work that is not happening.
import type { TurnId } from "@openform/contracts";
import { FENCE } from "../../guide/blocks";
import type { AgentSession, Item, SessionsState } from "../../sessions/store";
import { visible } from "../../sessions/visible";
import type { ViewId } from "./views";

export interface Activity {
  /** Changes when the agent goes on to something else, also to the same words. */
  key: string;
  words: string;
  /** Where it works. Without one, the cursor stays where it is. */
  view?: ViewId;
  /** The `data-show` of what it works on inside the view. */
  part?: string;
  /** The project file it works on. */
  file?: string;
  /** Whether the view is worth opening for it. Reading is not. */
  open?: boolean;
}

/** openform's own tools, as the AI programs name them: the words while it runs and after. */
const OWN: Record<string, [string, string, Omit<Activity, "key" | "words">]> = {
  skill: ["Reading openform's guide", "Read openform's guide", {}],
  overview: ["Reading the project", "Read the project", { view: "brief" }],
  check: ["Checking the project's files", "Checked the project's files", { view: "files" }],
  weight: ["Working out the weight", "Worked out the weight", { view: "materials" }],
  costs: ["Adding up the costs", "Added up the costs", { view: "buy" }],
  wiring: ["Checking the wiring", "Checked the wiring", { view: "wiring", part: "drawing", open: true }],
  fit: ["Checking how the pieces fit", "Checked the fit", { view: "view3d", part: "model", open: true }],
  shape: ["Trying a shape", "Tried a shape", { view: "view3d", part: "model", open: true }],
  run: ["Running the simulation", "Ran the simulation", { view: "view3d", part: "run", open: true }],
};
const NAMED = /^(?:mcp__)?openform_app(?:__|_|: ?|\.)(\w+)$/;

/** Where the records and files of a project are seen. */
function placeOf(path: string): Pick<Activity, "view" | "part" | "file"> {
  if (/^wires\//.test(path)) return { view: "wiring", part: "drawing" };
  if (/^parts\//.test(path)) return { view: "view3d", part: "model" };
  if (/^materials\//.test(path)) return { view: "materials" };
  if (/^requirements\/|^dossier\.json$|^brief\.md$/.test(path)) return { view: "brief" };
  if (path === "buying.json") return { view: "buy" };
  return { view: "files", part: `file-${path}`, file: path };
}

/** A path as the project knows it, from whatever a program named. */
export function inProject(named: string, folder: string): string | undefined {
  const slashed = (s: string) => s.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  const path = slashed(named);
  const root = slashed(folder);
  if (root && path.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return path.slice(root.length + 1);
  // Outside the project, or not a path at all.
  return /^([A-Za-z]:|\/|~)|(^|\/)\.\.(\/|$)/.test(path) ? undefined : path.replace(/^\.\//, "");
}

const LEAD = /^(?:Create|Edit|Update|Delete|Write|Change|Add|Move|Rename)\s+/;

type Tool = Extract<Item, { kind: "tool" }>;

function ofTool(item: Tool, folder: string): Omit<Activity, "key"> | undefined {
  const done = item.outcome !== undefined;
  // A step that was refused or failed changed nothing to point at.
  if (done && item.outcome !== "completed") return undefined;
  const own = NAMED.exec(item.label.trim())?.[1];
  if (own !== undefined) {
    const known = OWN[own];
    if (!known) return undefined;
    const [doing, did, place] = known;
    return { words: done ? did : doing, ...place };
  }
  if (item.tool === "edit") {
    // The last file named: a program that takes one away and writes it anew names both.
    const named = item.files.at(-1) ?? item.label.split(",").at(-1)?.trim().replace(LEAD, "") ?? "";
    const path = inProject(named, folder);
    const name = visible((path ?? named.replaceAll("\\", "/")).split("/").at(-1) ?? "").slice(0, 40);
    const gone = /(^|,\s*)Delete\b/.test(item.label) && !/(^|,\s*)(Create|Edit|Write|Update)\b/.test(item.label);
    const [doing, did] = gone ? ["Removing", "Removed"] : ["Writing", "Wrote"];
    const words = `${done ? did : doing} ${name || "a file"}`;
    return path ? { words, ...placeOf(path), open: true } : { words };
  }
  if (item.tool === "command") return { words: done ? "Ran a command" : "Running a command" };
  if (item.tool === "web" || item.tool === "search") return { words: done ? "Searched" : "Searching" };
  if (item.tool === "read") return { words: done ? "Read a file" : "Reading a file" };
  return undefined;
}

/** What a block that is still being written says it is, with the last thing named in it. */
function drafting(reply: string): Omit<Activity, "key"> | undefined {
  const open = reply.lastIndexOf(`\`\`\`${FENCE}`);
  if (open < 0) return undefined;
  const block = reply.slice(open + 3 + FENCE.length);
  if (/\n```[ \t]*(\r?\n|$)/.test(block)) return undefined;
  const kind = /"kind"\s*:\s*"(\w+)"/.exec(block)?.[1];
  if (kind === "brief") return { words: "Writing the Brief", view: "brief" };
  if (kind === "questions") return { words: "Writing questions for you" };
  if (kind === "circuit") return { words: "Drawing up the wires", view: "wiring" };
  if (kind === "fix") return { words: "Working out a change" };
  if (kind !== "design") return undefined;
  const parts = block.indexOf('"parts"');
  const wires = block.indexOf('"wires"');
  if (wires >= 0 && wires > parts) return { words: "Drawing up the wires", view: "wiring" };
  const named =
    parts < 0 ? undefined : [...block.slice(parts).matchAll(/"name"\s*:\s*"((?:[^"\\\n]){1,40})"/g)].at(-1)?.[1];
  return { words: named ? `Designing: ${visible(named)}` : "Designing", view: "view3d" };
}

/** What the agent of the chat on screen is doing, or nothing when it is at rest. */
export function activityOf(
  state: SessionsState,
  session: AgentSession | undefined,
  folder: string,
  /** A reply's text with what was streamed after what is saved. */
  said: (turnId: TurnId, block: string, saved: string, lastPiece: number) => string,
): Activity | undefined {
  const turn = session?.turns.at(-1);
  // A turn read back from before, whose program has ended since, is not at work.
  if (!session || !turn || turn.ended || !state.open.has(session.id)) return undefined;
  if (state.stopping.has(session.id)) return undefined;
  if (state.approvals.some((a) => a.sessionId === session.id)) return { key: "asks", words: "Waiting for you" };
  // With several steps at once, one that still runs is told of before one that is over.
  const running = turn.items.findLast((i) => i.kind === "tool" && !i.outcome && !i.interrupted);
  if (running?.kind === "tool" && NAMED.exec(running.label.trim())?.[1] !== "show") {
    const found = ofTool(running, folder);
    if (found) return { ...found, key: `${turn.id}/${running.call}/${found.words}` };
  }
  for (let at = turn.items.length - 1; at >= 0; at--) {
    const item = turn.items[at];
    if (!item) continue;
    if (item.kind === "reply") {
      const text = said(turn.id, item.block, item.text, item.lastPiece);
      const found = drafting(text);
      if (found) return { ...found, key: `${turn.id}/${item.block}/${found.words}` };
      // More has come than is saved, so it is still being written.
      if (at === turn.items.length - 1 && text !== item.text)
        return { key: `${turn.id}/${item.block}`, words: "Replying" };
    } else if (item.kind === "tool") {
      // What it shows has its own way there, and the cursor then goes.
      if (NAMED.exec(item.label.trim())?.[1] === "show") return undefined;
      const found = ofTool(item, folder);
      // A step is told of until the next one, so that a quick one is seen too.
      if (found) return { ...found, key: `${turn.id}/${item.call}/${found.words}` };
    }
    break;
  }
  return { key: `${turn.id}/thinking`, words: "Thinking" };
}
