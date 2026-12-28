// The wiring of the product: a drawing, what is joined, and what is wrong with it. All of it comes from the
// records, and the rules are those that a run uses.

import type { CommandError, PinAt, Project, Wire } from "@openform/contracts";
import { checkWires } from "@openform/twin";
import { Button, Status } from "@openform/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "../context";
import { useShown } from "../features/shell/shown";
import { focusWhenDrawn } from "../features/shell/views";
import { SinceAsked } from "../guide/Point";
import { useKept } from "../kept";
import { ToKnownPart } from "../NextStep";
import { Problem } from "../Problem";
import { CLOSING } from "../session";
import { AddWire, NO_DRAFT, WiresOf } from "./Change";
import { type Look, looksOf } from "./colours";
import { FromScript } from "./FromScript";
import { drawWiring, type Picture, short } from "./layout";
import { type Net, netsOf, notWired, type PinKey, pinKey } from "./nets";
import { NEVER_CHECKED } from "./never";
import { pictureOf } from "./pictures";

/** What was picked: a net, or a problem by its text. */
type Picked = { net: Net["id"] } | { problem: string };

/** What the drawing lights: whole nets, and the pins that a problem is about. */
interface Lit {
  nets: ReadonlySet<Net["id"]>;
  pieces: ReadonlySet<string>;
  pins: ReadonlySet<PinKey>;
}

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
  const [open, setOpen] = useKept("wiring:adding", false);
  const [draft, setDraft] = useKept("wiring:draft", NO_DRAFT);
  const [scripting, setScripting] = useKept("wiring:scripting", false);
  const [taken, setTaken] = useState<Wire>();
  const back = useRef<HTMLDivElement>(null);
  const pinned = useMemo(() => {
    const parts = new Set(project.parts.filter((p) => p.pins.length > 0).map((p) => p.id));
    return project.instances.filter((i) => parts.has(i.part_id));
  }, [project]);
  // Without wires, the first thing to do is to add one.
  const adding = mayChange && pinned.length > 0 && (open || project.wires.length === 0);
  const nets = useMemo(() => netsOf(project), [project]);
  const picture = useMemo(() => drawWiring(project, adding), [project, adding]);
  const check = useMemo(() => checkWires(project), [project]);
  const looks = useMemo(() => looksOf(nets), [nets]);
  const loose = useMemo(() => notWired(project), [project]);
  const [picked, setPicked] = useState<Picked>();
  const drawing = useRef<HTMLElement>(null);

  const netOf = useMemo(() => new Map(nets.flatMap((net) => net.pins.map((p) => [pinKey(p.at), net.id]))), [nets]);
  const problem = picked && "problem" in picked ? check.problems.find((p) => p.text === picked.problem) : undefined;
  const net = picked && "net" in picked ? nets.find((n) => n.id === picked.net) : undefined;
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
    if (picked) drawing.current?.querySelector("[data-lit]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
  const chooseByClick = (key: PinKey) => {
    // The first click is one end, and the next the other.
    if (!draft.from) setDraft({ ...draft, from: key });
    else if (key !== draft.from) setDraft({ ...draft, to: key });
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
  if (project.wires.length === 0 && !adding) {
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
                  focusWhenDrawn("wire-from");
                }}
              >
                Add a wire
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
            save={(wire) => {
              // It was open by itself for the first wire, and now stays for the next.
              setOpen(true);
              return save(wire);
            }}
            {...(project.wires.length > 0 && {
              close: () => {
                setOpen(false);
                focusWhenDrawn("add-wire");
                setDraft(NO_DRAFT);
              },
            })}
          />
        )}
        <section
          ref={drawing}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it.
          tabIndex={0}
          aria-label="Drawing of the wiring"
          data-show="drawing"
          className="paper mt-2 max-h-[36rem] overflow-auto rounded-lg border p-3"
        >
          <Drawing
            project={project}
            picture={picture}
            looks={looks}
            netOf={netOf}
            {...(lit && { lit })}
            pick={(id) => setPicked(net?.id === id ? undefined : { net: id })}
            {...(adding && { chosen: [draft.from, draft.to], choose: chooseByClick })}
          />
        </section>
        {[...looks.values()].some((look) => look.dash) && (
          <p className="mt-2 text-muted-foreground">
            A broken line means that the records give that wire no colour, or one that cannot be drawn.
          </p>
        )}
        {loose.length > 0 && !adding && (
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
        <ul className="mt-1 max-w-2xl divide-y">
          {nets.map((n) => {
            const all = n.wires.map((w) => looks.get(w.id) as Look);
            const each = all.filter((look, i) => all.findIndex((l) => l.words === look.words) === i);
            const on = net === n;
            return (
              <li key={n.id}>
                <button
                  type="button"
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
                      <span className="text-xs text-muted-foreground">{each.map((look) => look.words).join(", ")}</span>
                    </span>
                    <span className="flex flex-wrap gap-1 text-xs">
                      {n.pins
                        .filter((p) => !p.inside)
                        .map((p) => (
                          <span key={pinKey(p.at)} className="rounded border px-1.5 py-0.5">
                            {p.piece.name} {p.pin.label}{" "}
                          </span>
                        ))}
                    </span>
                  </span>
                </button>
                {on && mayChange && <WiresOf wires={n.wires} nameOf={nameOf} save={save} take={take} />}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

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

const stroke = (look: Look) => ({
  stroke: `var(--wire-${look.colour})`,
  ...(look.dash && { strokeDasharray: look.dash }),
});

function Swatch({ look }: { look: Look }) {
  return (
    <svg aria-hidden="true" width="24" height="8" className="shrink-0">
      <line x1="0" y1="4" x2="24" y2="4" strokeWidth="3" {...stroke(look)} />
    </svg>
  );
}

function Drawing({
  project,
  picture,
  looks,
  netOf,
  lit,
  pick,
  chosen = [],
  choose,
}: {
  project: Project;
  picture: Picture;
  looks: ReadonlyMap<Wire["id"], Look>;
  netOf: ReadonlyMap<PinKey, Net["id"]>;
  lit?: Lit;
  pick: (net: Net["id"]) => void;
  /** The ends of a wire that is being added. */
  chosen?: PinKey[];
  /** Hears of a click on a pin, in place of `pick`. */
  choose?: (pin: PinKey) => void;
}) {
  const { width, height } = picture;
  // A piece in the picture is always one of the project's, with its part.
  const partOf = (piece: string) => {
    const of = project.instances.find((i) => i.id === piece)?.part_id;
    return project.parts.find((p) => p.id === of) as Project["parts"][number];
  };
  // Those that are lit go on top.
  const wires = picture.wires
    .map((line) => ({ ...line, net: netOf.get(pinKey(line.wire.from)) ?? "" }))
    .sort((a, b) => Number(lit?.nets.has(a.net) ?? 0) - Number(lit?.nets.has(b.net) ?? 0));
  const dim = (on: boolean | undefined) => (lit && !on ? 0.25 : 1);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list under it does the same for the keyboard.
    <svg
      onClick={(e) => {
        const at = e.target as Element;
        const pin = at.closest("[data-pin]")?.getAttribute("data-pin");
        if (choose && pin) return choose(pin);
        const net = at.closest("[data-net]")?.getAttribute("data-net");
        if (net) pick(net);
      }}
      role="img"
      aria-label={`${plural(picture.pieces.length, "piece")} and ${plural(project.wires.length, "wire")}. The list "What is joined" says the same in words.`}
      viewBox={`-8 -8 ${width + 16} ${height + 16}`}
      // Shrinks to what is there, but never so far that the words cannot be read.
      style={{ width: "100%", minWidth: (width + 16) * 0.85, maxWidth: width + 16 }}
      className="block text-[13px]"
    >
      {wires.map(({ id, points, net }) => {
        const look = looks.get(id);
        const on = lit?.nets.has(net);
        const path = points.map((p) => p.join(",")).join(" ");
        return (
          <g
            key={id}
            data-wire={id}
            {...(on && { "data-lit": "" })}
            opacity={dim(on)}
            data-net={net}
            className="cursor-pointer"
          >
            {/* The panel's own colour around each wire shows which one goes over the other. */}
            <polyline points={path} fill="none" stroke="var(--card)" strokeWidth={on ? 5.5 : 4} />
            <polyline points={path} fill="none" strokeWidth={on ? 3.5 : 2} {...(look && stroke(look))} />
            <polyline points={path} fill="none" stroke="transparent" strokeWidth={12} />
          </g>
        );
      })}
      {picture.pieces.map((piece) => (
        <g key={piece.id} data-piece={piece.id} opacity={dim(lit?.pieces.has(piece.id))}>
          <title>{piece.name}</title>
          <rect x={piece.x} y={piece.y} width={piece.width} height={piece.height} rx={12} fill="var(--muted)" />
          <text x={piece.x + piece.width / 2} y={piece.y + 19} textAnchor="middle" fill="var(--ink)" fontWeight={600}>
            {short(piece.name)}
          </text>
          {piece.look && (
            <image
              href={pictureOf(piece.look.drawn, partOf(piece.id))}
              x={piece.look.x}
              y={piece.look.y}
              width={piece.look.width}
              height={piece.look.height}
            />
          )}
          {piece.pins.map((pin) => {
            const key = pinKey({ instance_id: piece.id, pin_id: pin.id });
            const net = netOf.get(key) ?? "";
            const marked = lit?.pins.has(key);
            const left = pin.side === "left";
            return (
              <g
                key={pin.id}
                data-pin={key}
                {...(marked && { "data-lit": "" })}
                data-net={net}
                className="cursor-pointer"
              >
                <title>{`${piece.name} ${pin.label}`}</title>
                {chosen.includes(key) && (
                  <circle cx={pin.x} cy={pin.y} r={9} fill="none" stroke="var(--status-info)" strokeWidth={2.5} />
                )}
                {/* A ring as well as the light, so that it shows without colour. */}
                {marked && (
                  <circle cx={pin.x} cy={pin.y} r={9} fill="none" stroke="var(--status-clash)" strokeWidth={2.5} />
                )}
                <circle cx={pin.x} cy={pin.y} r={4} fill="var(--ink)" />
                <text
                  x={pin.x + (left ? 12 : -12)}
                  y={pin.y + 4.5}
                  textAnchor={left ? "start" : "end"}
                  fill="var(--foreground)"
                >
                  {short(pin.label)}
                </text>
                <rect
                  x={left ? pin.x - 8 : piece.x + piece.width / 2}
                  y={pin.y - 12}
                  width={piece.width / 2 + 8}
                  height={24}
                  fill="transparent"
                />
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}
