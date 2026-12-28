// The wiring of the product: a drawing, what is joined, and what is wrong with it. All of it comes from the
// records, and the rules are those that a run uses.
import type { PinAt, Project, Wire } from "@openform/contracts";
import { checkWires } from "@openform/twin";
import { Button, Status } from "@openform/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "../context";
import { ToBrief } from "../NextStep";
import { type Look, looksOf } from "./colours";
import { drawWiring, type Picture, short } from "./layout";
import { type Net, netsOf, notWired, type PinKey, pinKey } from "./nets";

/** What was picked: a net, or a problem by its text. */
type Picked = { net: Net["id"] } | { problem: string };

/** What the drawing lights: whole nets, and the pins that a problem is about. */
interface Lit {
  nets: ReadonlySet<Net["id"]>;
  pieces: ReadonlySet<string>;
  pins: ReadonlySet<PinKey>;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function Wiring() {
  const { project } = useProject().opened;
  const nets = useMemo(() => netsOf(project), [project]);
  const picture = useMemo(() => drawWiring(project), [project]);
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

  // On a narrow screen the drawing scrolls, and a problem can be about something outside of what shows.
  useEffect(() => {
    if (picked) drawing.current?.querySelector("[data-lit]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [picked]);

  if (project.wires.length === 0) {
    return (
      <div data-empty>
        <p className="text-muted-foreground">
          No wires yet.{" "}
          {loose.length > 0
            ? `${list(loose.map((i) => i.name))} ${loose.length === 1 ? "has" : "have"} pins, and nothing is joined to them.`
            : "When the product has parts with pins and wires between them, they are drawn and checked here."}
        </p>
        <ToBrief />
      </div>
    );
  }
  const found = check.problems.length;
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="wiring-check">
        <h2 id="wiring-check" className="font-medium">
          Check
        </h2>
        <p role="status" className="mt-1">
          {found > 0 ? (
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
            {check.limits.map((text) => (
              <li key={text}>{text}</li>
            ))}
            <li>Real wires: this looks at the records only, not at a loose or a broken wire.</li>
            <li>Heat, the thickness of the wires, and what the firmware does. A run in "Model" tries the firmware.</li>
          </ul>
        </details>
      </section>
      <section aria-labelledby="wiring-drawing">
        <h2 id="wiring-drawing" className="font-medium">
          Drawing
        </h2>
        <section
          ref={drawing}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it.
          tabIndex={0}
          aria-label="Drawing of the wiring"
          className="mt-2 max-h-[36rem] overflow-auto rounded-lg border p-3"
        >
          <Drawing
            project={project}
            picture={picture}
            looks={looks}
            netOf={netOf}
            {...(lit && { lit })}
            pick={(id) => setPicked(net?.id === id ? undefined : { net: id })}
          />
        </section>
        {[...looks.values()].some((look) => look.dash) && (
          <p className="mt-2 text-muted-foreground">
            A broken line means that the records give that wire no colour, or one that cannot be drawn.
          </p>
        )}
        {loose.length > 0 && (
          <p className="mt-2 text-muted-foreground">
            Not drawn, because nothing is wired to {loose.length === 1 ? "it" : "them"}:{" "}
            {list(loose.map((i) => i.name))}.
          </p>
        )}
      </section>
      <section aria-labelledby="wiring-nets">
        <h2 id="wiring-nets" className="font-medium">
          What is joined
        </h2>
        <ul className="mt-1 divide-y">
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
                  className={`flex w-full items-start gap-3 rounded-md px-2 py-2 text-left hover:bg-accent ${on ? "bg-accent" : ""}`}
                >
                  <span className="grid w-36 shrink-0 text-muted-foreground">
                    {each.map((look) => (
                      <span key={look.words} className="flex items-center gap-2">
                        <Swatch look={look} />
                        <span className="min-w-0 break-words">{look.words}</span>
                      </span>
                    ))}
                  </span>
                  <span className="min-w-0 break-words">
                    <span className="block font-medium">{n.name}</span>
                    <span className="block text-muted-foreground">
                      {n.pins
                        .filter((p) => !p.inside)
                        .map((p) => `${p.piece.name} ${p.pin.label}`)
                        .join(" · ")}
                    </span>
                  </span>
                </button>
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
}: {
  project: Project;
  picture: Picture;
  looks: ReadonlyMap<Wire["id"], Look>;
  netOf: ReadonlyMap<PinKey, Net["id"]>;
  lit?: Lit;
  pick: (net: Net["id"]) => void;
}) {
  const { width, height } = picture;
  // Those that are lit go on top.
  const wires = picture.wires
    .map((line) => ({ ...line, net: netOf.get(pinKey(line.wire.from)) ?? "" }))
    .sort((a, b) => Number(lit?.nets.has(a.net) ?? 0) - Number(lit?.nets.has(b.net) ?? 0));
  const dim = (on: boolean | undefined) => (lit && !on ? 0.25 : 1);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list under it does the same for the keyboard.
    <svg
      onClick={(e) => {
        const net = (e.target as Element).closest("[data-net]")?.getAttribute("data-net");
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
          <rect
            x={piece.x}
            y={piece.y}
            width={piece.width}
            height={piece.height}
            rx={6}
            fill="var(--card)"
            stroke="var(--ink)"
            strokeWidth={1.5}
          />
          <text x={piece.x + piece.width / 2} y={piece.y + 19} textAnchor="middle" fill="var(--ink)" fontWeight={600}>
            {short(piece.name)}
          </text>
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
