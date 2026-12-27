// Changes in the files that openform did not take over. The user can still use each of
// them, or throw it away.
import type { Command, CommandError, CurrentRecord, SetAside } from "@openform/contracts";
import { isKnown } from "@openform/contracts";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@openform/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OnBatch } from "../crew";
import { Problem } from "../Problem";
import type { Session, SessionState } from "../session";
import { agentsWere, differences, isSame, mayDecide, nameOf, whyText } from "./words";

const SHOWN = 6;
const LONG = 400;

type Known = { items: SetAside[]; now: CurrentRecord[] };

/** Tells of them as soon as the history does, and not only with the next reply. */
export function useSetAside(session: Session, project: string | undefined, onBatch: OnBatch) {
  useEffect(
    () =>
      onBatch((batch) => {
        if (batch.stream.stream !== "project" || batch.stream.project_id !== project) return;
        for (const event of batch.events) {
          if (!isKnown(event) || event.kind !== "changes.set_aside") continue;
          const { items, not_kept } = event.payload;
          session.tell({ notice: "set_aside", count: items.length, not_kept });
        }
      }),
    [session, project, onBatch],
  );
}

function Words({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  if (text.length <= LONG || all) return <span className="whitespace-pre-wrap break-words">{text}</span>;
  return (
    <>
      <span className="whitespace-pre-wrap break-words">{text.slice(0, LONG)}… </span>
      <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setAll(true)}>
        Show all of it
      </Button>
    </>
  );
}

function Item({
  item,
  now,
  names,
  off,
  onUse,
  onDrop,
}: {
  item: SetAside;
  now: CurrentRecord | undefined;
  names: string[];
  off: boolean;
  onUse: () => void;
  onDrop: () => void;
}) {
  const [all, setAll] = useState(false);
  const name = nameOf(item.target, [now?.record, item.written]);
  const different = item.written ? differences(now?.record, item.written) : [];
  const shown = all ? different : different.slice(0, SHOWN);
  return (
    <li className="grid gap-2 py-3">
      <h3 className="font-medium">{name}</h3>
      <p>
        Changed in the files {agentsWere(names)}. {whyText[item.why]}
      </p>
      {!item.written ? (
        <p>In the files it was removed.</p>
      ) : !different.length ? (
        <p>The project says the same by now.</p>
      ) : (
        <dl className="grid gap-1.5">
          {shown.map((d) => (
            <div key={d.field}>
              {d.field && <dt className="text-muted-foreground">{d.field}</dt>}
              <dd>
                <span className="text-muted-foreground">Now: </span>
                <Words text={d.now} />
              </dd>
              <dd>
                <span className="text-muted-foreground">In the files: </span>
                <Words text={d.written} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {different.length > shown.length && (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setAll(true)}>
          Show {different.length - shown.length} more
        </Button>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={off} aria-label={`Use it: ${name}`} onClick={onUse}>
          Use it
        </Button>
        <Button size="sm" variant="outline" disabled={off} aria-label={`Throw it away: ${name}`} onClick={onDrop}>
          Throw it away
        </Button>
      </div>
    </li>
  );
}

/** The button in the notice, and what it opens. `namesOf` gives the agents of some sessions. */
export function Aside({
  session,
  state,
  namesOf,
}: {
  session: Session;
  state: SessionState;
  namesOf: (sessions: string[]) => string[];
}) {
  const [open, setOpen] = useState(false);
  const [known, setKnown] = useState<Known>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  const [said, setSaid] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const project_id = state.opened?.project.manifest.id;

  const load = useCallback(async () => {
    if (!project_id) return;
    const listed = await session.ask({ command: "list_set_aside", args: { project_id } });
    if (listed.result === "failed") return setProblem(listed.error);
    if (listed.answer.answer !== "set_aside") return;
    const items = listed.answer.value;
    const targets = items.map((i) => i.target).filter((t, at, all) => all.findIndex((x) => isSame(x, t)) === at);
    const read = await session.ask({ command: "read_records", args: { project_id, targets } });
    if (read.result === "failed") return setProblem(read.error);
    if (read.answer.answer === "records") setKnown({ items, now: read.answer.value.records });
  }, [session, project_id]);

  const decide = async (command: Command, done: string) => {
    setBusy(true);
    setProblem(undefined);
    setSaid("");
    const reply = await session.ask(command);
    // After a conflict the list shows what is there now.
    if (reply.result === "failed") setProblem(reply.error);
    else {
      setSaid(done);
      if (command.command === "take_set_aside") await session.reload();
    }
    await load();
    setBusy(false);
    // The button that had the focus may be gone with its item.
    title.current?.focus();
  };

  if (!project_id) return null;
  const items = known?.items ?? [];
  const nowOf = (item: SetAside) => known?.now.find((n) => isSame(refOf(n), item.target));
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setProblem(undefined);
          setSaid("");
          setOpen(true);
          void load();
        }}
      >
        Look at them
      </Button>
      <Dialog
        open={open}
        onOpenChange={(open) => {
          setOpen(open);
          if (!open && known && !items.length) session.forget("set_aside");
        }}
      >
        <DialogContent className="sm:max-w-xl" initialFocus={title}>
          <DialogHeader>
            <DialogTitle ref={title} tabIndex={-1}>
              Changes that were not taken over
            </DialogTitle>
            <DialogDescription>
              These files changed while an agent was working in this project, so openform cannot know whether you or the
              agent changed them. Using one makes it your own change.
            </DialogDescription>
          </DialogHeader>
          <p role="status" className="empty:hidden">
            {said}
          </p>
          <Problem error={problem} />
          {known &&
            (items.length ? (
              <ul className="divide-y border-t">
                {items.map((item) => (
                  <Item
                    key={item.id}
                    item={item}
                    now={nowOf(item)}
                    names={namesOf(item.during)}
                    off={busy || !mayDecide(state.opened)}
                    onUse={() => {
                      const based_on = nowOf(item)?.revision;
                      const args = { project_id, set_aside_id: item.id, ...(based_on && { based_on }) };
                      void decide({ command: "take_set_aside", args }, "It is in the project now, as your own change.");
                    }}
                    onDrop={() => {
                      const args = { project_id, set_aside_id: item.id };
                      void decide({ command: "drop_set_aside", args }, "It is thrown away.");
                    }}
                  />
                ))}
              </ul>
            ) : (
              <p>Nothing is left to decide.</p>
            ))}
        </DialogContent>
      </Dialog>
    </>
  );
}

function refOf({ record }: CurrentRecord): SetAside["target"] {
  const { value } = record;
  const kind = record.record;
  return (
    typeof value === "object" && "id" in value ? { record: kind, id: value.id } : { record: kind }
  ) as SetAside["target"];
}
