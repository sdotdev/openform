import type {
  Action,
  ApprovalAsker,
  ApprovalDetails,
  Decision,
  RunLimits,
  ToolOutcome,
  TurnEnded,
} from "@openform/contracts";

// The names the core knows them by.
export const providers: Record<string, string> = {
  codex: "Codex",
  claude: "Claude Code",
  opencode: "OpenCode",
  gemini: "Gemini (Antigravity)",
  grok: "Grok Build",
};
export const providerName = (key: string) => providers[key] ?? key;

const allowWords: Record<Exclude<Decision, "refuse">, string> = {
  allow_once: "Allow once",
  allow_for_session: "Allow for this session",
  allow_for_run: "Allow for this run",
};

const toolWords: Record<ToolOutcome, string> = {
  completed: "Done",
  refused: "Refused",
  stopped: "Stopped",
  withdrawn: "Withdrawn",
  failed: "Failed",
};

export const toolState = (outcome: ToolOutcome | undefined, interrupted: boolean) =>
  interrupted ? "Cut off" : outcome ? toolWords[outcome] : "Running";

export function turnEndText(end: TurnEnded) {
  if (end.interrupted)
    return "Cut off: openform ended while the agent was working. The request was not sent again. Send it again if you still want it done.";
  const why = end.problem ? ` ${end.problem.message}` : "";
  if (end.outcome === "stopped") return `Stopped.${why}`;
  if (end.outcome === "model_refused") return `The model would not do this.${why}`;
  if (end.outcome === "failed") return `It did not finish.${why || " Try sending the request again."}`;
  return undefined;
}

/** What "for this run" would cover, spelled out in full. */
function covered(action: Action) {
  switch (action.action) {
    case "run_command":
      return `run ${action.commands.map((c) => `${[c.program, ...c.arguments].join(" ")} in ${c.folder}`).join("; ")}`;
    case "write_files":
      return `write files in ${action.folders.join(", ")}`;
    case "use_network":
      return `use the network for ${action.hosts.join(", ")}`;
    case "use_device":
      return `use ${action.devices.join(", ")}`;
    case "start_agents":
      return `start ${[action.program, ...action.arguments].join(" ")} for up to ${action.at_once} agents at once, each in a folder of its own that openform makes in ${action.inside}. Each of them can use ${action.pays}. This is only for starting them`;
    case "install":
      return `install ${action.programs.map((p) => JSON.stringify(p)).join(", ")}`;
  }
}

/** What the buttons say. A yes for a run's agents is for more than the one that asks. */
export const allowText = (choice: Exclude<Decision, "refuse">, run: RunLimits | undefined) => {
  if (run?.allows.action !== "start_agents") return allowWords[choice];
  if (choice === "allow_once") return "Only this one";
  return choice === "allow_for_run" ? "All agents of this run" : allowWords[choice];
};

export const runText = ({ allows, times }: RunLimits) =>
  `${covered(allows)}, ${times ? `${times} times` : "until the run ends"}`;

/** A step's line without the project's own folder, which the user knows. */
export function shortly(text: string, folder: string) {
  const own = folder.replace(/[\\/]+$/, "");
  return own ? text.replaceAll(`${own}/`, "").replaceAll(`${own}\\`, "") : text;
}

/** The first part of a text, and whether anything was left out. */
export function beginning(text: string, lines: number, letters: number) {
  const short = text.split("\n").slice(0, lines).join("\n").slice(0, letters);
  const cut = short.length < text.trimEnd().length;
  return { text: cut ? `${short}…` : short, cut };
}

/** What openform says of its own start that is no danger. It is in the details only.
 * The words are the gate's (`wanted.rs`). Whatever is not known here is shown. */
const harmless = [/^It is given its own [\w, ]+$/, /^(?:\/|\\\\|[A-Za-z]:[\\/]).* is a link to \S.*$/];

/** What can go wrong, always in sight beside the buttons. */
export function risks({ askedBy, details }: { askedBy: ApprovalAsker; details: ApprovalDetails }): string[] {
  const ended = (text: string) => (/[.!]$/.test(text) ? text : `${text}.`);
  const told = details.extra_access ?? [];
  if (askedBy === "openform") {
    const hosts = details.hosts?.length ? [`It connects to ${details.hosts.join(", ")}.`] : [];
    return [...told.filter((t) => !harmless.some((h) => h.test(t))).map(ended), ...hosts];
  }
  const files = details.files?.length ?? 0;
  const own = [
    details.hosts?.length && `What it sends to ${details.hosts.join(", ")} leaves this computer.`,
    // With an address, the question is about the network and not about the command.
    details.command &&
      !details.hosts?.length &&
      "A command can change or delete your files, and can start other programs.",
    files > 0 && `This changes ${files === 1 ? "a file" : `${files} files`} on this computer.`,
  ].filter((r) => typeof r === "string");
  const all = [...told.map(ended), ...own];
  return all.length > 0 ? all : ["openform does not know what this can do. Look at the details first."];
}

/** Whether the last words of an answer are a question to the user. */
export function asksBack(items: readonly { kind: string; text?: string }[]) {
  const last = items.at(-1);
  if (last?.kind !== "reply") return false;
  // Only the end is a question that still waits. Marks for bold and the like may close it.
  return /[?？][\s*_)"'”’`]*$/.test((last.text ?? "").slice(-200));
}
