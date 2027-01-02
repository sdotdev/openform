// One question from an agent, or from openform: one sentence on what would
// happen, what can go wrong, Deny and Allow. The command, folder and changes are
// one press away, and open above the buttons, so that no button moves.
// Deny comes first, holds the focus when the question appears, and is always offered.

import { Button } from "@openform/ui";
import { FilePen, Globe, SquareTerminal, Trash as Trash2, Wrench } from "@openform/ui/icons";
import { type Ref, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { ApprovalShell } from "@/components/kokonutui/ai-tool-approval";
import { focused } from "../focused";
import { explain } from "./explain";
import type { Approval } from "./store";
import { visible } from "./visible";
import { allowText, runText } from "./words";

/** How long Allow stays off after a card appears or moves, so that no press meant for another lands on it. */
export const ALLOW_AFTER_MS = 700;
const icons = { command: SquareTerminal, delete: Trash2, files: FilePen, network: Globe, other: Wrench };

/** Focus is not taken from typed text, or from a window over the app. */
const busyElsewhere = () =>
  focused()?.closest(
    'input, textarea, select, [role="combobox"], [role="listbox"], [contenteditable="true"], [role="dialog"]',
  ) != null;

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
  folder = "",
  stopping,
  answering,
  onAnswer,
  denyRef,
}: {
  approval: Approval;
  /** Its place in the list. The oldest, at 0, takes the focus. */
  at: number;
  /** The project's folder, when the question is asked in one. */
  folder?: string;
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
  const plain = explain(approval, folder);
  const Icon = icons[plain.kind];
  const title = visible(approval.title);
  const command = details.command && visible(details.command);
  const asked: [string, string | undefined][] = [
    // No answer is not a "no".
    ["Where", details.folder ? visible(details.folder) : "Not stated"],
    ["Internet", details.hosts?.length ? visible(details.hosts.join(", ")) : own ? undefined : "Not stated"],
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
      data-approval={approval.id}
      className="shrink-0 py-2 text-sm ring-status-warn"
      icon={<Icon aria-hidden className="size-4 text-status-warn" />}
      title={plain.sentence}
    >
      {plain.why && <p className="break-words">{plain.why}</p>}
      {plain.named && <p className="text-muted-foreground [overflow-wrap:anywhere]">{plain.named}</p>}
      {plain.cut && <p className="text-status-warn">Only the beginning is shown. Read all of it under Details.</p>}
      {own && details.reason && <p className="break-words">{visible(details.reason)}</p>}
      {plain.warnings.map((warning) => (
        <p key={warning} className="break-words text-status-warn">
          {warning}
        </p>
      ))}
      {forRun && approval.choices.includes("allow_for_run") && (
        <p className="break-words">
          “{allowText("allow_for_run", forRun)}” means: {visible(runText(forRun))}
        </p>
      )}
      {opened && (
        <div id={more}>
          <div className="my-2">
            <Sent text={command ?? title} />
          </div>
          <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {asked.map(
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
                The agent program then does this kind of thing without asking, until this chat ends. The program decides
                what counts as the same kind.
              </p>
            </div>
          )}
        </div>
      )}
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 bg-card pt-1">
        <Button
          variant="ghost"
          className="mr-auto"
          aria-expanded={opened}
          aria-controls={more}
          onClick={() => setOpened(!opened)}
        >
          Details
        </Button>
        {stopping && <p className="self-center text-muted-foreground">Stopping, so nothing more can be allowed.</p>}
        {/* Never off and never ignored: saying no must always work. */}
        <Button ref={deny} variant="ghost" onClick={() => onAnswer("refuse")}>
          Deny
        </Button>
        {!stopping && approval.choices.map((c) => c !== "refuse" && c !== "allow_for_session" && allow(c))}
      </div>
    </ApprovalShell>
  );
}
