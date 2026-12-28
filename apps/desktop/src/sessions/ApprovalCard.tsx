// One question from an agent, or from openform: what will happen, what can go
// wrong, Deny and Allow. The full command, folder and changes are one press away.
// Deny comes first, holds the focus when the question appears, and is always offered.

import { Button } from "@openform/ui";
import { Wrench } from "lucide-react";
import { type Ref, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { ApprovalShell } from "@/components/kokonutui/ai-tool-approval";
import type { Approval } from "./store";
import { visible } from "./visible";
import { allowText, beginning, risks, runText } from "./words";

/** How long Allow stays off after a card appears or moves, so that no press meant for another lands on it. */
export const ALLOW_AFTER_MS = 700;
/** How much of a title is shown large. The rest is in the details. */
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

  const [opened, setOpened] = useState(false);
  const more = useId();
  const { details, forRun } = approval;
  const own = approval.askedBy === "openform";
  const title = visible(approval.title);
  const command = details.command && visible(details.command);
  // An agent's title for a command is mostly the command itself, which is shown below it.
  const named = !own && command?.startsWith(title);
  const head = beginning(named ? "Run a command" : title, 1, TITLE_LENGTH);
  // openform's own command is the way it starts a program, and the title says which.
  const start = !own && command ? beginning(command, 3, 240) : undefined;
  const dangers = risks(approval).map((risk) => beginning(visible(risk), 4, 400));
  const cut = head.cut || start?.cut || dangers.some((d) => d.cut);
  // Where it runs and what it reaches stand in view. No answer is not a "no".
  const where: [string, string | undefined][] = [
    ["Where", details.folder ? visible(details.folder) : "Not stated"],
    ["Internet", details.hosts?.length ? visible(details.hosts.join(", ")) : own ? undefined : "Not stated"],
  ];
  const asksEveryTime = !approval.choices.some((c) => c === "allow_for_session" || c === "allow_for_run");
  const facts: [string, string | undefined][] = [
    [own ? "Why" : "Why, says the agent", details.reason],
    ["Access", details.extra_access?.join("\n")],
  ];
  const allow = (choice: Exclude<Approval["choices"][number], "refuse">) => (
    <Button
      key={choice}
      variant={choice === "allow_once" ? "inverse" : "outline"}
      disabled={answering || settled !== at}
      onClick={() => onAnswer(choice)}
    >
      {allowText(choice, forRun)}
    </Button>
  );
  const id = `approval-${approval.id}`;
  return (
    <ApprovalShell
      ref={card}
      titleId={id}
      className="py-2 text-sm ring-status-warn"
      icon={<Wrench aria-hidden className="size-4 text-status-warn" />}
      title={`${own ? "openform asks" : "The agent asks"}: ${head.text}`}
    >
      {start && <pre className="my-1 font-mono text-xs break-all whitespace-pre-wrap">{start.text}</pre>}
      {cut && (
        <p className="text-status-warn">
          Only the beginning is shown. Read all of it under Details before you allow it.
        </p>
      )}
      {own && details.reason && <p className="break-words">{visible(details.reason)}</p>}
      {dangers.map((danger) => (
        <p key={danger.text} className="break-words text-status-warn">
          {danger.text}
        </p>
      ))}
      {forRun && approval.choices.includes("allow_for_run") && (
        <p className="break-all">
          “{allowText("allow_for_run", forRun)}” means: {visible(runText(forRun))}
        </p>
      )}
      {where.some(([, value]) => value) && (
        <dl className="my-1 flex flex-wrap gap-x-5 rounded-lg border bg-muted/40 px-2.5 py-1 text-xs">
          {where.map(
            ([name, value]) =>
              value && (
                <div key={name} className="flex min-w-0 gap-2">
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
                </div>
              ),
          )}
        </dl>
      )}
      {/* Above the details, so that opening them moves no button. */}
      <div className="sticky top-0 bottom-0 flex flex-wrap items-center justify-end gap-2 bg-card py-1">
        {asksEveryTime && <span className="mr-auto text-xs text-muted-foreground">Asks every time</span>}
        {/* Never off and never ignored: saying no must always work. */}
        <Button ref={deny} variant="ghost" onClick={() => onAnswer("refuse")}>
          Deny
        </Button>
        {!stopping && approval.choices.map((c) => c !== "refuse" && c !== "allow_for_session" && allow(c))}
        <Button variant="ghost" aria-expanded={opened} aria-controls={more} onClick={() => setOpened(!opened)}>
          Details
        </Button>
        {stopping && <p className="self-center text-muted-foreground">Stopping, so nothing more can be allowed.</p>}
      </div>
      {opened && (
        <div id={more}>
          {head.cut && (
            <div className="my-2">
              <p className="text-muted-foreground">The whole title:</p>
              <Sent text={title} />
            </div>
          )}
          {command && (own || start?.cut) && (
            <div className="my-2">
              <Sent text={command} />
            </div>
          )}
          <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {facts.map(
              ([name, value]) =>
                value && (
                  <div key={name} className="contents">
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd className="whitespace-pre-line [overflow-wrap:anywhere]">{visible(value)}</dd>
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
          {(details.raw != null || details.raw_left_out_bytes) && (
            <details className="my-1">
              <summary className="cursor-pointer text-muted-foreground">What was sent, as it came</summary>
              <Sent
                text={visible(
                  `${JSON.stringify(details.raw, null, 2)}${details.raw_left_out_bytes ? `\n${details.raw_left_out_bytes} bytes more were left out.` : ""}`,
                )}
              />
            </details>
          )}
          {!stopping && approval.choices.includes("allow_for_session") && (
            <div className="my-2 flex flex-wrap items-center gap-2 text-muted-foreground">
              {allow("allow_for_session")}
              <p className="flex-1 basis-60">
                This lets the agent program do this kind of thing again without asking, until the session ends. The
                program decides what counts as the same kind.
              </p>
            </div>
          )}
        </div>
      )}
    </ApprovalShell>
  );
}
