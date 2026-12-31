// What stands behind a requirement: the tasks that are for it, with what checks
// each one, and the pages it came from with the day they were looked at.
import type { CommandError, Requirement, RequirementSource, Task } from "@openform/contracts";
import { Button, Input, Label } from "@openform/ui";
import { ExternalLink as ExternalLinkIcon, Link as LinkIcon, X as XIcon } from "@openform/ui/icons";
import { useContext, useState } from "react";
import { useProject } from "../../context";
import { Problem } from "../../Problem";
import { openSource } from "../../transport";
import { taskStateText } from "../../words";
import { ViewsContext } from "../shell/views";

const today = () => new Date().toLocaleDateString("sv-SE");

const checker = { command: "a command", reviewer: "a reviewer", user: "you" } as const;

/** The address as it is opened, or nothing when it is not a whole https address. */
export function httpsAddress(typed: string): string | undefined {
  try {
    const url = new URL(typed.trim());
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The site an address is on. A file written by hand can hold one that is no address at all. */
function site(url: string) {
  return httpsAddress(url) ? new URL(url).host : url;
}

export function Backing({ requirement }: { requirement: Requirement }) {
  const { session, opened } = useProject();
  const readOnly = opened.access.mode === "read_only";
  const views = useContext(ViewsContext);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  const [said, setSaid] = useState("");
  const tasks = opened.project.tasks.filter((t) => t.requirements.includes(requirement.id));
  const sources = requirement.sources ?? [];

  const write = async (next: (now: RequirementSource[]) => RequirementSource[]) => {
    // Read again: a source may have been added since this was drawn.
    const now = session.getState().opened?.project.requirements.find((r) => r.id === requirement.id);
    if (!now) return false;
    const failed = await session.write([
      { record: "requirement", value: { ...now, sources: next(now.sources ?? []) } },
    ]);
    setProblem(failed);
    return !failed;
  };

  return (
    <span className="block text-xs text-muted-foreground">
      {tasks.map((task) => (
        <TaskLine key={task.id} task={task} onShow={views ? () => views.show("agents") : undefined} />
      ))}
      {sources.map((s) => (
        <span key={s.url} className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 break-all select-text" title={s.url}>
            {s.title}, {site(s.url)}, seen {s.seen}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Open the source ${s.title}`}
            onClick={() => {
              setSaid("");
              openSource(opened.project.manifest.id, requirement.id, s.url).catch((why) => setSaid(String(why)));
            }}
          >
            <ExternalLinkIcon aria-hidden />
          </Button>
          {!readOnly && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Take out the source ${s.title}`}
              onClick={() => void write((now) => now.filter((one) => one.url !== s.url))}
            >
              <XIcon aria-hidden />
            </Button>
          )}
        </span>
      ))}
      <span role="status">{said}</span>
      <Problem error={problem} />
      {adding ? (
        <AddSource
          have={sources}
          onAdd={async (source) => {
            if (await write((now) => [...now.filter((one) => one.url !== source.url), source])) setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        !readOnly && (
          <Button variant="ghost" size="xs" onClick={() => setAdding(true)}>
            <LinkIcon aria-hidden />
            Add source
          </Button>
        )
      )}
    </span>
  );
}

function TaskLine({ task, onShow }: { task: Task; onShow: (() => void) | undefined }) {
  const checks = task.done_when.map((c) => `${c.text} (checked by ${checker[c.checked_by.by]})`);
  return (
    <span className="block">
      <Button variant="link" size="xs" className="h-auto px-0 whitespace-normal" onClick={onShow} disabled={!onShow}>
        Task: {task.title}
      </Button>{" "}
      {taskStateText[task.state]}
      {checks.map((check) => (
        <span key={check} className="block pl-3">
          Test: {check}
        </span>
      ))}
    </span>
  );
}

function AddSource({
  have,
  onAdd,
  onCancel,
}: {
  have: RequirementSource[];
  onAdd: (source: RequirementSource) => Promise<void>;
  onCancel: () => void;
}) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [wrong, setWrong] = useState("");
  return (
    <form
      aria-label="Add a source"
      className="flex flex-wrap items-end gap-2 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        const address = httpsAddress(url);
        if (!address) return setWrong("The link is not a web address. It starts with https://");
        const name = title.trim() || have.find((s) => s.url === address)?.title || new URL(address).host;
        void onAdd({ url: address, title: name, seen: today() });
      }}
    >
      <span className="grid min-w-40 flex-1 gap-1">
        <Label htmlFor="source-url">Link</Label>
        <Input id="source-url" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" required />
      </span>
      <span className="grid min-w-32 flex-1 gap-1">
        <Label htmlFor="source-title">What it is (optional)</Label>
        <Input id="source-title" value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
      </span>
      <Button type="submit" size="sm">
        Add
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        Cancel
      </Button>
      <span role="alert" className="w-full">
        {wrong}
      </span>
    </form>
  );
}
