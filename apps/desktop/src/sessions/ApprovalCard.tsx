// One question from an agent, or from openform. Deny comes first, holds the
// focus when the question appears, and is always offered.

import { Button } from "@openform/ui";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import type { Approval } from "./store";
import { allowWords, runText } from "./words";

/** Focus is not taken from typed text, or from a window over the app. */
const busyElsewhere = () =>
  document.activeElement?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') != null;

export function ApprovalCard({
  approval,
  first,
  stopping,
  busy,
  onAnswer,
  denyRef,
}: {
  approval: Approval;
  /** The oldest question, which takes the focus. */
  first: boolean;
  /** Its session is stopping, so nothing may be allowed. */
  stopping: boolean;
  busy: boolean;
  onAnswer: (decision: Approval["choices"][number]) => void;
  denyRef?: Ref<HTMLButtonElement>;
}) {
  const deny = useRef<HTMLButtonElement>(null);
  useImperativeHandle(denyRef, () => deny.current as HTMLButtonElement);
  useEffect(() => {
    if (first && !busyElsewhere()) deny.current?.focus();
  }, [first]);
  const { details, forRun } = approval;
  const facts: [string, string | undefined][] = [
    ["Folder", details.folder],
    ["Why", details.reason],
    ["Network", details.hosts?.join(", ")],
    ["Wider access", details.extra_access?.join(", ")],
    ["For this run", forRun && runText(forRun)],
  ];
  const id = `approval-${approval.id}`;
  return (
    <section aria-labelledby={id} className="rounded-lg border-2 border-status-warn p-3">
      <h2 id={id} className="font-semibold">
        {approval.askedBy === "openform" ? "openform asks" : "The agent asks"}: {approval.title}
      </h2>
      {details.command && (
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
          tabIndex={0}
          className="my-2 max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
        >
          {details.command}
        </pre>
      )}
      <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {facts.map(
          ([name, value]) =>
            value && (
              <div key={name} className="contents">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="break-all">{value}</dd>
              </div>
            ),
        )}
      </dl>
      {details.files?.map((file) => (
        <details key={file.path} className="my-1">
          <summary className="cursor-pointer break-all">Change to {file.path}</summary>
          <pre
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
            tabIndex={0}
            className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
          >
            {file.diff ??
              (file.left_out_bytes
                ? `The change was too long to keep (${file.left_out_bytes} bytes).`
                : "No text given.")}
          </pre>
        </details>
      ))}
      <details className="my-1">
        <summary className="cursor-pointer text-muted-foreground">What was sent, as it came</summary>
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
          tabIndex={0}
          className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
        >
          {JSON.stringify(details.raw, null, 2)}
          {details.raw_left_out_bytes ? `\n${details.raw_left_out_bytes} bytes more were left out.` : ""}
        </pre>
      </details>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button ref={deny} onClick={() => !busy && onAnswer("refuse")}>
          Deny
        </Button>
        {!stopping &&
          approval.choices.map(
            (choice) =>
              choice !== "refuse" && (
                <Button key={choice} variant="outline" disabled={busy} onClick={() => onAnswer(choice)}>
                  {allowWords[choice]}
                </Button>
              ),
          )}
        {stopping && <p className="self-center text-muted-foreground">Stopping, so nothing more can be allowed.</p>}
      </div>
    </section>
  );
}
