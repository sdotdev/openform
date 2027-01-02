// The part of the settings that keeps the open project in Git as well. What is done,
// and when, is the core's to decide (decision 0039).

import type { Command, CommandError, GitNow } from "@openform/contracts";
import { Button, Input, Label, Status } from "@openform/ui";
import { useCallback, useEffect, useState } from "react";
import { Remembered } from "@/components/openform/remembered";
import { InGitSkeleton } from "@/components/openform/skeletons";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { newestText, savedText, shown } from "./words";

const strange: CommandError = {
  code: "internal",
  message: "openform gave an answer that this screen does not understand.",
  next_step: "Restart openform. Saved work is safe.",
};

const notSaved: CommandError = {
  code: "invalid",
  message: "The brief has text that could not be saved, so no commit was made.",
  next_step: "Close the settings and see what the brief says. Then try again.",
};

export default function InGit({
  ask,
  project_id,
  save,
}: {
  ask: Ask;
  project_id: string;
  /** Puts typed text on the disk, so that it is in the commit too. Says if all of it is. */
  save: () => Promise<boolean>;
}) {
  const [now, setNow] = useState<GitNow>();
  const [error, setError] = useState<CommandError>();
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState("");
  const [name, setName] = useState("openform");
  const [message, setMessage] = useState("");

  const run = useCallback(
    async (command: Command, busy = "") => {
      setBusy(busy);
      setError(undefined);
      setSaid("");
      const reply = await ask(command);
      setBusy("");
      if (reply.result === "failed") setError(reply.error);
      else if (reply.answer.answer !== "git") setError(strange);
      else {
        setNow(reply.answer.value);
        return reply.answer.value;
      }
    },
    [ask],
  );
  const read = useCallback(() => run({ command: "read_git", args: { project_id } }), [run, project_id]);
  useEffect(() => void read(), [read]);

  const keep = (on: boolean, name?: string) =>
    run(
      { command: "keep_in_git", args: { project_id, on, ...(name && { name }) } },
      on ? "Making the first commit…" : "Stopping…",
    );
  const isSaved = async () => {
    const done = await save();
    if (!done) {
      setSaid("");
      setError(notSaved);
    }
    return done;
  };
  const saveState = async () => {
    const before = now;
    if (!(await isSaved())) return;
    // Another branch can be chosen by now, and this one is what the user saw.
    const branch = now?.kept.how === "when_asked" ? { branch: now.kept.branch } : {};
    const after = await run({ command: "save_state", args: { project_id, message, ...branch } }, "Saving…");
    if (!after) return;
    setSaid(savedText(before, after));
    setMessage("");
  };

  const kept = now?.kept;
  const mayPress = kept?.how === "by_openform" || kept?.how === "when_asked";
  // The whole of it as it was last, until Git has been asked how things stand.
  if (!now && !error) return <Remembered name={`app:git.${project_id}`} or={<InGitSkeleton />} />;
  return (
    <section aria-labelledby="in-git">
      <h2 id="in-git" className="font-semibold text-base">
        This project’s history in Git
      </h2>
      <p className="mt-1 mb-5 text-muted-foreground">For the open project only, not for openform as a whole.</p>
      <div className="grid gap-2 rounded-2xl bg-card p-5">
        {kept?.how === "no" && (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void isSaved().then((yes) => (yes ? keep(true, name.trim()) : undefined));
            }}
          >
            <p>
              Other programs can then show each state of this project and go back to it. openform makes a .git folder in
              the project, on this computer, and sends nothing anywhere.
            </p>
            <Label htmlFor="git-name">Name on the commits</Label>
            <Input
              id="git-name"
              value={name}
              maxLength={200}
              aria-describedby="git-name-about"
              onChange={(e) => setName(e.target.value)}
            />
            <p id="git-name-about" className="text-muted-foreground">
              Everyone who gets a copy of the history can read it.
            </p>
            <div>
              <Button type="submit" disabled={!!busy}>
                Keep the history in Git
              </Button>
            </div>
          </form>
        )}
        {kept?.how === "by_openform" && (
          <>
            <div className="flex items-center gap-2">
              <Status tone={kept.on ? "ok" : "idle"}>{kept.on ? "On" : "Stopped"}</Status>
              <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void keep(!kept.on)}>
                {kept.on ? "Stop" : "Start again"}
              </Button>
            </div>
            <p>
              {kept.on
                ? "openform adds a commit when you open or close the project, before and after an agent works, and ten quiet minutes after a change."
                : "openform adds no commits by itself. What is there stays."}
            </p>
          </>
        )}
        {kept?.how === "when_asked" && (
          <p>
            This project is in a Git repository that openform did not make
            {kept.above && (
              <>
                . It is the one in <strong className="break-all">{shown(kept.above, 1000)}</strong>, above the project,
                and whoever has that one can read what is added
              </>
            )}
            . openform adds a commit there only when you save a state, to the branch{" "}
            <strong className="break-all">{shown(kept.branch)}</strong>.
          </p>
        )}
        {kept?.how === "cannot" && (
          <p className="text-status-warn">
            {kept.trouble.message} {kept.trouble.next_step}
          </p>
        )}
        {mayPress && (
          <>
            <p>{newestText(now?.newest)}</p>
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void saveState();
              }}
            >
              <Label htmlFor="git-message">What is this state?</Label>
              <div className="flex gap-2">
                <Input
                  id="git-message"
                  value={message}
                  maxLength={1000}
                  placeholder="The first one that holds a cup"
                  onChange={(e) => setMessage(e.target.value)}
                />
                <Button type="submit" variant="outline" disabled={!!busy || !message.trim()}>
                  Save this state
                </Button>
              </div>
            </form>
          </>
        )}
        {now?.trouble && kept?.how !== "cannot" && !error && (
          <p className="text-status-warn">
            The last commit was not made. {now.trouble.message} {now.trouble.next_step}
          </p>
        )}
        {!!now?.left_out.length && (
          <details>
            <summary>
              {now.left_out.length === 1 ? "One file or folder was" : `${now.left_out.length} files or folders were`}{" "}
              left out
            </summary>
            <ul className="list-disc pl-5">
              {now.left_out.map((one) => (
                <li key={one.path} className="break-words">
                  {shown(one.path, 1000)}: {one.why}
                </li>
              ))}
            </ul>
          </details>
        )}
        {(kept?.how === "no" || mayPress) && (
          <p>
            Files that look like a password or a key stay out. A built program can hold the Wi-Fi password of its
            sketch, and it goes into the history.
          </p>
        )}
        <Problem error={error} />
        {(error || kept?.how === "cannot") && (
          <div>
            <Button variant="outline" size="sm" onClick={() => void read()}>
              Look again
            </Button>
          </div>
        )}
        <p role="status" className="empty:hidden">
          {busy || said}
        </p>
      </div>
    </section>
  );
}
