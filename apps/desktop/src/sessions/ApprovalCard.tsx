// One question from an agent, or from openform. Deny comes first, holds the
// focus when the question appears, and is always offered.

import { Button } from "@openform/ui";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Approval } from "./store";
import { visible } from "./visible";
import { allowText, runText } from "./words";

/** How long Allow stays off after a card appears or moves, so that no press meant for another lands on it. */
export const ALLOW_AFTER_MS = 700;
/** How much of a title is shown large. The rest is inside the card. */
export const TITLE_LENGTH = 200;

/** Focus is not taken from typed text, or from a window over the app. */
const busyElsewhere = () =>
  document.activeElement?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]') != null;

const box = "max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap";

/** Text in a box that may scroll. It says so when some of it is out of sight. */
function Sent({ text }: { text: string }) {
  const pre = useRef<HTMLPreElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = pre.current;
    if (!element) return;
    const look = () => setCut(element.scrollHeight > element.clientHeight + 1);
    // A box in a closed part has no size until it is opened, so it is watched.
    const watch = new ResizeObserver(look);
    watch.observe(element);
    look();
    return () => watch.disconnect();
  }, []);
  const lines = text.split("\n").length;
  return (
    <>
      {cut && (
        <p className="text-status-warn">
          {lines > 1 ? `${lines} lines` : `${text.length} characters`}, scroll to read all of it.
        </p>
      )}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard. */}
      <pre ref={pre} tabIndex={0} className={box}>
        {text}
      </pre>
    </>
  );
}

export function ApprovalCard({
  approval,
  at,
  stopping,
  answering,
  onAnswer,
  denyRef,
}: {
  approval: Approval;
  /** Its place in the list. The oldest, at 0, takes the focus. */
  at: number;
  /** Its session is stopping, so nothing may be allowed. */
  stopping: boolean;
  /** An answer to it is on its way. */
  answering: boolean;
  onAnswer: (decision: Approval["choices"][number]) => void;
  denyRef?: Ref<HTMLButtonElement>;
}) {
  const deny = useRef<HTMLButtonElement>(null);
  useImperativeHandle(denyRef, () => deny.current as HTMLButtonElement);
  const card = useRef<HTMLElement>(null);
  const first = at === 0;
  useEffect(() => {
    if (!first || busyElsewhere()) return;
    // A long question opens at its top, so that what is asked is read before
    // it is answered. The buttons stay in view by themselves, below.
    card.current?.scrollIntoView({ block: "start" });
    deny.current?.focus({ preventScroll: true });
  }, [first]);
  // The place at which Allow has been still for long enough.
  const [settled, setSettled] = useState<number>();
  useEffect(() => {
    const timer = setTimeout(() => setSettled(at), ALLOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSettled(undefined);
    };
  }, [at]);

  const { details, forRun } = approval;
  const title = visible(approval.title);
  const facts: [string, string | undefined][] = [
    ["Folder", details.folder],
    ["Why", details.reason],
    ["Network", details.hosts?.join(", ")],
    ["Wider access", details.extra_access?.join(", ")],
    ["For this run", forRun && runText(forRun)],
  ];
  const id = `approval-${approval.id}`;
  return (
    <section ref={card} aria-labelledby={id} className="rounded-lg border-2 border-status-warn p-3">
      <h2 id={id} className="font-semibold break-words">
        {approval.askedBy === "openform" ? "openform asks" : "The agent asks"}:{" "}
        {title.length > TITLE_LENGTH ? `${title.slice(0, TITLE_LENGTH)}…` : title}
      </h2>
      {title.length > TITLE_LENGTH && (
        <div className="my-2">
          <p className="text-muted-foreground">The whole title:</p>
          <Sent text={title} />
        </div>
      )}
      {details.command && (
        <div className="my-2">
          <Sent text={visible(details.command)} />
        </div>
      )}
      <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {facts.map(
          ([name, value]) =>
            value && (
              <div key={name} className="contents">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="break-all">{visible(value)}</dd>
              </div>
            ),
        )}
      </dl>
      {details.files?.map((file) => (
        <details key={file.path} className="my-1">
          <summary className="cursor-pointer break-all">Change to {visible(file.path)}</summary>
          <Sent
            text={visible(
              file.diff ??
                (file.left_out_bytes
                  ? `The change was too long to keep (${file.left_out_bytes} bytes).`
                  : "No text given."),
            )}
          />
        </details>
      ))}
      <details className="my-1">
        <summary className="cursor-pointer text-muted-foreground">What was sent, as it came</summary>
        <Sent
          text={visible(
            `${JSON.stringify(details.raw, null, 2)}${details.raw_left_out_bytes ? `\n${details.raw_left_out_bytes} bytes more were left out.` : ""}`,
          )}
        />
      </details>
      <div className="sticky bottom-0 mt-2 flex flex-wrap gap-2 bg-background py-1">
        {/* Never off and never ignored: saying no must always work. */}
        <Button ref={deny} onClick={() => onAnswer("refuse")}>
          Deny
        </Button>
        {!stopping &&
          approval.choices.map(
            (choice) =>
              choice !== "refuse" && (
                <Button
                  key={choice}
                  variant="outline"
                  disabled={answering || settled !== at}
                  onClick={() => onAnswer(choice)}
                >
                  {allowText(choice, forRun)}
                </Button>
              ),
          )}
        {stopping && <p className="self-center text-muted-foreground">Stopping, so nothing more can be allowed.</p>}
      </div>
      {!stopping && approval.choices.includes("allow_for_session") && (
        <p className="mt-1 text-muted-foreground">
          “Allow for this session” lets the agent program do this kind of thing again without asking, until the session
          ends. The program decides what counts as the same kind.
        </p>
      )}
    </section>
  );
}
