// "Your skills" in the settings: the user's own ways of working, for every connected AI
// (decision 0045). Nothing counts before the user looked through it.

import type { Command, CommandError, SkillReview, Skills } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useCallback, useEffect, useState } from "react";
import { Remembered } from "@/components/openform/remembered";
import { SettingsRowsSkeleton } from "@/components/openform/skeletons";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { visible } from "../sessions/visible";
import type { PickFolder } from "../Welcome";
import { Review } from "./Review";

const strange: CommandError = {
  code: "internal",
  message: "openform gave an answer that this screen does not understand.",
  next_step: "Restart openform. Saved work is safe.",
};

export default function YourSkills({
  ask,
  project,
  pickFolder,
}: {
  ask: Ask;
  /** The id of the open project. Nothing of this is kept in it. */
  project: string | undefined;
  pickFolder: PickFolder;
}) {
  const [skills, setSkills] = useState<Skills>();
  const [review, setReview] = useState<{ of: SkillReview; isKept: boolean }>();
  const [problem, setProblem] = useState<CommandError>();
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const inProject = project !== undefined && { project_id: project };

  const send = useCallback(
    async (command: Command) => {
      setBusy(true);
      setProblem(undefined);
      try {
        const reply = await ask(command);
        if (reply.result === "failed") setProblem(reply.error);
        else if (reply.answer.answer === "skills") setSkills(reply.answer.value);
        else if (reply.answer.answer === "skill") {
          setReview({ of: reply.answer.value, isKept: command.command === "read_skill" });
        } else setProblem(strange);
        return reply.result === "done";
      } catch {
        setProblem(strange);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [ask],
  );
  useEffect(() => {
    void send({ command: "read_skills", args: project === undefined ? {} : { project_id: project } });
  }, [send, project]);

  const look = (folder: string) => {
    setSaid("");
    return send({ command: "look_at_skill", args: { folder } });
  };
  const choose = async () => {
    setProblem(undefined);
    try {
      const folder = await pickFolder();
      if (folder) await look(folder);
    } catch {
      setProblem({
        code: "internal",
        message: "The folder chooser did not open.",
        next_step: "Put the skill into .agents/skills in your own folder. Then it is listed here.",
      });
    }
  };
  const keep = async (of: SkillReview) => {
    const { folder, sha256, skill } = of;
    const done = await send({ command: "keep_skill", args: { folder, sha256, ...inProject } });
    setReview(undefined);
    if (done) {
      setSaid(
        inProject
          ? `“${skill.name}” is on in this project. Every agent that starts from now on knows it. A chat that is open already does not.`
          : `openform keeps “${skill.name}”. Open a project and turn it on here.`,
      );
    }
  };
  const button = (words: string, name: string, act: () => unknown) => (
    <Button size="sm" variant="secondary" disabled={busy} aria-label={`${words}: ${name}`} onClick={() => void act()}>
      {words}
    </Button>
  );

  if (!skills && !problem) return <Remembered name="app:skills" or={<SettingsRowsSkeleton rows={3} />} />;
  return (
    <section aria-label="Your skills" className="grid gap-4">
      {skills && skills.kept.length > 0 && (
        <ul className="divide-y divide-border rounded-2xl bg-card px-5" aria-label="Kept skills">
          {skills.kept.map((one) => (
            <li key={one.name} className="grid gap-1 py-4">
              <span className="font-semibold">{one.name}</span>
              <span className="line-clamp-2 break-words text-muted-foreground">{visible(one.description)}</span>
              <span className="flex flex-wrap items-center gap-2">
                {project !== undefined && (
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={one.on}
                      disabled={busy}
                      onChange={(e) => {
                        setSaid("");
                        const args = { project_id: project, name: one.name, on: e.target.checked };
                        void send({ command: "choose_skill", args });
                      }}
                    />
                    On in this project
                  </label>
                )}
                {button("Read", one.name, () => send({ command: "read_skill", args: { name: one.name } }))}
                {button("Look for a newer version", one.name, async () => {
                  setSaid("");
                  const reply = await ask({ command: "look_at_skill", args: { folder: one.folder } }).catch(
                    () => undefined,
                  );
                  if (!reply) return setProblem(strange);
                  if (reply.result === "failed") return setProblem(reply.error);
                  if (reply.answer.answer !== "skill") return setProblem(strange);
                  if (reply.answer.value.sha256 === one.sha256) setSaid(`“${one.name}” is the same in its folder.`);
                  else setReview({ of: reply.answer.value, isKept: false });
                })}
                {button("Remove", one.name, async () => {
                  if (await send({ command: "remove_skill", args: { name: one.name, ...inProject } }))
                    setSaid(`Removed “${one.name}” from every project. Your own folder is as it was.`);
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {skills && skills.found.length > 0 && (
        <div>
          <p id="found-skills">Found and not used, until you look through one and say yes:</p>
          <ul className="mt-2 divide-y divide-border rounded-2xl bg-card px-5" aria-labelledby="found-skills">
            {skills.found.map((one) => (
              <li key={one.folder} className="flex flex-wrap items-center justify-between gap-2 py-4">
                <span>
                  {one.name}
                  <br />
                  <span className="text-muted-foreground">
                    {one.in_project
                      ? "It came with this project, so somebody else may have made it."
                      : "In your own folder, where other AI programs keep theirs."}
                  </span>
                </span>
                {button("Look through it", one.name, () => look(one.folder))}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void choose()}>
        Add a skill from a folder…
      </Button>
      <p role="status" className="empty:hidden">
        {said}
      </p>
      <Problem error={problem} />
      {review && (
        <Review
          review={review.of}
          project={project}
          busy={busy}
          {...(!review.isKept && { onKeep: () => void keep(review.of) })}
          onClose={() => setReview(undefined)}
        />
      )}
    </section>
  );
}
