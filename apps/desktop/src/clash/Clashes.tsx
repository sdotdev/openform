// What hit what in a run, and the changes that would keep the two apart.
import type { InstanceId, Project } from "@openform/contracts";
import { type Clash, clashes, type Frame } from "@openform/twin";
import { Button } from "@openform/ui";
import { Wrench as WrenchIcon } from "@openform/ui/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { StartYourself } from "../learn/Yourself";
import { PutInChat } from "../sessions/PutInChat";
import { Issue } from "../twin/Issue";
import type { TwinStore } from "../twin/store";
import { clashText, failedText } from "./ask";
import type { Offer } from "./sizes";
import { useFixes } from "./use-fixes";

/** Where the changes that are tried are shown. */
export const TRIED = "tried-changes";

const both = (a: readonly string[] | undefined, b: readonly string[]) => a?.every((id) => b.includes(id)) === true;

/** Takes the focus when the key that had it is gone, so that a keyboard goes on from here. */
function useFocus<Place extends HTMLElement>(when: unknown) {
  const place = useRef<Place>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys change when this does.
  useEffect(() => {
    if (document.activeElement === document.body) place.current?.focus();
  }, [when]);
  return place;
}

/** The clashes of a run, as items for a list of problems. */
export function Clashes({
  twin,
  project,
  frame,
  show,
}: {
  twin: TwinStore;
  project: Project;
  frame: Frame;
  /** A key that lights these pieces in the 3D view. */
  show: (pieces: readonly InstanceId[]) => ReactNode;
}) {
  const { store, state } = useFixes(twin);
  return clashes(project, frame).map((clash) => {
    const mine = both(state.pieces, clash.pieces);
    const names = clash.pieces.map((id) => project.instances.find((i) => i.id === id)?.name ?? id).join(" and ");
    const idle = !(mine && (state.looking || state.found));
    return (
      <Issue
        key={clash.pieces.join(" ")}
        title={clash.pieces.map((id) => project.instances.find((i) => i.id === id)?.name ?? id).join(" hits ")}
        under={clash.now ? "Happening now" : "They are apart again"}
        show={show(clash.pieces)}
        action={
          <>
            {idle && (
              <Button
                size="sm"
                className="rounded-full"
                aria-label={`Find a fix: ${names}`}
                onClick={() => void store.look(clash.pieces)}
              >
                <WrenchIcon aria-hidden />
                Find a fix
              </Button>
            )}
            {/* Stays when a search failed, so that why it did can be read. */}
            {mine && <Found twin={twin} />}
            {!(mine && state.looking) && <AskToFix twin={twin} project={project} clash={clash} names={names} />}
          </>
        }
      >
        <p>
          <Words clash={clash} />
        </p>
        {idle && <StartYourself twin={twin} project={project} clash={clash} names={names} />}
      </Issue>
    );
  });
}

/** Hands the clash to the AI in the chat, with all that it needs to propose a change. */
function AskToFix({ twin, project, clash, names }: { twin: TwinStore; project: Project; clash: Clash; names: string }) {
  const { store, state } = useFixes(twin);
  const tried = both(state.pieces, clash.pieces) && !state.failed ? (state.found?.fixes ?? []) : [];
  const text = async () => {
    const { simulation } = twin.getState();
    if (!simulation) return clash.text;
    const parts = clash.pieces.flatMap((id) => project.instances.find((i) => i.id === id)?.part_id ?? []);
    // Without the sizes, the AI can still move a piece.
    const shaper = await store.shaper().catch(() => undefined);
    const sizes = await Promise.all(
      parts.map(async (id) => [id, await shaper?.sized(id).catch(() => undefined)] as const),
    );
    return clashText({ project, simulation, clash, sizes: Object.fromEntries(sizes), tried });
  };
  return (
    <PutInChat
      label={(agent) => `Ask ${agent} to fix it`}
      about={names}
      text={text}
      look={{ size: "sm", className: "rounded-full" }}
    />
  );
}

function Words({ clash }: { clash: Clash }) {
  return (
    <>
      {clash.text}{" "}
      <span className="text-muted-foreground">{clash.now ? "Happening now." : "They are apart again."}</span>
      <span className="block text-muted-foreground">{clash.more}</span>
      {clash.unsure && <span className="block text-status-warn">{clash.unsure}</span>}
    </>
  );
}

/** Not read aloud at each second. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const clock = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(clock);
  }, []);
  return <span className="tabular-nums">{Math.max(0, Math.round((now - since) / 1000))} s so far.</span>;
}

function Found({ twin }: { twin: TwinStore }) {
  const { store, state } = useFixes(twin);
  const { looking, doing, found, problem, failed } = state;
  const place = useFocus<HTMLDivElement>(looking);
  return (
    <div ref={place} id={TRIED} tabIndex={-1} className="grid min-w-0 basis-full gap-2 outline-none">
      <p role="status" className="empty:hidden">
        {doing?.text}
        {found?.none}
      </p>
      {doing && (
        <p className="text-muted-foreground">
          <Elapsed since={doing.since} /> Each change that is tried takes as long as a run. Nothing in your project
          changes yet.
        </p>
      )}
      {looking && (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => store.stop()}>
          Stop looking
        </Button>
      )}
      {found && found.fixes.length > 0 && (
        <ul aria-label="Changes that were tried" className="grid gap-2">
          {found.fixes.map((fix) => (
            <Change key={fix.text} fix={fix} twin={twin} />
          ))}
        </ul>
      )}
      {found && (
        <>
          {found.sizes && <p className="text-muted-foreground">{found.sizes}</p>}
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => store.stop()}>
            Close
          </Button>
        </>
      )}
      <Alert problem={problem} />
      {failed && (
        <PutInChat
          label={(agent) => `Tell ${agent} what came of it`}
          text={() => failedText(failed)}
          look={{ size: "sm", className: "justify-self-start" }}
        />
      )}
    </div>
  );
}

function Alert({ problem }: { problem: ReturnType<typeof useFixes>["state"]["problem"] }) {
  return (
    <div role="alert" className="empty:hidden">
      {problem && (
        <p className="rounded-lg bg-status-clash-soft px-3 py-2 text-status-clash">
          {typeof problem === "string" ? problem : `${problem.message} ${problem.next_step}`}
        </p>
      )}
    </div>
  );
}

function Change({ fix, twin }: { fix: Offer; twin: TwinStore }) {
  const { store, state, writable } = useFixes(twin);
  const { tried } = fix;
  const shown = state.preview?.fix === fix;
  const left = tried.clashes.length;
  return (
    <li className="grid gap-2 rounded-lg border p-3">
      <p className="font-medium">{fix.text}</p>
      <table className="w-full text-left">
        <thead className="text-muted-foreground">
          <tr>
            <th className="pr-3 font-normal">What changes</th>
            <th className="pr-3 font-normal">Before</th>
            <th className="font-normal">After</th>
          </tr>
        </thead>
        <tbody>
          {fix.changes.map(({ what, before, after }) => (
            <tr key={what} className="align-top">
              <td className="pr-3">{what}</td>
              <td className="pr-3 tabular-nums">{before}</td>
              <td className="tabular-nums">{after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={fix.works ? "" : "text-status-warn"}>
        {fix.works
          ? `Tried in a simulated run of ${tried.seconds} s: the two stay apart, and there is no new problem.${left > 0 ? ` ${left} other ${left === 1 ? "clash is" : "clashes are"} still there.` : ""}`
          : `Not enough by itself. In a simulated run of ${tried.seconds} s with it: ${fix.why_not}`}
      </p>
      <ul className="list-disc pl-5 text-muted-foreground">
        {fix.look_at.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <span className="flex flex-wrap gap-2">
        {fix.kind !== "stop_joint" && (
          <Button
            variant={shown ? "default" : "outline"}
            size="sm"
            aria-pressed={shown}
            aria-label={`Show after in 3D: ${fix.text}`}
            onClick={() => store.preview(shown ? undefined : fix)}
          >
            Show after in 3D
          </Button>
        )}
        {fix.works && (
          <Button
            size="sm"
            disabled={!writable || state.writing}
            aria-label={`Apply and run again: ${fix.text}`}
            onClick={() => void store.apply(fix)}
          >
            Apply and run again
          </Button>
        )}
      </span>
      {fix.works && !writable && <p className="text-status-warn">This project is open for reading only.</p>}
    </li>
  );
}

/** What was changed, and what the new run says about it. */
export function Applied({
  twin,
  project,
  frame,
  finished,
}: {
  twin: TwinStore;
  project: Project;
  frame: Frame | undefined;
  finished: boolean;
}) {
  const { store, state } = useFixes(twin);
  const { applied, problem, writing, pieces, found, looking } = state;
  const place = useFocus<HTMLElement>(applied);
  if (!applied || !pieces) {
    // A problem with a search that is no longer on screen.
    if (!found && !looking && !pieces) return <Alert problem={problem} />;
    // A search can be asked for before the two have touched in the run on screen.
    if (!pieces || (frame && clashes(project, frame).some((c) => both(pieces, c.pieces)))) return null;
    return (
      <section aria-label="Changes for the clash" className="rounded-lg border p-3">
        <Found twin={twin} />
      </section>
    );
  }
  const touched = frame?.touches.some((t) => both(pieces, t.pieces)) === true;
  const unsure = frame?.contact_unsure.some((id) => pieces.includes(id)) === true;
  return (
    <section
      ref={place}
      tabIndex={-1}
      aria-label="Applied change"
      className="grid gap-2 rounded-lg border p-3 outline-none"
    >
      <p className="font-medium">Applied: {applied.text}</p>
      <p role="status">
        {touched
          ? "The two still touch in the new run."
          : !finished
            ? "The new run is not at its end yet."
            : unsure
              ? "The new run found no contact between the two, but their shapes are too rough to be sure."
              : "The new run found no contact between the two."}
      </p>
      <span className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={writing} onClick={() => void store.undo()}>
          Undo this change
        </Button>
        <Button variant="outline" size="sm" disabled={writing} onClick={() => store.stop()}>
          Keep it
        </Button>
      </span>
      <Alert problem={problem} />
    </section>
  );
}
