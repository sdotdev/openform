// The wiring of the product: a drawing, what is joined, and what is wrong with it. All of it comes from the
// records, and the rules are those that a run uses.

import type { CommandError, PinAt, Wire } from "@openform/contracts";
import { checkWires } from "@openform/twin";
import { Button, Status } from "@openform/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@openform/ui/components/popover";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { newId } from "../buying/edit";
import { useProject } from "../context";
import { useShown } from "../features/shell/shown";
import { focusWhenDrawn, ViewsContext } from "../features/shell/views";
import { SinceAsked } from "../guide/Point";
import { useKept } from "../kept";
import { ToKnownPart } from "../NextStep";
import { Problem } from "../Problem";
import { useRoles } from "../roles";
import { CLOSING } from "../session";
import { PutInChat } from "../sessions/PutInChat";
import { AddWire, Colour, NO_DRAFT, WiresOf } from "./Change";
import { type Look, looksOf } from "./colours";
import { atOf, colourFor, judged } from "./connect";
import { type Connect, Drawing, HOW, type Lit, stroke } from "./Drawing";
import { FromScript } from "./FromScript";
import { drawWiring, type Picture } from "./layout";
import { type Net, netsOf, notWired, type PinKey, pinKey } from "./nets";
import { NEVER_CHECKED } from "./never";

/** What was picked: a net, or a problem by its text. */
type Picked = { net: Net["id"]; above?: boolean } | { problem: string };

function PutBack({ put }: { put: () => Promise<CommandError | undefined> }) {
  const [problem, setProblem] = useState<CommandError>();
  return (
    <>
      <Button variant="outline" size="sm" onClick={async () => setProblem(await put())}>
        Put it back
      </Button>
      <Problem error={problem} />
    </>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function Wiring() {
  const { session, state, opened } = useProject();
  const { project } = opened;
  const mayChange = opened.access.mode === "read_write" && state.busy !== CLOSING;
  // An electrical engineer finds the lists of pins open already.
  const engineer = useRoles()("electronics");
  const [open, setOpen] = useKept("wiring:adding", engineer);
  const [draft, setDraft] = useKept("wiring:draft", NO_DRAFT);
  const [scripting, setScripting] = useKept("wiring:scripting", false);
  const [taken, setTaken] = useState<Wire>();
  const back = useRef<HTMLDivElement>(null);
  const pinned = useMemo(() => {
    const parts = new Set(project.parts.filter((p) => p.pins.length > 0).map((p) => p.id));
    return project.instances.filter((i) => parts.has(i.part_id));
  }, [project]);
  // The lists of pins, for those who would rather not use the drawing.
  const adding = mayChange && pinned.length > 0 && open;
  // Where a wire can be made in the drawing, every pin is there to make it to.
  const editable = mayChange && pinned.length > 0;
  const nets = useMemo(() => netsOf(project), [project]);
  // What is drawn stays where it is while wires are made and taken away.
  const last = useRef<Picture>(undefined);
  const picture = useMemo(() => {
    last.current = drawWiring(project, editable, last.current);
    return last.current;
  }, [project, editable]);
  const check = useMemo(() => checkWires(project), [project]);
  const looks = useMemo(() => looksOf(nets), [nets]);
  const loose = useMemo(() => notWired(project), [project]);
  const [picked, setPicked] = useState<Picked>();
  const drawing = useRef<HTMLElement>(null);
  const views = useContext(ViewsContext);
  const chosen = useRef<HTMLDivElement>(null);

  const netOf = useMemo(() => new Map(nets.flatMap((net) => net.pins.map((p) => [pinKey(p.at), net.id]))), [nets]);
  const problem = picked && "problem" in picked ? check.problems.find((p) => p.text === picked.problem) : undefined;
  const net = picked && "net" in picked ? nets.find((n) => n.id === picked.net) : undefined;
  const above = picked && "net" in picked && picked.above;
  const lit = problem
    ? litBy(problem.pins, netOf)
    : net &&
      litBy(
        net.pins.map((p) => p.at),
        netOf,
        false,
      );

  useShown("wiring", true, ({ wire }) => {
    const joined = nets.find((n) => n.wires.some((w) => w.id === wire));
    if (joined) setPicked({ net: joined.id });
  });

  // On a narrow screen the drawing scrolls, and a problem can be about something outside of what shows.
  useEffect(() => {
    if (!picked) return;
    drawing.current?.querySelector("[data-lit]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // What can be done with a wire picked in the drawing stands under it, which can be below the edge.
    chosen.current?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  const nameOf = (at: PinAt) => {
    const piece = project.instances.find((i) => i.id === at.instance_id);
    const pin = project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === at.pin_id);
    return `${piece?.name ?? at.instance_id} ${pin?.label ?? at.pin_id}`;
  };
  const save = (wire: Wire) => session.write([{ record: "wire", value: wire }]);
  const take = async (wire: Wire) => {
    const error = await session.remove([{ record: "wire", id: wire.id }]);
    if (!error) setTaken(wire);
    return error;
  };
  // The button that was pressed is gone with its wire, so the keyboard goes to what can be done about it.
  useEffect(() => {
    if (taken) back.current?.querySelector("button")?.focus();
  }, [taken]);
  // A wire made in the drawing: waiting for a second press because of what it would bring, or made.
  const [asked, setAsked] = useState<{ from: PinKey; to: PinKey; brings: string[] }>();
  const [made, setMade] = useState<Wire["id"]>();
  const [failed, setFailed] = useState<CommandError>();
  const [busy, setBusy] = useState(false);
  const fresh = made === undefined ? undefined : project.wires.find((w) => w.id === made);
  const done = () => {
    setAsked(undefined);
    setMade(undefined);
    setFailed(undefined);
  };
  const saving = useRef(false);
  const create = async (from: PinKey, to: PinKey) => {
    // Two presses can come before the screen says that the first is being saved.
    if (saving.current) return;
    saving.current = true;
    const [a, b] = [atOf(from), atOf(to)];
    const wire = { id: newId(), from: a, to: b, colour: colourFor(project, a, b) };
    setBusy(true);
    const error = await save(wire);
    saving.current = false;
    setBusy(false);
    setFailed(error);
    if (error) return setAsked({ from, to, brings: [] });
    setAsked(undefined);
    setTaken(undefined);
    setMade(wire.id);
  };
  const connect: Connect | undefined = editable
    ? {
        now: check.problems,
        busy,
        begin: () => {
          done();
          setPicked(undefined);
        },
        make: (from, to) => {
          done();
          const brings = judged(project, picture, from, check.problems).get(to)?.brings ?? [];
          if (brings.length) setAsked({ from, to, brings });
          else void create(from, to);
        },
      }
    : undefined;
  const leave = () => {
    done();
    drawing.current?.focus();
  };
  const card = asked
    ? {
        pin: asked.to,
        what: (
          <section aria-label="Before this wire is added" className="grid gap-2">
            <p className="font-medium">
              {nameOf(atOf(asked.from))} to {nameOf(atOf(asked.to))}
            </p>
            {asked.brings.length > 0 && (
              <div role="status" className="grid gap-1">
                <p>This would bring a new problem:</p>
                {asked.brings.map((text) => (
                  <p key={text} className="border-l-2 border-status-clash pl-2">
                    {text}
                  </p>
                ))}
              </div>
            )}
            <Problem error={failed} />
            <div className="flex gap-2">
              <Button autoFocus size="sm" disabled={busy} onClick={() => void create(asked.from, asked.to)}>
                {failed ? "Try again" : "Add it anyway"}
              </Button>
              <Button size="sm" variant="ghost" onClick={leave}>
                Cancel
              </Button>
            </div>
          </section>
        ),
      }
    : fresh && {
        pin: pinKey(fresh.to),
        what: (
          <section aria-label="The new wire" className="grid gap-2">
            <p role="status">
              <span className="font-medium">Wire added:</span> {nameOf(fresh.from)} to {nameOf(fresh.to)}
            </p>
            <Colour
              label="Colour"
              value={fresh.colour ?? ""}
              disabled={busy}
              choose={async (colour) => {
                const { colour: _, ...rest } = fresh;
                setFailed(await save(colour ? { ...rest, colour } : rest));
              }}
            />
            <Problem error={failed} />
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const error = await session.remove([{ record: "wire", id: fresh.id }]);
                  setFailed(error);
                  if (!error) leave();
                }}
              >
                Undo
              </Button>
              <Button size="sm" variant="ghost" onClick={leave}>
                Done
              </Button>
            </div>
          </section>
        ),
      };

  const undo = taken && !project.wires.some((w) => w.id === taken.id) && mayChange && (
    <div ref={back} role="status" className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
      <span>
        The wire from {nameOf(taken.from)} to {nameOf(taken.to)} was taken away.
      </span>
      <PutBack
        put={async () => {
          const error = await save(taken);
          // Its button goes away too.
          if (!error) drawing.current?.focus();
          return error;
        }}
      />
    </div>
  );
  const script = mayChange && scripting && (
    <FromScript
      close={() => {
        setScripting(false);
        focusWhenDrawn("wire-script");
      }}
    />
  );
  const useScript = mayChange && !scripting && (
    <Button id="wire-script" variant="outline" size="sm" onClick={() => setScripting(true)}>
      Use a script
    </Button>
  );
  if (project.wires.length === 0 && !editable) {
    return (
      <div data-empty>
        <p className="text-muted-foreground">
          No wires yet.{" "}
          {pinned.length > 0
            ? `${list(loose.map((i) => i.name))} ${loose.length === 1 ? "has" : "have"} pins, and nothing is joined to them.`
            : "Wires join the pins of parts, so add a part that has pins first."}
        </p>
        {mayChange && pinned.length === 0 && <ToKnownPart />}
        {useScript && <div className="mt-2">{useScript}</div>}
        {script}
      </div>
    );
  }
  const found = check.problems.length;
  return (
    <div className="flex flex-col gap-4">
      {undo}
      <section aria-labelledby="wiring-check">
        <h2 id="wiring-check" className="font-medium">
          Check
        </h2>
        <p role="status" className="mt-1">
          {project.wires.length === 0 ? (
            "No wires yet, so there is nothing to check."
          ) : found > 0 ? (
            <Status tone="clash">{plural(found, "problem")} found</Status>
          ) : (
            <Status tone="info">No mistakes found in what was checked</Status>
          )}
        </p>
        {found > 0 && (
          <ul aria-label="Problems in the wiring" className="mt-2 grid gap-2">
            {check.problems.map((p) => {
              const on = problem === p;
              return (
                <li key={p.text} className="border-l-2 border-status-clash pl-3">
                  {p.text}
                  {p.pins.some((at) => netOf.has(pinKey(at)) || drawn(picture, at)) && (
                    <span className="block">
                      <Button
                        variant={on ? "default" : "outline"}
                        size="sm"
                        className="mt-1"
                        aria-pressed={on}
                        aria-label={`Show in the drawing: ${p.text}`}
                        onClick={() => setPicked(on ? undefined : { problem: p.text })}
                      >
                        Show in the drawing
                      </Button>
                    </span>
                  )}
                  {mayChange && (
                    <span className="mt-1 block">
                      <PutInChat
                        quiet
                        look={{ size: "sm" }}
                        label={(agent) => `Ask ${agent} to fix it`}
                        about={p.text}
                        text={() => `The check of the wiring found this problem: ${p.text}\nFix it in the project.`}
                      />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <details className="mt-2">
          <summary className="cursor-pointer">What was not checked</summary>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {[...check.limits, ...NEVER_CHECKED].map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </details>
      </section>
      <section aria-labelledby="wiring-drawing">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="wiring-drawing" className="font-medium">
            Drawing
          </h2>
          <div className="flex flex-wrap gap-2">
            {useScript}
            {mayChange && !adding && (
              <Button
                id="add-wire"
                variant="outline"
                size="sm"
                onClick={() => {
                  setOpen(true);
                  done();
                  focusWhenDrawn("wire-from");
                }}
              >
                Add from a list
              </Button>
            )}
          </div>
        </div>
        {script}
        {adding && (
          <AddWire
            project={project}
            now={check.problems}
            draft={draft}
            setDraft={setDraft}
            save={save}
            close={() => {
              setOpen(false);
              focusWhenDrawn("add-wire");
              setDraft(NO_DRAFT);
            }}
          />
        )}
        {editable && <p className="mt-1 text-muted-foreground">{HOW}</p>}
        <section
          ref={drawing}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it.
          tabIndex={0}
          aria-label="Drawing of the wiring"
          data-show="drawing"
          className="paper mt-2 overflow-x-auto rounded-lg border p-3"
        >
          <Drawing
            project={project}
            picture={picture}
            looks={looks}
            netOf={netOf}
            {...(lit && { lit })}
            pick={(id) => setPicked(net?.id === id ? undefined : { net: id, above: true })}
            {...(adding && { chosen: [draft.from, draft.to] })}
            {...(connect && { connect })}
            {...(card && { at: card })}
          />
        </section>
        {/* Picked in the drawing: what can be done with it stands right there, not down in the list. */}
        {net && above && mayChange && (
          <div ref={chosen} className="mt-2">
            <WiresOf wires={net.wires} nameOf={nameOf} save={save} take={take} />
          </div>
        )}
        {[...looks.values()].some((look) => look.dash) && (
          <p className="mt-2 text-muted-foreground">
            A broken line means that the records give that wire no colour, or one that cannot be drawn.
          </p>
        )}
        {loose.length > 0 && !editable && (
          <p className="mt-2 text-muted-foreground">
            Not drawn, because nothing is wired to {loose.length === 1 ? "it" : "them"}:{" "}
            {list(loose.map((i) => i.name))}.
          </p>
        )}
      </section>
      <SinceAsked record="wire" />
      <section aria-labelledby="wiring-nets" className={nets.length ? "" : "hidden"}>
        <h2 id="wiring-nets" className="font-medium">
          What is joined
        </h2>
        <ul className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-x-4">
          {nets.map((n) => {
            const all = n.wires.map((w) => looks.get(w.id) as Look);
            const each = all.filter((look, i) => all.findIndex((l) => l.words === look.words) === i);
            const on = net === n;
            return (
              <li key={n.id} className="grid border-b">
                <Popover
                  open={on && !above && mayChange}
                  onOpenChange={(open, event) => {
                    // The row's own press says which one is picked. This puts it away from anywhere else.
                    if (!open && event.reason !== "trigger-press") setPicked(undefined);
                  }}
                >
                  <PopoverTrigger
                    aria-pressed={on}
                    onClick={() => setPicked(on ? undefined : { net: n.id })}
                    className={`flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-accent ${on ? "bg-accent" : ""}`}
                  >
                    <span className="grid shrink-0 gap-1.5">
                      {each.map((look) => (
                        <Swatch key={look.words} look={look} />
                      ))}
                    </span>
                    <span className="grid min-w-0 gap-1 break-words">
                      <span>
                        <span className="font-medium">{n.name}</span>{" "}
                        <span className="text-xs text-muted-foreground">
                          {each.map((look) => look.words).join(", ")}
                        </span>
                      </span>
                      <span className="flex flex-wrap gap-1 text-xs">
                        {counted(n.pins.filter((p) => !p.inside).map((p) => `${p.piece.name} ${p.pin.label}`)).map(
                          ([name, times]) => (
                            <span key={name} className="rounded border px-1.5 py-0.5">
                              {times > 1 ? `${name} ×${times}` : name}{" "}
                            </span>
                          ),
                        )}
                      </span>
                    </span>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    aria-label={`Wires of ${n.name}`}
                    className="max-h-(--available-height) w-96 max-w-(--available-width) overflow-auto"
                  >
                    <WiresOf wires={n.wires} nameOf={nameOf} save={save} take={take} />
                  </PopoverContent>
                </Popover>
              </li>
            );
          })}
        </ul>
      </section>
      {views && project.wires.length > 0 && (
        <Button variant="outline" size="sm" className="self-start" onClick={() => views.show("guide")}>
          See how to build it
        </Button>
      )}
    </div>
  );
}

/** Two pins of one name, as a board's GNDs have, are said once. */
const counted = (names: string[]) => [
  ...names.reduce((all, name) => all.set(name, (all.get(name) ?? 0) + 1), new Map<string, number>()),
];

const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

const drawn = (picture: Picture, at: PinAt) => picture.pieces.some((p) => p.id === at.instance_id);

function litBy(pins: PinAt[], netOf: ReadonlyMap<PinKey, Net["id"]>, mark = true): Lit {
  return {
    nets: new Set(pins.flatMap((at) => netOf.get(pinKey(at)) ?? [])),
    pieces: new Set(pins.map((at) => at.instance_id)),
    pins: new Set(mark ? pins.map(pinKey) : []),
  };
}

function Swatch({ look }: { look: Look }) {
  return (
    <svg aria-hidden="true" width="24" height="8" className="shrink-0">
      <line x1="0" y1="4" x2="24" y2="4" strokeWidth="3" {...stroke(look)} />
    </svg>
  );
}
