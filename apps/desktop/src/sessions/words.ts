import type { Action, Decision, RunLimits, ToolOutcome, TurnEnded } from "@openform/contracts";

// The names the core knows them by.
export const providers: Record<string, string> = {
  codex: "Codex",
  claude: "Claude Code",
  opencode: "OpenCode",
  gemini: "Gemini (Antigravity)",
  grok: "Grok Build",
};
export const providerName = (key: string) => providers[key] ?? key;
/** The others need a choice between a plan and a key, which no screen asks for yet. */
export const startable = ["opencode"];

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
