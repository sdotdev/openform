// A question in one plain sentence. It only chooses words: what is asked, and
// every danger in `risks`, is as openform was told.

import type { Approval } from "./store";
import { visible } from "./visible";
import { beginning, risks } from "./words";

/** What openform's check of a command says of it, when it has looked. */
type Checked = { summary?: string; why_asked?: string; danger?: boolean };

export interface Plain {
  kind: "command" | "delete" | "files" | "network" | "other";
  /** What would happen, as a sentence about who asks. */
  sentence: string;
  /** Why openform asks about this one, when it says. */
  why: string | undefined;
  /** Which files, by their names alone. */
  named: string | undefined;
  /** What can go wrong, in sight without Details. */
  warnings: string[];
  /** Some of the sentence or of a warning is only under Details. */
  cut: boolean;
}

/** How much of a title is shown large. The rest is in the details. */
export const TITLE_LENGTH = 120;

const slashes = (path: string) => path.replace(/\\+/g, "/").replace(/\/+$/, "");
/** Whether a path is in the folder. A path from `.` is taken to start there. */
export function within(path: string, folder: string) {
  const [at, root] = [slashes(path), slashes(folder)];
  if (at.split("/").includes("..")) return false;
  if (!/^([A-Za-z]:|\/)/.test(at)) return true;
  // Windows does not tell capitals apart.
  const same = /^[A-Za-z]:/.test(root) ? (t: string) => t.toLowerCase() : (t: string) => t;
  return same(`${at}/`).startsWith(same(`${root}/`));
}
const last = (path: string) => slashes(path).split("/").at(-1) || path;

const SHELLS: Record<string, string> = { powershell: "PowerShell", pwsh: "PowerShell", cmd: "Windows" };
const PLAIN_SHELLS = new Set(["sh", "bash", "zsh"]);

/** The program a command starts, without its folder. */
function program(command: string) {
  const first = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(command);
  const path = first?.[1] ?? first?.[2] ?? first?.[3] ?? "";
  return last(path).replace(/\.(exe|cmd|bat)$/i, "");
}

/** Words that take something away. Finding none of them proves nothing, so
 * this only ever adds a warning. */
const DELETES =
  /(?<![\w.-])(rm|rmdir|rd|del|erase|unlink|shred|remove-item|git\s+clean|git\s+reset\s+--hard)(?![\w.-])/i;

const count = (n: number, thing: string) => `${n === 1 ? `a ${thing}` : `${n} ${thing}s`}`;

function names(paths: string[]) {
  const shown = paths.slice(0, 2).map((p) => visible(last(p)));
  const rest = paths.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(" and ");
}

export function explain(approval: Approval, project: string): Plain {
  const { askedBy } = approval;
  const details: Approval["details"] & Checked = approval.details;
  const own = askedBy === "openform";
  const told = risks(approval).map((risk) => beginning(visible(risk), 4, 400));
  const warnings = told.map((r) => r.text);
  const cut = told.some((r) => r.cut);
  const paths = details.files?.map((f) => f.path) ?? [];
  const folder = details.folder;
  const plain: Plain = { kind: "other", sentence: "", named: undefined, why: undefined, warnings, cut };

  const title = () => {
    // The project's own folder is known, so paths are said from there.
    const short = project
      ? approval.title.replaceAll(`${project}/`, "").replaceAll(`${project}\\`, "")
      : approval.title;
    const head = beginning(visible(short), 1, TITLE_LENGTH);
    plain.cut ||= head.cut;
    return head.text;
  };
  if (own) {
    plain.sentence = `openform asks: ${title()}`;
    return plain;
  }

  if (folder && project && !within(folder, project))
    warnings.push(`It runs outside your project, in ${visible(folder)}.`);
  const outside = project ? paths.filter((p) => !within(p, project)) : [];
  if (outside.length > 0)
    warnings.push(
      `Outside your project: ${outside.slice(0, 3).map(visible).join(", ")}${outside.length > 3 ? ` and ${outside.length - 3} more` : ""}.`,
    );

  const host = details.hosts?.length ? visible(details.hosts.join(", ")) : undefined;
  if (host && !details.command) {
    Object.assign(plain, { kind: "network", sentence: `The agent asks to connect to ${host}` });
  }
  // Looked at also when the question is about an address: one command can do both.
  const deletes = !!details.command && DELETES.test(details.command);
  if (deletes) warnings.unshift("This command looks like it deletes files.");
  if (details.command) {
    const name = program(details.command);
    const shell = SHELLS[name.toLowerCase()];
    const what = shell
      ? `run a ${shell} command`
      : !name || PLAIN_SHELLS.has(name.toLowerCase())
        ? "run a command"
        : `run ${beginning(visible(name), 1, 40).text}`;
    // An agent may name an address beside any command, so the address never stands for the command.
    const reach = host ? ` and connect to ${host}` : "";
    Object.assign(plain, { kind: "command", sentence: `The agent asks to ${what}${reach}` });
    const general = "A command can change or delete your files, and can start other programs.";
    if (!warnings.includes(general)) warnings.push(general);
  } else if (!host && paths.length > 0) {
    // Codex's titles start each file with what happens to it.
    const gone = approval.title.match(/(^|, )Delete(?=[ ,]|$)/g)?.length ?? 0;
    const added = approval.title.match(/(^|, )Create /g)?.length ?? 0;
    // Where the title says what happens, the sentence says how many, so that line is not said twice.
    if (/^(Create|Edit|Replace|Move|Delete) /.test(approval.title))
      plain.warnings = warnings.filter((w) => !/^This changes .+ on this computer\.$/.test(w));
    plain.named = names(paths);
    if (gone > 0) {
      const rest = paths.length - gone;
      plain.kind = "delete";
      plain.sentence = `The agent asks to delete ${count(gone, "file")}${rest > 0 ? ` and change ${rest} more` : ""}`;
    } else {
      plain.kind = "files";
      plain.sentence = `The agent asks to ${added === paths.length ? "create" : "change"} ${count(paths.length, "file")}`;
    }
  } else if (!host) {
    plain.sentence = `The agent asks: ${title()}`;
  }

  if (deletes) plain.kind = "delete";

  // The check has read the command itself, so its words go before those above.
  if (details.summary) {
    const said = beginning(visible(details.summary), 2, TITLE_LENGTH);
    plain.cut ||= said.cut;
    plain.sentence = said.text;
    plain.why = details.why_asked && visible(details.why_asked);
    if (details.danger) plain.kind = "delete";
    // It found nothing that takes something away, so a general line about commands would not be true of this one.
    else if (details.danger === false) plain.warnings = plain.warnings.filter((w) => !w.startsWith("A command can "));
  }
  return plain;
}
