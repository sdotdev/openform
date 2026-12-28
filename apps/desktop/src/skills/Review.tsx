// Everything that is in a skill, before the user says yes to it. The text is shown as it
// is written: laid out, it would hide its comments, which an agent reads.
import type { SkillReview } from "@openform/contracts";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@openform/ui";
import { useRef } from "react";
import { visible } from "../sessions/visible";
import { changes, NOTES } from "./words";

export function Review({
  review,
  project,
  busy,
  onKeep,
  onClose,
}: {
  review: SkillReview;
  /** The open project, where it is turned on. */
  project: string | undefined;
  busy: boolean;
  /** Absent for one that is kept already. */
  onKeep?: () => void;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const { skill, notes, earlier, kept } = review;
  /** The folder of the kept one with this name, when this one is from somewhere else. */
  const elsewhere = onKeep && kept && kept.folder !== review.folder ? kept.folder : undefined;
  const others = kept?.on_in.filter((id) => id !== project).length ?? 0;
  const files = changes(skill, earlier);
  const facts = [
    ["When an agent uses it, in its own words", skill.description],
    ["Folder", review.folder],
    ["What it says it needs", skill.compatibility],
    ["Licence", skill.licence],
  ].filter(([, text]) => text);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl" initialFocus={close}>
        <DialogHeader>
          <DialogTitle>
            {!onKeep
              ? "Your skill"
              : elsewhere
                ? "Another folder’s skill, also named"
                : earlier
                  ? "A newer version of"
                  : "Look through the skill"}{" "}
            “{skill.name}”
          </DialogTitle>
          <DialogDescription>
            {onKeep
              ? "An agent follows what is written here. openform cannot tell whether it is good advice or honest, so read it first."
              : "This is what agents get. openform keeps its own copy, so a change in your folder changes nothing here."}
          </DialogDescription>
        </DialogHeader>
        {elsewhere && (
          <p className="break-words text-status-warn">
            You keep a skill named “{skill.name}” from {visible(elsewhere)}. This one is from {visible(review.folder)},
            so somebody else may have made it. A yes puts it in the place of yours.
          </p>
        )}
        {onKeep && others > 0 && (
          <p className="text-status-warn">
            The one you keep is on in {others === 1 ? "1 other project" : `${others} other projects`}. A yes changes it
            there too.
          </p>
        )}
        <dl className="grid gap-1.5">
          {facts.map(([name, text]) => (
            <div key={name}>
              <dt className="font-medium">{name}</dt>
              <dd className="break-words text-muted-foreground">{visible(text ?? "")}</dd>
            </div>
          ))}
        </dl>
        {skill.allowed_tools && (
          <p className="text-status-warn">
            It asks that these may be used without a question: {visible(skill.allowed_tools)}. openform does not do
            that. An agent asks you as before.
          </p>
        )}
        {NOTES.map(([kind, heading]) => {
          const some = notes.filter((n) => n.kind === kind);
          const more = review.more_notes.find((n) => n.kind === kind)?.count;
          return (
            some.length > 0 && (
              <section key={kind} aria-label={heading}>
                <h3 className="font-medium">{heading}</h3>
                <ul className="text-muted-foreground">
                  {some.map((n) => (
                    <li key={`${n.path} ${n.line} ${n.text}`} className="break-words">
                      {visible(n.text)}
                      {n.kind !== "program" && n.kind !== "unusual" && ` (${n.path}, line ${n.line})`}
                    </li>
                  ))}
                </ul>
                {more && <p className="text-muted-foreground">And {more} more, in the files below.</p>}
              </section>
            )
          );
        })}
        {skill.left_out.length > 0 && (
          <section aria-label="Left out">
            <h3 className="font-medium">Left out, so no agent gets it</h3>
            <ul className="text-muted-foreground">
              {skill.left_out.map((one) => (
                <li key={one.path} className="break-words">
                  {one.path} {one.why}.
                </li>
              ))}
            </ul>
          </section>
        )}
        {files.map((file, i) => (
          <details key={file.path} open={i === 0 || file.is !== undefined}>
            <summary className="cursor-pointer font-medium">
              {file.path}
              {file.is === "new" && ", new"}
              {file.is === "changed" && ", changed"}
              {file.is === "gone" && ", not in it any more"}
            </summary>
            {file.lines.length > 0 && (
              <section
                aria-label={file.path}
                // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
                tabIndex={0}
                className="max-h-[40vh] overflow-auto rounded-lg bg-muted p-2"
              >
                <pre className="text-xs whitespace-pre-wrap">
                  {file.lines.map((line, n) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the lines never move.
                    <span key={n} className={line.isNew ? "block bg-status-info-soft" : "block"}>
                      {file.is === "changed" && (line.isNew ? "+ " : "  ")}
                      {visible(line.text) || " "}
                    </span>
                  ))}
                </pre>
              </section>
            )}
            {file.is === "changed" && file.gone.length > 0 && (
              <pre className="mt-1 overflow-auto text-xs whitespace-pre-wrap text-muted-foreground">
                {file.gone.map((line) => `- ${visible(line)}`).join("\n")}
              </pre>
            )}
          </details>
        ))}
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={close} variant="secondary" onClick={onClose}>
            {onKeep ? "Do not use it" : "Close"}
          </Button>
          {onKeep && (
            <Button disabled={busy} onClick={onKeep}>
              {elsewhere
                ? "Replace mine with this one"
                : earlier
                  ? "Use the newer version"
                  : project !== undefined
                    ? "Use it in this project"
                    : "Keep it"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
