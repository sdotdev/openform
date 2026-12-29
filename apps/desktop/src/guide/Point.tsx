// The key that hands one thing to the AI, and what is different about it since.
import type { Project } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useContext, useSyncExternalStore } from "react";
import { useProject } from "../context";
import { SessionsContext } from "../sessions/context";
import { PutInChat } from "../sessions/PutInChat";
import type { SessionStore } from "../sessions/store";
import { type Before, before, pointedText, type Subject, since, subjectName } from "./pointed";

/** What was asked about in each open project, kept while it is open. */
const all = new WeakMap<SessionStore, { list: Before[]; listeners: Set<() => void> }>();
const NONE: Before[] = [];

function askedOf(store: SessionStore) {
  let found = all.get(store);
  if (!found) {
    found = { list: NONE, listeners: new Set() };
    all.set(store, found);
  }
  return found;
}

function set(store: SessionStore, list: Before[]) {
  const asked = askedOf(store);
  asked.list = list;
  for (const listener of asked.listeners) listener();
}

const same = (a: Subject, b: Subject) => a.record === b.record && a.id === b.id;

export function AskAbout({ subject, icon }: { subject: Subject; icon?: boolean }) {
  const store = useContext(SessionsContext);
  const { opened, session } = useProject();
  if (!store || opened.access.mode !== "read_write") return null;
  const now = (): Project => session.getState().opened?.project ?? opened.project;
  return (
    <PutInChat
      quiet
      label={(agent) => `Ask ${agent} to change it`}
      about={subjectName(opened.project, subject)}
      icon={icon}
      look={icon ? { size: "icon-sm", className: "shrink-0 text-muted-foreground" } : { size: "sm" }}
      text={() => {
        const project = now();
        const was = before(project, subject);
        // Asked once more, it is compared with what it is at that moment.
        if (was) set(store, [...askedOf(store).list.filter((b) => !same(b.subject, subject)), was]);
        return pointedText(project, subject) ?? "";
      }}
    />
  );
}

const nothing = () => () => {};

/** What changed in the things of this kind that the user asked about. Nothing while nothing did. */
export function SinceAsked({
  record,
  id,
  gone = false,
}: {
  record: Subject["record"];
  /** Of this one only. */
  id?: string;
  /** Only those that are no longer there, for a list that shows the others itself. */
  gone?: boolean;
}) {
  const store = useContext(SessionsContext);
  const { opened } = useProject();
  const asked = store && askedOf(store);
  const list = useSyncExternalStore(
    asked
      ? (listener) => {
          asked.listeners.add(listener);
          return () => void asked.listeners.delete(listener);
        }
      : nothing,
    () => asked?.list ?? NONE,
  );
  const changed = list.flatMap((was) => {
    if (was.subject.record !== record || (id !== undefined && was.subject.id !== id)) return [];
    const now = since(opened.project, was);
    return now === "gone" || (now.length && !gone) ? [{ was, now }] : [];
  });
  if (!store) return null;
  return (
    <div role="status" className="grid gap-2 empty:hidden">
      {changed.map(({ was, now }) => (
        <section
          key={was.subject.id}
          aria-label={`Changed since you asked: ${was.name}`}
          className="grid justify-items-start gap-1 rounded-lg border p-3"
        >
          <p className="font-medium break-words">
            {now === "gone" ? "Gone since you asked: " : "Changed since you asked: "}
            {was.name}
          </p>
          {now !== "gone" && (
            <ul className="list-disc pl-5">
              {now.map(({ what, before, after }) => (
                <li key={what} className="break-words">
                  {what}: <span className="text-muted-foreground">{before}</span>, now {after}
                </li>
              ))}
            </ul>
          )}
          <Button
            size="sm"
            variant="outline"
            aria-label={`I have seen it: ${was.name}`}
            onClick={() =>
              set(
                store,
                askedOf(store).list.filter((b) => b !== was),
              )
            }
          >
            I have seen it
          </Button>
        </section>
      ))}
    </div>
  );
}
